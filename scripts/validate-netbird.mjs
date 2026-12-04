#!/usr/bin/env node
/**
 * NetBird contract + optional live validation.
 *
 * Deterministic (always):
 *   - deploy/dt/netbird-access-policy.json shape
 *   - expose name-prefix / argv contract
 *
 * Live (default when netbird is on PATH; skip with --offline):
 *   - netbird status (--json preferred)
 *   - peer ready (Management Connected + FQDN/IP)
 *   - optional HTTP probe of mesh API URL (--probe-api)
 *
 * Usage:
 *   node scripts/validate-netbird.mjs
 *   node scripts/validate-netbird.mjs --offline
 *   node scripts/validate-netbird.mjs --probe-api --port 18080
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  DT_PORTS,
  NETBIRD_EXPOSE,
  assertNetbirdAccessPolicy,
  assertNetbirdNamePrefix,
  assertNetbirdPeerReady,
  buildExposeArgv,
  buildMeshApiUrl,
  parseArgs,
  parseNetbirdPeerIdentity,
} from './lib/deploy-config.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function runNetbirdStatus() {
  const json = spawnSync('netbird', ['status', '--json'], {
    encoding: 'utf8',
  });
  if (json.status === 0 && json.stdout) {
    return json.stdout;
  }
  const text = spawnSync('netbird', ['status'], { encoding: 'utf8' });
  if (text.status !== 0) {
    throw new Error(
      (text.stderr || text.stdout || 'netbird status failed').trim(),
    );
  }
  return text.stdout || '';
}

/**
 * Probe with an explicit Host header. Node's fetch() forbids overriding Host,
 * but Aralez Ingress routing needs Host: dtrack-api.orb.local.
 */
function probeUrl(url, timeoutMs, headers = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (error) {
      reject(error);
      return;
    }
    if (parsed.protocol !== 'http:') {
      reject(new Error(`unsupported probe protocol: ${parsed.protocol}`));
      return;
    }
    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve({ status: res.statusCode || 0 });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('This operation was aborted'));
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const offline = flags.offline === 'true' || flags.offline === true;
  const probeApi = flags['probe-api'] === 'true' || flags['probe-api'] === true;
  const port = Number(flags.port || DT_PORTS.api);
  const timeoutMs = Number(flags['timeout-ms'] || 8_000);
  const failures = [];
  const checks = [];

  const policy = JSON.parse(
    readFileSync(join(root, 'deploy/dt/netbird-access-policy.json'), 'utf8'),
  );
  const policyCheck = assertNetbirdAccessPolicy(policy);
  checks.push({ name: 'access-policy', ...policyCheck });
  if (!policyCheck.ok) {
    failures.push({ name: 'access-policy', reason: policyCheck.reason });
  }

  const prefixCheck = assertNetbirdNamePrefix(NETBIRD_EXPOSE.namePrefix);
  checks.push({ name: 'expose-prefix', ...prefixCheck });
  if (!prefixCheck.ok) {
    failures.push({ name: 'expose-prefix', reason: prefixCheck.reason });
  }

  let exposeArgv;
  try {
    exposeArgv = buildExposeArgv({ port });
    checks.push({ name: 'expose-argv', ok: true, exposeArgv });
  } catch (error) {
    checks.push({ name: 'expose-argv', ok: false, reason: error.message });
    failures.push({ name: 'expose-argv', reason: error.message });
  }

  let identity = null;
  let apiUrl = null;
  if (!offline) {
    const hasNetbird = spawnSync('sh', ['-c', 'command -v netbird'], {
      encoding: 'utf8',
    });
    if (hasNetbird.status !== 0) {
      checks.push({
        name: 'netbird-cli',
        ok: false,
        reason: 'netbird not on PATH (use --offline to skip live checks)',
      });
      failures.push({
        name: 'netbird-cli',
        reason: 'netbird not on PATH',
      });
    } else {
      try {
        const raw = runNetbirdStatus();
        identity = parseNetbirdPeerIdentity(raw);
        const ready = assertNetbirdPeerReady(identity);
        checks.push({ name: 'peer-ready', ...ready, identity });
        if (!ready.ok) {
          failures.push({ name: 'peer-ready', reason: ready.reason });
        } else {
          const host = identity.fqdn || identity.ip;
          apiUrl = buildMeshApiUrl(host, port);
          checks.push({ name: 'mesh-url', ok: true, apiUrl });
        }
      } catch (error) {
        checks.push({
          name: 'peer-ready',
          ok: false,
          reason: error.message || String(error),
        });
        failures.push({
          name: 'peer-ready',
          reason: error.message || String(error),
        });
      }
    }
  } else {
    checks.push({ name: 'live', ok: true, skipped: 'offline' });
  }

  if (probeApi) {
    // Prefer localhost: the Aralez kubectl forward bound for NetBird.
    // Probing the peer's own mesh FQDN often hairpins and times out.
    const ingressHost = String(
      flags['ingress-host'] ||
        process.env.INGRESS_HOST ||
        'dtrack-api.orb.local',
    );
    const ingressHeaders = { Host: ingressHost };
    const localUrl = `http://127.0.0.1:${port}/api/version`;
    let localOk = false;
    try {
      const { status } = await probeUrl(localUrl, timeoutMs, ingressHeaders);
      localOk = status >= 200 && status < 400;
      checks.push({
        name: 'probe-api-local',
        ok: localOk,
        status,
        url: localUrl,
        host: ingressHost,
        note: 'Aralez forward on DT_API_PORT (required for mesh/expose)',
      });
      if (!localOk) {
        failures.push({
          name: 'probe-api-local',
          reason: `HTTP ${status} from ${localUrl}`,
        });
      }
    } catch (error) {
      checks.push({
        name: 'probe-api-local',
        ok: false,
        url: localUrl,
        host: ingressHost,
        reason: error.message || String(error),
      });
      failures.push({
        name: 'probe-api-local',
        reason:
          error.message ||
          String(error) ||
          'Aralez not bound; run task dt:forward-netbird',
      });
    }

    if (apiUrl) {
      const meshVersionUrl = `${apiUrl.replace(/\/$/, '')}/api/version`;
      try {
        const { status } = await probeUrl(
          meshVersionUrl,
          Math.min(timeoutMs, 3_000),
          ingressHeaders,
        );
        const ok = status >= 200 && status < 400;
        checks.push({
          name: 'probe-api-mesh',
          ok,
          status,
          url: meshVersionUrl,
          host: ingressHost,
          skipped: ok ? undefined : 'hairpin-or-acl',
        });
        // Mesh self-probe is informational: fail only if local also failed.
        if (!ok && !localOk) {
          failures.push({
            name: 'probe-api-mesh',
            reason: `HTTP ${status} from ${meshVersionUrl}`,
          });
        }
      } catch (error) {
        checks.push({
          name: 'probe-api-mesh',
          ok: localOk,
          url: meshVersionUrl,
          host: ingressHost,
          reason: error.message || String(error),
          skipped: localOk ? 'own-peer-hairpin' : undefined,
        });
        if (!localOk) {
          failures.push({
            name: 'probe-api-mesh',
            reason: error.message || String(error),
          });
        }
      }
    } else if (!localOk) {
      failures.push({
        name: 'probe-api',
        reason:
          'no mesh URL (peer not ready or --offline) and local Aralez probe failed',
      });
    }
  }

  const payload = {
    ok: failures.length === 0,
    offline,
    probeApi,
    exposeCommand: exposeArgv ? ['netbird', ...exposeArgv].join(' ') : null,
    apiUrl,
    identity,
    checks,
    failures,
  };
  if (!payload.ok) {
    process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
