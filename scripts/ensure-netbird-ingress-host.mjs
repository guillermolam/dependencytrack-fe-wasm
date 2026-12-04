#!/usr/bin/env node
/**
 * Ensure Aralez routes the NetBird peer FQDN Host to the DT api-server.
 *
 * Browsers hitting http://<peer>.netbird.cloud:18080 send Host: <peer FQDN>.
 * The static Ingress only names dtrack-api.orb.local, so without this patch
 * mesh clients get 502.
 *
 * Called from Taskfile.yml task dt:netbird (node scripts/ensure-netbird-ingress-host.mjs).
 * No other script applies a NetBird-FQDN Ingress; validate-netbird / netbird-mesh-url
 * only check contracts and URLs.
 *
 * Reads: netbird status --json (peer identity) or --host flag.
 * Writes: kubectl apply of Ingress networking.k8s.io/v1 name dtrack-api-netbird.
 *
 * Usage:
 *   node scripts/ensure-netbird-ingress-host.mjs
 *   node scripts/ensure-netbird-ingress-host.mjs --host peer.example.netbird.cloud
 *   node scripts/ensure-netbird-ingress-host.mjs --dry-run
 */

import { spawnSync } from 'node:child_process';
import http from 'node:http';
import process from 'node:process';
import {
  DT_PORTS,
  parseArgs,
  parseNetbirdPeerIdentity,
} from './lib/deploy-config.mjs';

const INGRESS_NAME = 'dtrack-api-netbird';
const NAMESPACE = 'dtrack';
const SERVICE = 'dtrack-dependency-track-api-server';
const SERVICE_PORT = 8080;

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, {
    encoding: 'utf8',
    ...opts,
  });
  if (result.status !== 0) {
    throw new Error(
      (
        result.stderr ||
        result.stdout ||
        `${cmd} ${args.join(' ')} failed`
      ).trim(),
    );
  }
  return result.stdout || '';
}

function resolveHost(flags) {
  if (flags.host) {
    return String(flags.host).trim().replace(/\.$/, '');
  }
  const raw = run('netbird', ['status', '--json']);
  const identity = parseNetbirdPeerIdentity(raw);
  const host = identity.fqdn || identity.ip;
  if (!host) {
    throw new Error('NetBird peer has no FQDN/IP; is netbird up?');
  }
  return String(host).trim().replace(/\.$/, '');
}

function buildIngress(host) {
  return {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'Ingress',
    metadata: {
      name: INGRESS_NAME,
      namespace: NAMESPACE,
      labels: {
        'app.kubernetes.io/name': 'dependency-track',
        'app.kubernetes.io/component': 'api-server',
        'app.kubernetes.io/managed-by': 'ensure-netbird-ingress-host',
      },
      annotations: {
        'aralez.rs/client_headers':
          '["Access-Control-Allow-Origin:*","Access-Control-Allow-Methods:GET, POST, PUT, DELETE, OPTIONS","Access-Control-Allow-Headers:*"]',
      },
    },
    spec: {
      ingressClassName: 'aralez',
      rules: [
        {
          host,
          http: {
            paths: [
              {
                path: '/',
                pathType: 'Prefix',
                backend: {
                  service: {
                    name: SERVICE,
                    port: { number: SERVICE_PORT },
                  },
                },
              },
            ],
          },
        },
      ],
    },
  };
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const dryRun = flags['dry-run'] === 'true' || flags['dry-run'] === true;
  const host = resolveHost(flags);
  const ingress = buildIngress(host);
  const yamlOrJson = JSON.stringify(ingress);

  if (dryRun) {
    process.stdout.write(
      `${JSON.stringify({ ok: true, dryRun: true, host, ingress }, null, 2)}\n`,
    );
    return;
  }

  run('kubectl', ['apply', '-f', '-'], { input: yamlOrJson });
  const applied = run('kubectl', [
    '-n',
    NAMESPACE,
    'get',
    'ingress',
    INGRESS_NAME,
    '-o',
    'jsonpath={.spec.rules[0].host}',
  ]).trim();

  const port = Number(flags.port || DT_PORTS.api);
  const probeLocal =
    flags['probe-local'] !== 'false' && flags['probe-local'] !== false;
  let routed = null;
  if (probeLocal && applied === host) {
    routed = await waitForHostRoute(host, port);
  }

  const ok = applied === host && (routed === null || routed.ok);
  process.stdout.write(
    `${JSON.stringify(
      {
        ok,
        host,
        ingress: `${NAMESPACE}/${INGRESS_NAME}`,
        routed,
        hint: `Mesh clients can use Host: ${host} (http://${host}:${port} after task dt:forward-netbird)`,
      },
      null,
      2,
    )}\n`,
  );
  if (!ok) {
    process.exitCode = 1;
  }
}

function probeHost(host, port) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/version',
        method: 'GET',
        headers: { Host: host },
        timeout: 2_000,
      },
      (res) => {
        res.resume();
        resolve({ status: res.statusCode || 0 });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ status: 0, reason: 'timeout' });
    });
    req.on('error', (error) => {
      resolve({ status: 0, reason: error.message || String(error) });
    });
    req.end();
  });
}

async function waitForHostRoute(host, port, attempts = 15, delayMs = 500) {
  for (let i = 0; i < attempts; i += 1) {
    const { status, reason } = await probeHost(host, port);
    if (status >= 200 && status < 400) {
      return { ok: true, status, attempts: i + 1 };
    }
    if (i + 1 < attempts) {
      await new Promise((r) => setTimeout(r, delayMs));
    } else {
      return {
        ok: false,
        status,
        reason:
          reason ||
          `HTTP ${status}; is task dt:forward-netbird running on :${port}?`,
        attempts,
      };
    }
  }
  return { ok: false, attempts };
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
