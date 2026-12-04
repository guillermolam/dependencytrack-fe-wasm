#!/usr/bin/env node
/**
 * Real auth probe against Dependency-Track API (break-glass managed login
 * and/or X-Api-Key). Complements smoke-deploy.mjs which only hits SPA + /version.
 *
 * Callers: Taskfile.yml dt:probe-login → node scripts/probe-dt-login.mjs
 *          scripts/dtrack-cli.mjs probe
 * No existing script authenticates (smoke-deploy only GETs /api/version).
 *
 * Reads: API_BASE_URL / DT_ADMIN_* / DT_API_KEY env and CLI flags.
 * Writes: JSON probe report to stdout/stderr (never prints raw JWT/password).
 *
 * User: "DT configuration and hardening, still missing real probe which involves
 * login, using dtrack cli, etc." + OIDC IdP "has to be publicly exposed as well"
 */

import process from 'node:process';
import { parseArgs } from './lib/deploy-config.mjs';

const FORCE = 'FORCE_PASSWORD_CHANGE';

function mask(s) {
  return s ? `[len=${String(s).length}]` : null;
}

async function postForm(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    redirect: 'manual',
  });
  const text = await res.text();
  return { status: res.status, text };
}

async function getJson(url, headers) {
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

async function ensureSession(apiRoot, username, password, newPassword) {
  const loginUrl = `${apiRoot}/api/v1/user/login`;
  let attempt = await postForm(loginUrl, { username, password });
  let passwordChanged = false;

  if (attempt.status === 401 && attempt.text.trim() === FORCE) {
    if (!newPassword || newPassword === password) {
      throw new Error(
        'FORCE_PASSWORD_CHANGE: set DT_ADMIN_NEW_PASSWORD (different from current)',
      );
    }
    const change = await postForm(
      `${apiRoot}/api/v1/user/forceChangePassword`,
      {
        username,
        password,
        newPassword,
        confirmPassword: newPassword,
      },
    );
    if (change.status !== 200) {
      throw new Error(
        `forceChangePassword → HTTP ${change.status}: ${change.text.slice(0, 120)}`,
      );
    }
    passwordChanged = true;
    attempt = await postForm(loginUrl, {
      username,
      password: newPassword,
    });
  }

  if (attempt.status !== 200) {
    throw new Error(
      `login → HTTP ${attempt.status}: ${attempt.text.slice(0, 160)}`,
    );
  }

  // DT 5.2 returns an opaque bearer session token (not a JWT).
  const token = attempt.text.trim();
  if (!token || /\s/.test(token) || token.length < 16) {
    throw new Error('login did not return a bearer session token');
  }
  return { token, passwordChanged };
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const apiRoot = String(
    flags['api-base-url'] ||
      flags.apiBaseUrl ||
      process.env.API_BASE_URL ||
      'https://dtrack-api.eu1.netbird.services',
  ).replace(/\/$/, '');
  const username = flags.username || process.env.DT_ADMIN_USER || 'admin';
  const password = flags.password || process.env.DT_ADMIN_PASSWORD || 'admin';
  const newPassword =
    flags['new-password'] || process.env.DT_ADMIN_NEW_PASSWORD || '';
  const apiKey = flags['api-key'] || process.env.DT_API_KEY || '';

  const result = { ok: false, apiRoot, checks: [] };

  const version = await getJson(`${apiRoot}/api/version`);
  result.checks.push({
    name: 'api:version',
    status: version.status,
    ok: version.status === 200,
  });

  const requireOidc =
    flags['require-oidc'] === true ||
    flags['require-oidc'] === 'true' ||
    process.env.DT_PROBE_REQUIRE_OIDC === '1';
  // DT returns plain text "true"/"false"; Accept: application/json → 406.
  const oidcRes = await fetch(`${apiRoot}/api/v1/oidc/available`, {
    headers: { Accept: 'text/plain' },
  });
  const oidcText = (await oidcRes.text()).trim();
  const oidc = { status: oidcRes.status, text: oidcText };
  const oidcReady = oidc.status === 200 && oidcText === 'true';
  result.checks.push({
    name: 'api:oidc-available',
    status: oidc.status,
    body: (oidc.text || '').trim().slice(0, 32),
    // Password/API-key probes stay green without OIDC; use --require-oidc for SSO gate.
    ok: requireOidc ? oidcReady : true,
    soft: !requireOidc,
    oidcReady,
    note: oidcReady
      ? 'OIDC enabled on server'
      : 'OIDC not available yet (need public IdP + dt:oidc-apply)',
  });

  let authHeaders = {};
  if (apiKey) {
    authHeaders = { 'X-Api-Key': apiKey };
    result.checks.push({ name: 'auth:mode', ok: true, mode: 'api-key' });
  } else {
    try {
      const session = await ensureSession(
        apiRoot,
        username,
        password,
        newPassword,
      );
      authHeaders = { Authorization: `Bearer ${session.token}` };
      result.checks.push({
        name: 'auth:login',
        ok: true,
        mode: 'password',
        user: username,
        password: mask(password),
        token: mask(session.token),
        passwordChanged: session.passwordChanged,
      });
    } catch (error) {
      result.checks.push({
        name: 'auth:login',
        ok: false,
        error: error.message || String(error),
      });
    }
  }

  if (Object.keys(authHeaders).length) {
    const self = await getJson(`${apiRoot}/api/v1/user/self`, authHeaders);
    result.checks.push({
      name: 'api:user-self',
      status: self.status,
      ok: self.status === 200,
      username: self.json?.username || null,
    });

    const projects = await getJson(
      `${apiRoot}/api/v1/project?pageSize=1&pageNumber=1`,
      authHeaders,
    );
    result.checks.push({
      name: 'api:project-list',
      status: projects.status,
      ok: projects.status === 200,
    });
  }

  result.ok = result.checks.every((c) => c.ok);
  const out = `${JSON.stringify(result, null, 2)}\n`;
  if (!result.ok) {
    process.stderr.write(out);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(out);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
