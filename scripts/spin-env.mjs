#!/usr/bin/env node
/**
 * Sync Fermyon / Spin deploy secrets between 1Password Environments and GitHub.
 *
 * Default 1Password Environment: FERMYON_CLOUD
 *   Uuid: lhcdahtskuamop2hzp6vo7tfje
 *
 * Usage:
 *   node scripts/spin-env.mjs status
 *   node scripts/spin-env.mjs ensure-defaults
 *   node scripts/spin-env.mjs sync-github
 *   node scripts/spin-env.mjs upsert --name API_BASE_URL --value 'https://api.example' --concealed=false
 *
 * Auth:
 *   Prefer OP_SERVICE_ACCOUNT_TOKEN for @1password/sdk reads.
 *   Writes use `op environment secret` (CLI) against the Environment ID.
 *   Never prints secret values.
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { createClient } from '@1password/sdk';
import {
  GITHUB_SECRET_NAMES,
  OP_ENVIRONMENT_ID_DEFAULT,
  OP_ENVIRONMENT_NAME,
  parseArgs,
} from './lib/deploy-config.mjs';

export const OP_ENVIRONMENT_ID =
  process.env.OP_ENVIRONMENT_ID || OP_ENVIRONMENT_ID_DEFAULT;
export { OP_ENVIRONMENT_NAME, GITHUB_SECRET_NAMES };

/**
 * Non-secret Spin / deploy variables we expect in the Environment.
 * Values are placeholders; override with `upsert` or the 1Password UI.
 */
const DEFAULT_VARIABLES = [
  {
    name: 'FERMYON_CLOUD_TOKEN',
    value: '',
    concealed: true,
    required: true,
    description: 'Fermyon Cloud personal access token for spin deploy',
  },
  {
    name: 'API_BASE_URL',
    value: '',
    concealed: false,
    required: false,
    description:
      'Browser-facing Dependency-Track apiserver URL (ingress). Empty = same-origin /api.',
  },
  {
    name: 'API_WITH_CREDENTIALS',
    value: 'false',
    concealed: false,
    required: false,
  },
  {
    name: 'BACKEND_BASE_URL',
    value: 'http://127.0.0.1:18080',
    concealed: false,
    required: false,
    description: 'Upstream for the Spin /api proxy (local / low-traffic only)',
  },
  {
    name: 'OIDC_ISSUER',
    value: '',
    concealed: false,
    required: false,
    description:
      'IdP issuer URL for Dependency-Track SPA login (same IdP as DT). Register redirect https://dependencytrack-yhmsdrfu.fermyon.app/static/oidc-callback.html',
  },
  {
    name: 'OIDC_CLIENT_ID',
    value: '',
    concealed: false,
    required: false,
    description: 'OIDC client id for the Fermyon-hosted SPA',
  },
  {
    name: 'NETBIRD_API_TOKEN',
    value: '',
    concealed: true,
    required: false,
    description:
      'NetBird personal access token (Users → Me) for permanent Reverse Proxy HTTPS publish',
  },
  {
    name: 'OIDC_SCOPE',
    value: 'openid profile email',
    concealed: false,
    required: false,
  },
  {
    name: 'OIDC_FLOW',
    value: 'code',
    concealed: false,
    required: false,
  },
  {
    name: 'OIDC_LOGIN_BUTTON_TEXT',
    value: '',
    concealed: false,
    required: false,
  },
  {
    name: 'FEATURE_FLAGS',
    value:
      '{"GLOBAL_POLICY_VIOLATION_AUDIT":true,"GLOBAL_VULNERABILITY_AUDIT":true}',
    concealed: false,
    required: false,
  },
];

function run(cmd, args, { input, inherit = false } = {}) {
  const result = spawnSync(cmd, args, {
    encoding: 'utf8',
    input,
    stdio: inherit ? 'inherit' : ['pipe', 'pipe', 'pipe'],
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || '').trim();
    throw new Error(`${cmd} ${args.join(' ')} failed: ${err}`);
  }
  return (result.stdout || '').trim();
}

function listSecretNames() {
  const out = run('op', [
    'environment',
    'secret',
    'list',
    OP_ENVIRONMENT_ID,
    '--format=json',
  ]);
  if (!out) {
    return [];
  }
  const parsed = JSON.parse(out);
  return parsed.map((row) => row.name || row.NAME).filter(Boolean);
}

function secretExists(name) {
  return listSecretNames().includes(name);
}

function upsertSecret(name, value, concealed) {
  const exists = secretExists(name);
  if (exists) {
    if (value === undefined || value === null) {
      return { name, action: 'skipped-empty' };
    }
    run('op', [
      'environment',
      'secret',
      'edit',
      name,
      `--environment=${OP_ENVIRONMENT_ID}`,
      `--value=${value}`,
      `--concealed=${concealed ? 'true' : 'false'}`,
    ]);
    return { name, action: 'updated' };
  }
  if (value === undefined || value === null || value === '') {
    run('op', [
      'environment',
      'secret',
      'create',
      name,
      `--environment=${OP_ENVIRONMENT_ID}`,
      '--value=',
      `--concealed=${concealed ? 'true' : 'false'}`,
    ]);
    return { name, action: 'created-empty' };
  }
  run('op', [
    'environment',
    'secret',
    'create',
    name,
    `--environment=${OP_ENVIRONMENT_ID}`,
    `--value=${value}`,
    `--concealed=${concealed ? 'true' : 'false'}`,
  ]);
  return { name, action: 'created' };
}

async function sdkListVariables() {
  const token = process.env.OP_SERVICE_ACCOUNT_TOKEN;
  if (!token) {
    return null;
  }
  const client = await createClient({
    auth: token,
    integrationName: 'dependencytrack-fe-wasm-spin-env',
    integrationVersion: '5.2.0',
  });
  const { variables } =
    await client.environments.getVariables(OP_ENVIRONMENT_ID);
  return variables.map((v) => ({
    name: v.name,
    masked: Boolean(v.masked),
    hasValue: Boolean(v.value) && v.value !== '••••••••',
  }));
}

function cliListVariables() {
  const out = run('op', [
    'environment',
    'secret',
    'list',
    OP_ENVIRONMENT_ID,
    '--format=json',
  ]);
  if (!out) {
    return [];
  }
  const parsed = JSON.parse(out);
  return parsed.map((row) => ({
    name: row.name || row.NAME,
    concealed: row.concealed ?? row.CONCEALED ?? true,
    hasValue: true,
  }));
}

function revealSecret(name) {
  const out = run('op', [
    'environment',
    'secret',
    'get',
    name,
    `--environment=${OP_ENVIRONMENT_ID}`,
    '--reveal',
    '--format=json',
  ]);
  const parsed = JSON.parse(out);
  return parsed.value ?? parsed.VALUE ?? '';
}

function syncGithubSecrets() {
  const results = [];
  for (const name of GITHUB_SECRET_NAMES) {
    if (!secretExists(name)) {
      results.push({ name, action: 'missing-in-1password' });
      continue;
    }
    const value = revealSecret(name);
    if (!value) {
      results.push({ name, action: 'empty-in-1password' });
      continue;
    }
    run('gh', ['secret', 'set', name], { input: value });
    results.push({ name, action: 'synced-to-github' });
  }
  return results;
}

function ensureDefaults() {
  const results = [];
  for (const def of DEFAULT_VARIABLES) {
    if (secretExists(def.name)) {
      results.push({ name: def.name, action: 'exists' });
      continue;
    }
    if (def.required && !def.value) {
      results.push({
        name: def.name,
        action: 'missing-required',
        hint:
          'Set via 1Password UI or: node scripts/spin-env.mjs upsert --name ' +
          def.name +
          ' --value <secret>',
      });
      continue;
    }
    if (!def.value) {
      results.push({
        name: def.name,
        action: 'skipped-no-default',
      });
      continue;
    }
    results.push(upsertSecret(def.name, def.value, def.concealed));
  }
  return results;
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));

  switch (command) {
    case 'status': {
      const cli = cliListVariables();
      let sdk;
      try {
        sdk = await sdkListVariables();
      } catch (error) {
        sdk = { error: error.message };
      }
      printJson({
        environmentId: OP_ENVIRONMENT_ID,
        environmentName: OP_ENVIRONMENT_NAME,
        secrets: cli.map((s) => s.name),
        sdk,
        expected: DEFAULT_VARIABLES.map((d) => d.name),
        githubSecrets: GITHUB_SECRET_NAMES,
      });
      break;
    }
    case 'ensure-defaults': {
      printJson({
        environmentId: OP_ENVIRONMENT_ID,
        results: ensureDefaults(),
      });
      break;
    }
    case 'sync-github': {
      printJson({
        environmentId: OP_ENVIRONMENT_ID,
        results: syncGithubSecrets(),
      });
      break;
    }
    case 'upsert': {
      const name = flags.name;
      if (!name) {
        throw new Error('upsert requires --name');
      }
      if (flags.value === undefined) {
        throw new Error('upsert requires --value');
      }
      const concealed = flags.concealed !== 'false';
      printJson({
        environmentId: OP_ENVIRONMENT_ID,
        result: upsertSecret(name, flags.value, concealed),
      });
      break;
    }
    case 'help':
    case undefined: {
      process.stdout.write(`spin-env — 1Password Environment ↔ GitHub sync

Environment: ${OP_ENVIRONMENT_NAME} (${OP_ENVIRONMENT_ID})

Commands:
  status              List secret names (no values)
  ensure-defaults     Create missing non-secret defaults
  sync-github         Copy FERMYON_CLOUD_TOKEN to GitHub Actions secrets
  upsert --name N --value V [--concealed=false]

Requires: op CLI signed in, gh auth for sync-github.
Optional: OP_SERVICE_ACCOUNT_TOKEN for SDK status reads.
`);
      break;
    }
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  });
}
