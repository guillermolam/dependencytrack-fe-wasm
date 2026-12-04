#!/usr/bin/env node
/**
 * Post-deploy smoke probes for the Fermyon SPA (+ optional API).
 * Fails on HTTP 4xx (incl. 400) and 5xx (incl. 500), and on transport errors
 * for required probes.
 *
 * Usage:
 *   node scripts/smoke-deploy.mjs --base-url https://app.fermyon.app
 *   node scripts/smoke-deploy.mjs --base-url ... --require-api
 *   node scripts/smoke-deploy.mjs --base-url ... --api-base-url http://api:18080
 */

import process from 'node:process';
import {
  assertFrontendConfig,
  buildSmokeUrls,
  parseArgs,
  summarizeSmokeResults,
} from './lib/deploy-config.mjs';

async function probe(url, { timeoutMs = 15_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { Accept: '*/*' },
    });
    return { status: response.status, response };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const baseUrl = flags['base-url'] || flags.baseUrl;
  if (!baseUrl) {
    throw new Error('--base-url is required');
  }
  const requireApi =
    flags['require-api'] === 'true' || flags['require-api'] === true;
  const timeoutMs = Number(flags['timeout-ms'] || 15_000);
  const results = [];
  let apiFromConfig;

  for (const url of buildSmokeUrls(baseUrl)) {
    const name = `spa:${new URL(url).pathname || '/'}`;
    try {
      const { status, response } = await probe(url, { timeoutMs });
      results.push({ name, url, status, required: true });
      if (
        url.endsWith('/static/config.json') &&
        status >= 200 &&
        status < 400
      ) {
        const config = await response.json();
        const cfg = assertFrontendConfig(config);
        if (!cfg.ok) {
          results.push({
            name: 'spa:config-shape',
            url,
            error: cfg.reason,
            required: true,
          });
        } else {
          apiFromConfig = config.API_BASE_URL;
        }
      }
    } catch (error) {
      results.push({
        name,
        url,
        error: error.message || String(error),
        required: true,
      });
    }
  }

  const resolvedApi =
    flags['api-base-url'] ?? flags.apiBaseUrl ?? apiFromConfig;
  if (typeof resolvedApi === 'string') {
    const apiRoot = resolvedApi.replace(/\/$/, '');
    const versionUrl = apiRoot
      ? `${apiRoot}/api/version`
      : `${baseUrl.replace(/\/$/, '')}/api/version`;
    try {
      const { status } = await probe(versionUrl, { timeoutMs });
      results.push({
        name: 'api:version',
        url: versionUrl,
        status,
        required: requireApi,
      });
    } catch (error) {
      results.push({
        name: 'api:version',
        url: versionUrl,
        error: error.message || String(error),
        required: requireApi,
      });
    }
  } else if (requireApi) {
    results.push({
      name: 'api:version',
      url: '(unconfigured)',
      error: 'API_BASE_URL missing and --require-api set',
      required: true,
    });
  }

  const summary = summarizeSmokeResults(results);
  const payload = { ...summary, baseUrl, requireApi, results };
  if (!summary.ok) {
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
