#!/usr/bin/env node
/**
 * Ensure the OIDC IdP is reachable on public HTTPS for SPA + DT server.
 *
 * Callers: Taskfile.yml dt:oidc-idp-proxy → node scripts/expose-oidc-idp-via-netbird.mjs
 * Not covered by expose-aralez-via-netbird.mjs (that is DT API :18080 only).
 * Reads: OIDC_ISSUER / OIDC_IDP_PORT / NETBIRD_API_TOKEN. Writes: JSON report;
 * may create NetBird reverse-proxy service via expose-aralez-via-netbird.mjs.
 * User: "has to be publicly exposed as well" (Casdoor IdP, full UI + discovery).
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseArgs } from './lib/deploy-config.mjs';

const exposeScript = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'expose-aralez-via-netbird.mjs',
);

async function discoveryOk(issuer) {
  const url = `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`;
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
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

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const existing = String(flags.issuer || process.env.OIDC_ISSUER || '').trim();
  const port = Number(flags.port || process.env.OIDC_IDP_PORT || 8000);
  const subdomain = String(
    flags.subdomain || process.env.OIDC_IDP_SUBDOMAIN || 'casdoor',
  );

  if (existing) {
    if (!/^https:\/\//i.test(existing)) {
      throw new Error('OIDC_ISSUER must be https:// for public SPA login');
    }
    const disc = await discoveryOk(existing);
    const result = {
      ok: disc.ok,
      mode: 'existing-public-issuer',
      issuer: existing,
      discovery: disc,
      next: disc.ok
        ? [
            `task dt:oidc-apply OIDC_ISSUER=${existing} OIDC_CLIENT_ID=<public-client>`,
            'Register YubiKey passkey on this IdP; Fermyon oidc-callback redirect',
          ]
        : [
            'Fix Casdoor hosting or expose local Casdoor via NetBird (full UI + discovery)',
            `OIDC_IDP_PORT=${port} OIDC_IDP_SUBDOMAIN=casdoor task dt:oidc-idp-proxy`,
          ],
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = disc.ok ? 0 : 1;
    return;
  }

  const expose = spawnSync(
    process.execPath,
    [
      exposeScript,
      '--port',
      String(port),
      '--subdomain',
      subdomain,
      '--skip-local-probe',
    ],
    { encoding: 'utf8', env: process.env },
  );
  const out = `${expose.stdout || ''}${expose.stderr || ''}`.trim();
  let parsed;
  try {
    parsed = JSON.parse(out.split('\n').filter(Boolean).at(-1) || out);
  } catch {
    parsed = { raw: out.slice(0, 500) };
  }
  if (expose.status !== 0) {
    process.stderr.write(
      `${JSON.stringify({ ok: false, mode: 'netbird-expose', error: parsed }, null, 2)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  // Casdoor issuer is the public HTTPS origin (no /realms/... path).
  const issuer = (parsed.apiUrl || parsed.service?.url || '').replace(
    /\/$/,
    '',
  );
  const disc = issuer ? await discoveryOk(issuer) : { ok: false };
  const result = {
    ok: !!(parsed.ok && disc.ok),
    mode: 'netbird-reverse-proxy',
    issuer,
    discovery: disc,
    service: parsed.service || null,
    next: [
      `export OIDC_ISSUER=${issuer}`,
      `task dt:oidc-apply OIDC_ISSUER=${issuer} OIDC_CLIENT_ID=<casdoor-app-client-id>`,
      'Casdoor must listen on the peer port and serve full login UI + OIDC discovery',
    ],
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
