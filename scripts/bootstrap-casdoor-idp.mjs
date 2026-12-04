#!/usr/bin/env node
/**
 * Ensure Casdoor IdP is up, publicly reachable, and ready for DT OIDC.
 *
 * Callers: Taskfile.yml `dt:casdoor-up` → node scripts/bootstrap-casdoor-idp.mjs
 * No other script deploys Casdoor here (Keycloak bootstrap was removed;
 * personal-platform chart is a separate stack).
 * Reads: NETBIRD_API_TOKEN, optional CASDOOR_PUBLIC_URL / OIDC_ISSUER.
 * Writes: JSON report to stdout (never prints passwords/secrets).
 * User: "go back to the other task" (Casdoor IdP fully functional).
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { FERMYON_OIDC_REDIRECT_URI, parseArgs } from './lib/deploy-config.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const MANIFEST = path.join(root, 'deploy/casdoor/casdoor.yaml');
const NS = 'casdoor';
const LOCAL_PORT = 8000;
const DEFAULT_PUBLIC = 'https://casdoor.eu1.netbird.services';
const CLIENT_ID = 'dependencytrack-spa';

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (!opts.allowFail && result.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`,
    );
  }
  return result;
}

async function discoveryOk(issuer) {
  const url = `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    return { ok: false, url, status: res.status };
  }
  const doc = await res.json();
  return {
    ok: !!(doc.issuer && doc.authorization_endpoint && doc.jwks_uri),
    url,
    status: res.status,
    issuer: doc.issuer,
  };
}

function ensurePortForward() {
  const listen = spawnSync(
    'lsof',
    ['-nP', `-iTCP:${LOCAL_PORT}`, '-sTCP:LISTEN'],
    { encoding: 'utf8' },
  );
  if (listen.status === 0 && (listen.stdout || '').includes('LISTEN')) {
    return { reused: true };
  }
  const child = spawn(
    'kubectl',
    [
      '-n',
      NS,
      'port-forward',
      '--address',
      '0.0.0.0',
      'svc/casdoor',
      `${LOCAL_PORT}:8000`,
    ],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();
  fs.writeFileSync('/tmp/casdoor-pf.pid', String(child.pid));
  return { reused: false, pid: child.pid };
}

async function waitLocal(timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${LOCAL_PORT}/api/health`, {
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        return;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Casdoor not reachable on 127.0.0.1:${LOCAL_PORT}`);
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const publicUrl = String(
    flags.issuer ||
      process.env.CASDOOR_PUBLIC_URL ||
      process.env.OIDC_ISSUER ||
      DEFAULT_PUBLIC,
  ).replace(/\/$/, '');
  const skipNetbird =
    flags['skip-netbird'] === true || flags['skip-netbird'] === 'true';
  const skipApply =
    flags['skip-apply'] === true || flags['skip-apply'] === 'true';

  if (!skipApply) {
    if (!fs.existsSync(MANIFEST)) {
      throw new Error(`Missing ${MANIFEST}`);
    }
    const secrets = run(
      'kubectl',
      [
        '-n',
        NS,
        'get',
        'secret',
        'casdoor-db',
        'casdoor-admin',
        'casdoor-init-data',
      ],
      { allowFail: true },
    );
    if (secrets.status !== 0) {
      throw new Error(
        'Missing casdoor secrets (casdoor-db, casdoor-admin, casdoor-init-data).',
      );
    }
    run('kubectl', ['apply', '-f', MANIFEST]);
    run('kubectl', [
      '-n',
      NS,
      'rollout',
      'status',
      'deploy/casdoor',
      '--timeout=180s',
    ]);
  }

  const pf = ensurePortForward();
  await waitLocal();

  if (!skipNetbird) {
    const expose = path.join(here, 'expose-aralez-via-netbird.mjs');
    const ex = spawnSync(
      process.execPath,
      [
        expose,
        '--port',
        String(LOCAL_PORT),
        '--subdomain',
        'casdoor',
        '--skip-local-probe',
      ],
      { encoding: 'utf8', env: process.env },
    );
    if (ex.status !== 0) {
      throw new Error(
        `NetBird Casdoor expose failed: ${(ex.stderr || ex.stdout || '').slice(0, 300)}`,
      );
    }
  }

  let disc = { ok: false };
  for (let i = 0; i < 12; i += 1) {
    disc = await discoveryOk(publicUrl);
    if (disc.ok) {
      break;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }

  const result = {
    ok: disc.ok,
    issuer: publicUrl,
    clientId: CLIENT_ID,
    redirectUri: FERMYON_OIDC_REDIRECT_URI,
    discovery: disc,
    portForward: pf,
    next: [
      `task dt:oidc-apply OIDC_ISSUER=${publicUrl} OIDC_CLIENT_ID=${CLIENT_ID}`,
      'Register YubiKey passkey in Casdoor for your user (WebAuthn)',
      'Keep port-forward: task dt:casdoor-forward',
    ],
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
