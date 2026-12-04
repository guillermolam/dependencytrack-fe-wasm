#!/usr/bin/env node
/**
 * Apply OIDC to DT apiserver (K8s Secret) + Fermyon SPA (Spin vars).
 *
 * Prefer hardware-backed IdP login (YubiKey FIDO2 / passkey). Do not paste
 * vault passwords into agent sessions — register the key on the IdP instead.
 *
 * Required env:
 *   OIDC_ISSUER      https IdP issuer (must serve /.well-known/openid-configuration)
 *   OIDC_CLIENT_ID   public OIDC client id (same on SPA + DT)
 *
 * Optional:
 *   OIDC_USERNAME_CLAIM (default preferred_username)
 *   OIDC_USER_PROVISIONING (default true)
 *   OIDC_TEAM_SYNCHRONIZATION (default false)
 *   OIDC_TEAMS_CLAIM (default groups)
 *   OIDC_SCOPE / OIDC_FLOW / OIDC_LOGIN_BUTTON_TEXT
 *
 * IdP must allow redirect:
 *   https://dependencytrack-yhmsdrfu.fermyon.app/static/oidc-callback.html
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { FERMYON_OIDC_REDIRECT_URI } from './lib/deploy-config.mjs';

const NS = process.env.DT_NAMESPACE || 'dtrack';
const SECRET = 'dtrack-oidc';

function requireEnv(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

async function assertIssuer(issuer) {
  if (!/^https:\/\//i.test(issuer)) {
    throw new Error('OIDC_ISSUER must be https://');
  }
  const url = `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) {
    throw new Error(`OIDC discovery ${url} → HTTP ${res.status}`);
  }
  const doc = await res.json();
  if (!doc.issuer || !doc.authorization_endpoint || !doc.jwks_uri) {
    throw new Error(
      'OIDC discovery missing issuer/authorization_endpoint/jwks_uri',
    );
  }
  return doc;
}

function kubectl(args, { input } = {}) {
  const result = spawnSync('kubectl', args, {
    encoding: 'utf8',
    input,
  });
  if (result.status !== 0) {
    throw new Error(
      `kubectl ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`,
    );
  }
  return result.stdout;
}

function applySecret(fields) {
  const literals = Object.entries(fields).flatMap(([k, v]) => [
    `--from-literal=${k}=${v}`,
  ]);
  const yaml = kubectl([
    '-n',
    NS,
    'create',
    'secret',
    'generic',
    SECRET,
    ...literals,
    '--dry-run=client',
    '-o',
    'yaml',
  ]);
  kubectl(['apply', '-f', '-'], { input: yaml });
}

function restartApiserver() {
  kubectl([
    '-n',
    NS,
    'rollout',
    'restart',
    'deploy',
    '-l',
    'app.kubernetes.io/component=api-server',
  ]);
  kubectl([
    '-n',
    NS,
    'rollout',
    'status',
    'deploy',
    '-l',
    'app.kubernetes.io/component=api-server',
    '--timeout=180s',
  ]);
}

function setSpinOidc({ issuer, clientId, scope, flow, button }) {
  const pairs = [
    `oidc_issuer=${issuer}`,
    `oidc_client_id=${clientId}`,
    `oidc_scope=${scope}`,
    `oidc_flow=${flow}`,
    `oidc_login_button_text=${button}`,
  ];
  const result = spawnSync(
    'spin',
    ['cloud', 'variables', 'set', '--app', 'dependencytrack', ...pairs],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(
      `spin cloud variables set failed: ${(result.stderr || result.stdout || '').trim()}`,
    );
  }
}

async function main() {
  const issuer = requireEnv('OIDC_ISSUER').replace(/\/$/, '');
  const clientId = requireEnv('OIDC_CLIENT_ID');
  const usernameClaim = process.env.OIDC_USERNAME_CLAIM || 'preferred_username';
  const userProvisioning = process.env.OIDC_USER_PROVISIONING || 'true';
  const teamSync = process.env.OIDC_TEAM_SYNCHRONIZATION || 'false';
  const teamsClaim = process.env.OIDC_TEAMS_CLAIM || 'groups';
  const scope = process.env.OIDC_SCOPE || 'openid profile email';
  const flow = process.env.OIDC_FLOW || 'code';
  const button = process.env.OIDC_LOGIN_BUTTON_TEXT || 'Sign in with SSO';

  const discovery = await assertIssuer(issuer);
  applySecret({
    enabled: 'true',
    issuer,
    'client-id': clientId,
    'username-claim': usernameClaim,
    'user-provisioning': userProvisioning,
    'team-synchronization': teamSync,
    'teams-claim': teamsClaim,
  });
  restartApiserver();
  setSpinOidc({ issuer, clientId, scope, flow, button });

  const result = {
    ok: true,
    issuer,
    clientId,
    discoveryIssuer: discovery.issuer,
    redirectUri: FERMYON_OIDC_REDIRECT_URI,
    secret: `${NS}/${SECRET}`,
    yubikey: {
      deviceHint: 'ykman list / ykman fido info',
      guidance: [
        'Keep FIDO2 enabled (ykman info).',
        'Set a FIDO PIN (ykman fido access change-pin) — interactive, local only.',
        'Register this YubiKey as a passkey/WebAuthn credential on the IdP for your user.',
        'Prefer Always UV on (ykman fido config toggle-always-uv) after PIN is set.',
        'Do not use Yubico OTP strings in chat; use FIDO2 touch+PIN at the IdP.',
      ],
    },
    next: [
      `Register redirect URI on IdP client: ${FERMYON_OIDC_REDIRECT_URI}`,
      'Open https://dependencytrack-yhmsdrfu.fermyon.app/login — OIDC button should appear',
      'Touch YubiKey when the IdP prompts for passkey / WebAuthn',
    ],
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
