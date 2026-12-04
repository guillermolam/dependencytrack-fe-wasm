#!/usr/bin/env node
/**
 * Deterministic validation of Spin / Helm / Taskfile / SPA config contracts.
 * No network. Exit 0 when all checks pass.
 *
 * Usage: node scripts/validate-deploy.mjs
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  assertAralezIngress,
  assertAralezValuesLocal,
  assertFrontendConfig,
  assertHelmValuesLocal,
  assertNetbirdAccessPolicy,
  assertNetbirdNamePrefix,
  assertSpinDeployWorkflow,
  assertSpinToml,
  assertTaskfile,
  NETBIRD_EXPOSE,
} from './lib/deploy-config.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function read(relPath) {
  return readFileSync(join(root, relPath), 'utf8');
}

const checks = [
  ['spin.toml', () => assertSpinToml(read('spin.toml'))],
  [
    'deploy/dt/values-local.yaml',
    () => assertHelmValuesLocal(read('deploy/dt/values-local.yaml')),
  ],
  ['Taskfile.yml', () => assertTaskfile(read('Taskfile.yml'))],
  [
    '.github/workflows/ci-spin-deploy.yaml',
    () =>
      assertSpinDeployWorkflow(read('.github/workflows/ci-spin-deploy.yaml')),
  ],
  [
    'public/static/config.json',
    () => assertFrontendConfig(JSON.parse(read('public/static/config.json'))),
  ],
  [
    'deploy/dt/netbird-access-policy.json',
    () =>
      assertNetbirdAccessPolicy(
        JSON.parse(read('deploy/dt/netbird-access-policy.json')),
      ),
  ],
  [
    'NETBIRD_EXPOSE.namePrefix',
    () => assertNetbirdNamePrefix(NETBIRD_EXPOSE.namePrefix),
  ],
  [
    'deploy/aralez/values-local.yaml',
    () => assertAralezValuesLocal(read('deploy/aralez/values-local.yaml')),
  ],
  [
    'deploy/dt/ingress-aralez.yaml',
    () => assertAralezIngress(read('deploy/dt/ingress-aralez.yaml')),
  ],
];

const failures = [];
for (const [label, run] of checks) {
  const result = run();
  if (!result.ok) {
    failures.push({ label, reason: result.reason });
  }
}

const requiredFiles = [
  'scripts/smoke-deploy.mjs',
  'scripts/validate-netbird.mjs',
  'scripts/probe-health.mjs',
  'scripts/netbird-mesh-url.mjs',
  'scripts/router-with-env.sh',
  'scripts/expose-aralez-via-router.mjs',
  'deploy/aralez/values-local.yaml',
  'deploy/dt/ingress-aralez.yaml',
  'e2e/spin/routes.spec.mjs',
  'e2e/spin/config.spec.mjs',
];
const checked = checks.map(([l]) => l);
for (const rel of requiredFiles) {
  try {
    read(rel);
    checked.push(rel);
  } catch {
    failures.push({ label: rel, reason: 'missing required deploy/test file' });
  }
}

if (failures.length) {
  process.stderr.write(`${JSON.stringify({ ok: false, failures }, null, 2)}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`${JSON.stringify({ ok: true, checked }, null, 2)}\n`);
}
