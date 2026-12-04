#!/usr/bin/env node
/**
 * Minimal Dependency-Track CLI for lab probes (login / self / projects / probe).
 *
 * Callers: Taskfile.yml dt:cli → node scripts/dtrack-cli.mjs <cmd>
 * No other dtrack CLI wrapper exists in this repo (probe-dt-login is JSON-only).
 * Reads: API_BASE_URL, DT_ADMIN_*, DT_API_KEY. Writes: JSON/status to stdout.
 * User: "missing real probe which involves login, using dtrack cli, etc."
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

function usage() {
  process.stdout.write(`Usage:
  node scripts/dtrack-cli.mjs probe [--api-base-url URL]
  node scripts/dtrack-cli.mjs version
  node scripts/dtrack-cli.mjs login
  node scripts/dtrack-cli.mjs self
  node scripts/dtrack-cli.mjs projects

Auth: DT_API_KEY (X-Api-Key) or DT_ADMIN_USER/DT_ADMIN_PASSWORD
      (+ DT_ADMIN_NEW_PASSWORD on first FORCE_PASSWORD_CHANGE)
`);
}

async function postForm(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  return { status: res.status, text: await res.text() };
}

async function apiGet(url, headers) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function apiRootFromArgv(argv) {
  const idx = argv.indexOf('--api-base-url');
  if (idx >= 0 && argv[idx + 1]) {
    return argv[idx + 1].replace(/\/$/, '');
  }
  return (
    process.env.API_BASE_URL || 'https://dtrack-api.eu1.netbird.services'
  ).replace(/\/$/, '');
}

async function login(apiRoot) {
  const username = process.env.DT_ADMIN_USER || 'admin';
  const password = process.env.DT_ADMIN_PASSWORD || 'admin';
  const newPassword = process.env.DT_ADMIN_NEW_PASSWORD || '';
  let r = await postForm(`${apiRoot}/api/v1/user/login`, {
    username,
    password,
  });
  if (r.status === 401 && r.text.trim() === 'FORCE_PASSWORD_CHANGE') {
    if (!newPassword || newPassword === password) {
      throw new Error('Set DT_ADMIN_NEW_PASSWORD for force change');
    }
    const c = await postForm(`${apiRoot}/api/v1/user/forceChangePassword`, {
      username,
      password,
      newPassword,
      confirmPassword: newPassword,
    });
    if (c.status !== 200) {
      throw new Error(`forceChangePassword ${c.status}`);
    }
    r = await postForm(`${apiRoot}/api/v1/user/login`, {
      username,
      password: newPassword,
    });
  }
  if (r.status !== 200) {
    throw new Error(`login ${r.status}: ${r.text.slice(0, 120)}`);
  }
  return r.text.trim();
}

async function authHeaders(apiRoot) {
  if (process.env.DT_API_KEY) {
    return { 'X-Api-Key': process.env.DT_API_KEY };
  }
  const token = await login(apiRoot);
  return { Authorization: `Bearer ${token}` };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '-h' || cmd === '--help') {
    usage();
    return;
  }
  const apiRoot = apiRootFromArgv(rest);

  if (cmd === 'probe') {
    const probe = path.join(here, 'probe-dt-login.mjs');
    const filtered = [];
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] === '--api-base-url') {
        i += 1;
        continue;
      }
      filtered.push(rest[i]);
    }
    const result = spawnSync(
      process.execPath,
      [probe, '--api-base-url', apiRoot, ...filtered],
      { stdio: 'inherit' },
    );
    process.exitCode = result.status || 0;
    return;
  }

  if (cmd === 'version') {
    const v = await apiGet(`${apiRoot}/api/version`);
    process.stdout.write(`${JSON.stringify(v.json || v.text, null, 2)}\n`);
    process.exitCode = v.status === 200 ? 0 : 1;
    return;
  }

  const headers = await authHeaders(apiRoot);
  if (cmd === 'login') {
    process.stdout.write(
      `${JSON.stringify({
        ok: true,
        apiRoot,
        auth: process.env.DT_API_KEY ? 'api-key' : 'bearer',
      })}\n`,
    );
    return;
  }
  if (cmd === 'self') {
    const self = await apiGet(`${apiRoot}/api/v1/user/self`, headers);
    process.stdout.write(
      `${JSON.stringify(self.json || { status: self.status }, null, 2)}\n`,
    );
    process.exitCode = self.status === 200 ? 0 : 1;
    return;
  }
  if (cmd === 'projects') {
    const projects = await apiGet(
      `${apiRoot}/api/v1/project?pageSize=5&pageNumber=1`,
      headers,
    );
    process.stdout.write(
      `${JSON.stringify(projects.json || { status: projects.status }, null, 2)}\n`,
    );
    process.exitCode = projects.status === 200 ? 0 : 1;
    return;
  }

  usage();
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
