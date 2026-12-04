#!/usr/bin/env node
/**
 * Resolve Aralez NodePort + LAN IP, then print the router-cli port-forward
 * command (and optionally execute via scripts/router-with-env.sh).
 *
 * Usage:
 *   node scripts/expose-aralez-via-router.mjs
 *   node scripts/expose-aralez-via-router.mjs --apply
 *   node scripts/expose-aralez-via-router.mjs --ext-port 18080 --lan-ip 10.0.0.5
 */

import { spawnSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/deploy-config.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wrapper = join(root, 'scripts/router-with-env.sh');

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, {
    encoding: 'utf8',
    ...opts,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `${cmd} failed`).trim());
  }
  return (result.stdout || '').trim();
}

function detectLanIp() {
  const nets = networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const entry of entries || []) {
      if (
        entry.family === 'IPv4' &&
        !entry.internal &&
        entry.address.startsWith('10.')
      ) {
        return entry.address;
      }
    }
  }
  for (const entries of Object.values(nets)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        return entry.address;
      }
    }
  }
  return null;
}

function aralezNodePort(ns, release) {
  return run('kubectl', [
    '-n',
    ns,
    'get',
    'svc',
    release,
    '-o',
    'jsonpath={.spec.ports[?(@.name=="http")].nodePort}',
  ]);
}

function wanIpFromRouterInfo(jsonText) {
  try {
    const info = JSON.parse(jsonText);
    return (
      info.wanIp ||
      info.wan_ip ||
      info.wan?.ip ||
      info.WAN?.IP ||
      info.ip ||
      null
    );
  } catch {
    const m = String(jsonText).match(
      /(?:WAN\s*IP|Public\s*IP|External\s*IP)[:\s]+([0-9.]+)/i,
    );
    return m ? m[1] : null;
  }
}

function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const apply = flags.apply === 'true' || flags.apply === true;
  const ns = flags.namespace || 'aralez';
  const release = flags.release || 'aralez';
  const extPort = Number(flags['ext-port'] || 18080);
  const ruleName = flags.name || 'dtrack-aralez';
  const lanIp = flags['lan-ip'] || detectLanIp();
  if (!lanIp) {
    throw new Error('Could not detect LAN IP; pass --lan-ip');
  }
  const intPort = Number(flags['int-port'] || aralezNodePort(ns, release));
  if (!intPort) {
    throw new Error('Aralez http nodePort missing; is aralez installed?');
  }

  const argv = [
    'port-forward',
    'add-custom',
    ruleName,
    '--ext-port',
    String(extPort),
    '--int-port',
    String(intPort),
    '--proto',
    'tcp',
    '--ip',
    lanIp,
  ];

  const payload = {
    ok: true,
    lanIp,
    intPort,
    extPort,
    ruleName,
    routerCommand: ['router-cli', ...argv].join(' '),
    wrapperCommand: [wrapper, ...argv].join(' '),
  };

  if (apply) {
    run(wrapper, argv, { stdio: 'inherit' });
    let wanIp = null;
    try {
      const info = run(wrapper, ['info', '--format', 'json']);
      wanIp = wanIpFromRouterInfo(info);
    } catch {
      wanIp = null;
    }
    payload.applied = true;
    payload.wanIp = wanIp;
    payload.publicApiBaseUrl = wanIp
      ? `http://${wanIp}:${extPort}`
      : `http://<wan-ip>:${extPort}`;
    payload.hint = `task dt:fermyon API_BASE_URL=${payload.publicApiBaseUrl}`;
  }

  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

main();
