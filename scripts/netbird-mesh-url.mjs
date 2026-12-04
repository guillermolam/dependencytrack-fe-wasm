#!/usr/bin/env node
/**
 * Resolve NetBird mesh API URL from `netbird status` (--json preferred).
 *
 * Usage:
 *   netbird status --json | node scripts/netbird-mesh-url.mjs --port 18080
 *   node scripts/netbird-mesh-url.mjs --port 18080   # runs netbird status --json
 *
 * Prints JSON: { ok, fqdn, ip, apiUrl, exposeArgv }
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import {
  DT_PORTS,
  assertNetbirdPeerReady,
  buildExposeArgv,
  buildMeshApiUrl,
  parseArgs,
  parseNetbirdPeerIdentity,
} from './lib/deploy-config.mjs';

function readStdinSync() {
  try {
    if (process.stdin.isTTY) {
      return '';
    }
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function runNetbirdStatusJson() {
  const result = spawnSync('netbird', ['status', '--json'], {
    encoding: 'utf8',
  });
  if (result.status === 0 && result.stdout) {
    return result.stdout;
  }
  const fallback = spawnSync('netbird', ['status'], { encoding: 'utf8' });
  if (fallback.status !== 0) {
    throw new Error(
      (fallback.stderr || fallback.stdout || 'netbird status failed').trim(),
    );
  }
  return fallback.stdout || '';
}

function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const port = Number(flags.port || DT_PORTS.api);
  const stdin = readStdinSync().trim();
  const raw = stdin || runNetbirdStatusJson();
  const identity = parseNetbirdPeerIdentity(raw);
  const ready = assertNetbirdPeerReady(identity);
  if (!ready.ok) {
    process.stderr.write(
      `${JSON.stringify({ ok: false, reason: ready.reason, identity }, null, 2)}\n`,
    );
    process.exitCode = 1;
    return;
  }
  const host = identity.fqdn || identity.ip;
  const apiUrl = buildMeshApiUrl(host, port);
  const exposeArgv = buildExposeArgv({ port });
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        fqdn: identity.fqdn,
        ip: identity.ip,
        managementConnected: identity.managementConnected,
        apiUrl,
        exposeCommand: ['netbird', ...exposeArgv].join(' '),
      },
      null,
      2,
    )}\n`,
  );
}

main();
