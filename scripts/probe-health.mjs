#!/usr/bin/env node
/**
 * Probe DT management health endpoints and validate Quarkus-style JSON.
 *
 * Usage:
 *   node scripts/probe-health.mjs --url http://127.0.0.1:19001/health/ready
 *   node scripts/probe-health.mjs --url ... --retries 60 --interval-ms 5000
 */

import process from 'node:process';
import { parseArgs, assertHealthPayload } from './lib/deploy-config.mjs';

async function sleep(ms) {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function probeOnce(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    return {
      ok: false,
      reason: `HTTP ${response.status}`,
    };
  }
  const body = await response.json();
  return assertHealthPayload(body);
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const url = flags.url;
  if (!url) {
    throw new Error('--url is required');
  }
  const retries = Number(flags.retries || 1);
  const intervalMs = Number(flags['interval-ms'] || 0);
  let last = { ok: false, reason: 'not attempted' };
  for (let i = 0; i < retries; i += 1) {
    try {
      last = await probeOnce(url);
      if (last.ok) {
        process.stdout.write(`${JSON.stringify({ ok: true, url }, null, 2)}\n`);
        return;
      }
    } catch (error) {
      last = { ok: false, reason: error.message || String(error) };
    }
    if (i + 1 < retries && intervalMs > 0) {
      await sleep(intervalMs);
    }
  }
  process.stderr.write(
    `${JSON.stringify({ ok: false, url, reason: last.reason }, null, 2)}\n`,
  );
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
