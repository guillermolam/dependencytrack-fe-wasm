#!/usr/bin/env node
/**
 * Publish Aralez (bound on DT_API_PORT) through NetBird Reverse Proxy HTTPS.
 *
 * Prefer a permanent dashboard/API service (survives CLI exit). Falls back to
 * ephemeral `netbird expose` when Peer Expose is enabled but no API token.
 *
 * Callers: Taskfile.yml tasks dt:netbird-proxy, dt:netbird, dt:publish
 *   (node scripts/expose-aralez-via-netbird.mjs). No other script creates a
 *   permanent NetBird Reverse Proxy service; netbird-mesh-url / validate-netbird
 *   only resolve mesh URLs and contracts.
 *
 * Reads: NETBIRD_API_TOKEN, netbird status --json, GET /accounts|/peers|/groups|
 *   /reverse-proxies/domains|/services. Writes: PUT account peer_expose_*,
 *   POST /reverse-proxies/services (HTTP peer:18080, pass_host_header false, no SSO).
 *
 * User instruction: "Implement the plan as specified" (NetBird WireGuard → Fermyon).
 *
 * Usage:
 *   node scripts/expose-aralez-via-netbird.mjs
 *   node scripts/expose-aralez-via-netbird.mjs --port 18080 --subdomain dtrack-api
 *   node scripts/expose-aralez-via-netbird.mjs --enable-peer-expose-only
 *   node scripts/expose-aralez-via-netbird.mjs --ephemeral
 */

import { spawnSync } from 'node:child_process';
import http from 'node:http';
import process from 'node:process';
import {
  DT_PORTS,
  NETBIRD_EXPOSE,
  buildExposeArgv,
  parseArgs,
  parseNetbirdPeerIdentity,
} from './lib/deploy-config.mjs';

const API = 'https://api.netbird.io/api';
const SERVICE_SUBDOMAIN_DEFAULT = 'dtrack-api';

function requireToken() {
  const token = process.env.NETBIRD_API_TOKEN || process.env.NB_API_TOKEN;
  if (!token) {
    throw new Error(
      'NETBIRD_API_TOKEN missing. Create one under NetBird → Users → Me, then export it (or store in 1Password).',
    );
  }
  return token;
}

async function api(method, path, body, token) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Token ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const parsed = (() => {
    if (!text) {
      return null;
    }
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  })();
  if (!response.ok) {
    const msg =
      (parsed && (parsed.message || parsed.error || parsed.detail)) ||
      text ||
      response.statusText;
    throw new Error(`${method} ${path} → HTTP ${response.status}: ${msg}`);
  }
  return parsed ?? (text ? { raw: text } : null);
}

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

function probeLocal(port, host) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/version',
        method: 'GET',
        headers: { Host: host },
        timeout: 3_000,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(0);
    });
    req.on('error', () => resolve(0));
    req.end();
  });
}

async function enablePeerExpose(token) {
  const accounts = await api('GET', '/accounts', null, token);
  const account = Array.isArray(accounts) ? accounts[0] : accounts;
  if (!account?.id) {
    throw new Error('No NetBird account returned from GET /accounts');
  }
  const groups = await api('GET', '/groups', null, token);
  const allGroup =
    (Array.isArray(groups) ? groups : []).find(
      (g) => String(g.name).toLowerCase() === 'all',
    ) || (Array.isArray(groups) ? groups[0] : null);
  const peerExposeGroups = allGroup?.id ? [allGroup.id] : [];
  const settings = {
    ...(account.settings || {}),
    peer_expose_enabled: true,
    peer_expose_groups: peerExposeGroups,
  };
  await api('PUT', `/accounts/${account.id}`, { settings }, token);
  return {
    accountId: account.id,
    peer_expose_enabled: true,
    peer_expose_groups: peerExposeGroups,
  };
}

async function findLocalPeer(token, identity) {
  const peers = await api('GET', '/peers', null, token);
  const list = Array.isArray(peers) ? peers : [];
  const fqdn = identity.fqdn;
  const ip = identity.ip;
  const match =
    list.find((p) => p.dns_label === fqdn || p.fqdn === fqdn) ||
    list.find((p) => p.ip === ip) ||
    list.find(
      (p) =>
        p.connected &&
        (String(p.hostname || '')
          .toLowerCase()
          .includes('mac-studio') ||
          String(p.name || '')
            .toLowerCase()
            .includes('mac-studio')),
    ) ||
    list.find(
      (p) =>
        String(p.hostname || '')
          .toLowerCase()
          .includes('mac-studio') ||
        String(p.name || '')
          .toLowerCase()
          .includes('mac-studio'),
    );
  if (!match?.id) {
    throw new Error(
      `Could not find peer for ${fqdn || ip}. Is this machine enrolled?`,
    );
  }
  return match;
}

function buildServiceDomain(baseDomain, subdomain) {
  const base = String(baseDomain).replace(/^\.+/, '').replace(/\.$/, '');
  const sub = String(subdomain)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (!sub) {
    throw new Error('subdomain is required');
  }
  if (base.startsWith(`${sub}.`)) {
    return base;
  }
  return `${sub}.${base}`;
}

async function ensurePermanentService(token, { peer, port, subdomain }) {
  const domains = await api('GET', '/reverse-proxies/domains', null, token);
  const domainList = Array.isArray(domains) ? domains : [];
  const free =
    domainList.find((d) => d.type === 'free' && d.validated !== false) ||
    domainList.find((d) => String(d.domain || '').includes('proxy.netbird.io'));
  if (!free?.domain) {
    throw new Error(
      'No free reverse-proxy domain available. Is Reverse Proxy enabled for this account?',
    );
  }
  const domain = buildServiceDomain(free.domain, subdomain);
  const existing = await api('GET', '/reverse-proxies/services', null, token);
  const services = Array.isArray(existing) ? existing : [];
  const found = services.find(
    (s) =>
      s.domain === domain ||
      (Array.isArray(s.targets) &&
        s.targets.some(
          (t) =>
            t.target_type === 'peer' &&
            t.target_id === peer.id &&
            Number(t.port) === Number(port),
        )),
  );
  if (found) {
    return {
      created: false,
      id: found.id,
      domain: found.domain,
      url: `https://${found.domain}`,
      status: found.meta?.status || found.status || null,
    };
  }

  const payload = {
    name: domain,
    domain,
    mode: 'http',
    enabled: true,
    // Pass the public proxy Host so OrbStack Ingress/Aralez can route it
    // (ensure-netbird-ingress-host must include the service domain).
    pass_host_header: true,
    rewrite_redirects: false,
    private: false,
    auth: {
      password_auth: { enabled: false, password: '' },
      pin_auth: { enabled: false, pin: '' },
      bearer_auth: { enabled: false, distribution_groups: [] },
      link_auth: { enabled: false },
      header_auths: [],
    },
    targets: [
      {
        target_id: peer.id,
        target_type: 'peer',
        path: '/',
        access_action: 'inherit',
        protocol: 'http',
        port: Number(port),
        enabled: true,
      },
    ],
  };

  const created = await api(
    'POST',
    '/reverse-proxies/services',
    payload,
    token,
  );
  const createdDomain = created?.domain || domain;
  return {
    created: true,
    id: created?.id || null,
    domain: createdDomain,
    url: `https://${createdDomain}`,
    status: created?.meta?.status || created?.status || 'pending',
  };
}

function tryEphemeralExpose(port) {
  const argv = buildExposeArgv({
    port,
    protocol: NETBIRD_EXPOSE.protocol,
    namePrefix: NETBIRD_EXPOSE.namePrefix,
  });
  const child = spawnSync('netbird', argv, {
    encoding: 'utf8',
    timeout: 15_000,
  });
  const out = `${child.stdout || ''}\n${child.stderr || ''}`.trim();
  const urlMatch = out.match(/URL:\s*(https?:\/\/\S+)/i);
  if (child.status === 0 && urlMatch) {
    return { ok: true, url: urlMatch[1], output: out };
  }
  return {
    ok: false,
    reason: out || `netbird expose exited ${child.status}`,
  };
}

async function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const port = Number(flags.port || DT_PORTS.api);
  const subdomain = String(flags.subdomain || SERVICE_SUBDOMAIN_DEFAULT);
  const ephemeralOnly = flags.ephemeral === 'true' || flags.ephemeral === true;
  const enableOnly =
    flags['enable-peer-expose-only'] === 'true' ||
    flags['enable-peer-expose-only'] === true;
  const skipLocalProbe =
    flags['skip-local-probe'] === 'true' || flags['skip-local-probe'] === true;

  const identity = parseNetbirdPeerIdentity(runNetbirdStatus());
  if (!identity.managementConnected) {
    throw new Error('NetBird Management is not Connected (run netbird up)');
  }

  if (!skipLocalProbe) {
    const host = identity.fqdn || 'dtrack-api.orb.local';
    const status = await probeLocal(port, host);
    if (!(status >= 200 && status < 400)) {
      const orb = await probeLocal(port, 'dtrack-api.orb.local');
      if (!(orb >= 200 && orb < 400)) {
        throw new Error(
          `Nothing healthy on 127.0.0.1:${port} (run task dt:forward-netbird + ensure-netbird-ingress-host)`,
        );
      }
    }
  }

  const result = {
    ok: false,
    mode: null,
    apiUrl: null,
    identity: {
      fqdn: identity.fqdn,
      ip: identity.ip,
    },
    peerExpose: null,
    service: null,
    fermyonHint: null,
    notes: [
      'Fermyon SPA needs HTTPS api_base_url (Reverse Proxy), not mesh http://peer:18080.',
      'Do not enable NetBird Reverse Proxy SSO on this API service (breaks SPA XHR).',
      'Use Spin oidc_* variables for Dependency-Track OIDC login.',
    ],
  };

  let token = null;
  try {
    token = requireToken();
  } catch (error) {
    if (enableOnly) {
      throw error;
    }
    result.notes.push(error.message);
  }

  if (token) {
    result.peerExpose = await enablePeerExpose(token);
    if (enableOnly) {
      result.ok = true;
      result.mode = 'peer-expose-enabled';
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
    if (!ephemeralOnly) {
      const peer = await findLocalPeer(token, identity);
      result.service = await ensurePermanentService(token, {
        peer,
        port,
        subdomain,
      });
      result.ok = true;
      result.mode = 'permanent-reverse-proxy';
      result.apiUrl = result.service.url;
      result.fermyonHint = `task dt:fermyon API_BASE_URL=${result.apiUrl}`;
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return;
    }
  }

  const exposed = tryEphemeralExpose(port);
  if (exposed.ok) {
    result.ok = true;
    result.mode = 'ephemeral-cli';
    result.apiUrl = exposed.url;
    result.fermyonHint = `task dt:fermyon API_BASE_URL=${exposed.url}`;
    result.notes.push(
      'Ephemeral expose dies when the process stops; prefer permanent service with NETBIRD_API_TOKEN.',
    );
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  result.ok = false;
  result.mode = 'blocked';
  result.notes.push(
    exposed.reason || 'Peer Expose not available',
    'Dashboard: Settings → Clients → Enable Peer Expose + Allowed peer groups, then Networking → Reverse Proxy → Add Service (Peer → port 18080, Pass Host Header off, no SSO).',
  );
  process.stderr.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
