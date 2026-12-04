/**
 * Deterministic deploy/config helpers for Spin, Helm values, Taskfile, probes.
 * Pure functions only — no network, no kubectl, no secrets printed.
 */

export const OP_ENVIRONMENT_ID_DEFAULT = 'lhcdahtskuamop2hzp6vo7tfje';
export const OP_ENVIRONMENT_NAME = 'FERMYON_CLOUD';
export const GITHUB_SECRET_NAMES = Object.freeze(['FERMYON_CLOUD_TOKEN']);

export const DEFAULT_SPIN_VARIABLE_NAMES = Object.freeze([
  'FERMYON_CLOUD_TOKEN',
  'API_BASE_URL',
  'API_WITH_CREDENTIALS',
  'BACKEND_BASE_URL',
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_SCOPE',
  'OIDC_FLOW',
  'OIDC_LOGIN_BUTTON_TEXT',
  'FEATURE_FLAGS',
]);

/** Ports aligned with e2e/compose.yaml and Taskfile defaults. */
export const DT_PORTS = Object.freeze({
  api: 18080,
  management: 19000,
});

/** SPA runtime config contract (public/static/config.json + Spin config-handler). */
export const FRONTEND_CONFIG_KEYS = Object.freeze([
  'API_BASE_URL',
  'API_WITH_CREDENTIALS',
  'FEATURE_FLAGS',
  'OIDC_CLIENT_ID',
  'OIDC_FLOW',
  'OIDC_ISSUER',
  'OIDC_LOGIN_BUTTON_TEXT',
  'OIDC_SCOPE',
]);

export const REQUIRED_DT_CORS_ENV = Object.freeze([
  'DT_CORS_ENABLED',
  'DT_CORS_ALLOWED_ORIGINS',
  'DT_CORS_ALLOWED_METHODS',
  'DT_CORS_ALLOWED_HEADERS',
  'DT_CORS_EXPOSED_HEADERS',
]);

export const REQUIRED_SPIN_TOML_MARKERS = Object.freeze([
  'spin_manifest_version = 2',
  'route = "/static/config.json"',
  'route = "/api/..."',
  'key_value_stores = ["default"]',
  'spin_static_fs.wasm',
  'FALLBACK_PATH',
]);

export const REQUIRED_TASKFILE_TASKS = Object.freeze([
  'dt:check',
  'dt:install',
  'dt:wait',
  'dt:forward',
  'dt:forward-netbird',
  'dt:netbird',
  'dt:fermyon',
  'dt:up',
  'dt:down',
  'dt:test',
  'dt:smoke',
  'aralez:install',
  'dt:ingress',
  'dt:ingress-url',
  'router:status',
  'router:port-forward-list',
  'router:expose-aralez',
  'dt:publish',
  'dt:netbird-validate',
  'dt:netbird-proxy',
  'dt:fermyon-oidc',
  'dt:oidc-apply',
  'dt:harden',
  'dt:yubikey-ready',
  'dt:probe-login',
  'dt:cli',
  'dt:oidc-idp-proxy',
  'dt:casdoor-up',
  'dt:casdoor-forward',
]);

export const REQUIRED_ARALEZ_VALUES_MARKERS = Object.freeze([
  'ghcr.io/sadoyan/aralez',
  'ingressClass: aralez',
  'aralez.proxy/ingress-controller',
  'type: LoadBalancer',
  "tag: '0.96.1'",
]);

export const REQUIRED_ARALEZ_INGRESS_MARKERS = Object.freeze([
  'ingressClassName: aralez',
  'dtrack-dependency-track-api-server',
  'dtrack-api.orb.local',
  'aralez.rs/rate_limit',
]);

/** Post-deploy SPA paths probed by smoke-deploy (must not return 4xx/5xx). */
export const SMOKE_SPA_PATHS = Object.freeze([
  '/',
  '/static/config.json',
  '/dashboard',
  '/login',
  '/projects',
  '/components',
  '/vulnerabilities',
  '/licenses',
  '/tags',
  '/change-password',
]);

/**
 * Vue Router paths exercised by Spin route integration tests.
 * Keep paths static (no :uuid) so unauthenticated shells still resolve.
 */
export const INTEGRATION_SPA_ROUTES = Object.freeze([
  { path: '/', name: 'Home' },
  { path: '/login', name: 'Login' },
  { path: '/dashboard', name: 'Dashboard' },
  { path: '/projects', name: 'Projects' },
  { path: '/components', name: 'Component Lookup' },
  { path: '/vulnerabilities', name: 'Vulnerabilities' },
  { path: '/licenses', name: 'Licenses' },
  { path: '/tags', name: 'Tags' },
  { path: '/change-password', name: 'PasswordForceChange' },
  { path: '/policyViolationAudit', name: 'Policy Violation Audit' },
]);

/**
 * NetBird Peer Expose defaults (docs: netbird expose <port> [flags]).
 * Protocol http is correct for DT API; name prefix rules from expose-from-cli.mdx.
 */
export const NETBIRD_EXPOSE = Object.freeze({
  port: DT_PORTS.api,
  protocol: 'http',
  namePrefix: 'dtrack-api',
});

/** Fermyon SPA OIDC callback (register this redirect URI on the IdP client). */
export const FERMYON_OIDC_REDIRECT_URI =
  'https://dependencytrack-yhmsdrfu.fermyon.app/static/oidc-callback.html';

/**
 * Build https:// Reverse Proxy URL for Fermyon (never mesh http://peer:port).
 * @param {string} domain hostname without scheme
 */
export function buildReverseProxyApiUrl(domain) {
  if (!domain || typeof domain !== 'string') {
    throw new Error('domain is required');
  }
  const host = domain.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return `https://${host}`;
}

/** Access-policy shape for mesh reachability when Peer Expose is unavailable. */
export const NETBIRD_ACCESS_POLICY_KEYS = Object.freeze([
  'name',
  'protocol',
  'ports',
  'sourceGroups',
  'destinationGroups',
]);

/**
 * Strip CIDR suffix from NetBird IP lines (`100.64.1.2/16` → `100.64.1.2`).
 * @param {string} value
 */
export function stripCidr(value) {
  if (!value || typeof value !== 'string') {
    return null;
  }
  return value.trim().split('/')[0] || null;
}

/**
 * Peer Expose `--with-name-prefix` rules (NetBird docs):
 * 1–32 chars, lowercase letters/numbers/hyphens, start and end alphanumeric.
 * @param {string} prefix
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertNetbirdNamePrefix(prefix) {
  if (typeof prefix !== 'string' || !prefix) {
    return { ok: false, reason: 'name prefix is required' };
  }
  if (prefix.length < 1 || prefix.length > 32) {
    return { ok: false, reason: 'name prefix must be 1–32 characters' };
  }
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(prefix)) {
    return {
      ok: false,
      reason:
        'name prefix must be lowercase letters, numbers, hyphens; start and end alphanumeric',
    };
  }
  return { ok: true };
}

/**
 * @param {{ port?: number|string, protocol?: string, namePrefix?: string }} [opts]
 * @returns {string[]} argv for spawn (without shell)
 */
export function buildExposeArgv(opts = {}) {
  const port = opts.port ?? NETBIRD_EXPOSE.port;
  const protocol = opts.protocol ?? NETBIRD_EXPOSE.protocol;
  const namePrefix = opts.namePrefix ?? NETBIRD_EXPOSE.namePrefix;
  const prefixCheck = assertNetbirdNamePrefix(namePrefix);
  if (!prefixCheck.ok) {
    throw new Error(prefixCheck.reason);
  }
  return [
    'expose',
    String(port),
    `--protocol=${protocol}`,
    `--with-name-prefix=${namePrefix}`,
  ];
}

/**
 * @param {string} statusText raw `netbird status` / `netbird status -d` stdout
 * @returns {{ fqdn: string|null, ip: string|null, managementConnected: boolean|null }}
 */
export function parseNetbirdStatus(statusText) {
  const text = String(statusText || '');
  const fqdnMatch = text.match(/^FQDN:\s*(.+)$/m);
  const ipMatch = text.match(/^NetBird IP:\s*([^\s]+)/m);
  const managementMatch = text.match(
    /^Management:\s*(Connected|Disconnected)/im,
  );
  return {
    fqdn: fqdnMatch ? fqdnMatch[1].trim() : null,
    ip: stripCidr(ipMatch ? ipMatch[1] : null),
    managementConnected: managementMatch
      ? managementMatch[1].toLowerCase() === 'connected'
      : null,
  };
}

/**
 * Prefer `netbird status --json` (CLI `-j`). Tolerates camelCase / snake variants.
 * @param {unknown} json
 * @returns {{ fqdn: string|null, ip: string|null, managementConnected: boolean|null }}
 */
export function parseNetbirdStatusJson(json) {
  const body = typeof json === 'string' ? JSON.parse(json) : json;
  if (!body || typeof body !== 'object') {
    return { fqdn: null, ip: null, managementConnected: null };
  }
  const fqdn =
    body.fqdn || body.FQDN || body.peer?.fqdn || body.peer?.FQDN || null;
  const rawIp =
    body.netBirdIp ||
    body.netbirdIp ||
    body.netBirdIP ||
    body.ip ||
    body['NetBird IP'] ||
    body.peer?.netBirdIp ||
    body.peer?.ip ||
    null;
  let managementConnected = null;
  const mgmt =
    body.management ||
    body.managementStatus ||
    body.Management ||
    body.peer?.management;
  if (typeof mgmt === 'boolean') {
    managementConnected = mgmt;
  } else if (typeof mgmt === 'string') {
    managementConnected = /connected/i.test(mgmt);
  } else if (mgmt && typeof mgmt === 'object' && 'connected' in mgmt) {
    managementConnected = Boolean(mgmt.connected);
  }
  return {
    fqdn: fqdn ? String(fqdn).trim() : null,
    ip: stripCidr(rawIp != null ? String(rawIp) : null),
    managementConnected,
  };
}

/**
 * Auto-detect text vs JSON status payloads.
 * @param {string|object} input
 */
export function parseNetbirdPeerIdentity(input) {
  if (input && typeof input === 'object') {
    return parseNetbirdStatusJson(input);
  }
  const text = String(input || '').trim();
  if (text.startsWith('{') || text.startsWith('[')) {
    return parseNetbirdStatusJson(text);
  }
  return parseNetbirdStatus(text);
}

/**
 * @param {{ managementConnected: boolean|null, fqdn: string|null, ip: string|null }} identity
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertNetbirdPeerReady(identity) {
  if (!identity || typeof identity !== 'object') {
    return { ok: false, reason: 'identity is required' };
  }
  if (identity.managementConnected === false) {
    return {
      ok: false,
      reason: 'Management is not Connected (run netbird up)',
    };
  }
  if (!identity.fqdn && !identity.ip) {
    return { ok: false, reason: 'missing FQDN and NetBird IP' };
  }
  return { ok: true };
}

/**
 * Mesh-fallback ACL policy (Networking → Access Control → Policies).
 * @param {unknown} policy
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertNetbirdAccessPolicy(policy) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
    return { ok: false, reason: 'policy must be an object' };
  }
  for (const key of NETBIRD_ACCESS_POLICY_KEYS) {
    if (!(key in policy)) {
      return { ok: false, reason: `missing key ${key}` };
    }
  }
  if (String(policy.protocol).toUpperCase() !== 'TCP') {
    return { ok: false, reason: 'protocol must be TCP for DT API' };
  }
  if (!Array.isArray(policy.ports) || policy.ports.length === 0) {
    return { ok: false, reason: 'ports must be a non-empty array' };
  }
  const ports = policy.ports.map(String);
  if (!ports.includes(String(DT_PORTS.api))) {
    return {
      ok: false,
      reason: `ports must include API port ${DT_PORTS.api}`,
    };
  }
  if (!Array.isArray(policy.sourceGroups) || !policy.sourceGroups.length) {
    return { ok: false, reason: 'sourceGroups must be a non-empty array' };
  }
  if (
    !Array.isArray(policy.destinationGroups) ||
    !policy.destinationGroups.length
  ) {
    return { ok: false, reason: 'destinationGroups must be a non-empty array' };
  }
  return { ok: true };
}

/**
 * @param {string} fqdn
 * @param {number|string} [port=DT_PORTS.api]
 * @returns {string}
 */
export function buildMeshApiUrl(fqdn, port = DT_PORTS.api) {
  if (!fqdn || typeof fqdn !== 'string') {
    throw new Error('fqdn is required');
  }
  return `http://${fqdn.replace(/\/$/, '')}:${port}`;
}

/**
 * Validate DT management /health/ready (or /health/live) JSON.
 * @param {unknown} body
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertHealthPayload(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, reason: 'body must be an object' };
  }
  if (body.status !== 'UP') {
    return { ok: false, reason: `status is ${JSON.stringify(body.status)}` };
  }
  if (!Array.isArray(body.checks)) {
    return { ok: false, reason: 'checks must be an array' };
  }
  return { ok: true };
}

/**
 * Validate SPA config.json shape (strings for credentials flag).
 * @param {unknown} config
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertFrontendConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return { ok: false, reason: 'config must be an object' };
  }
  for (const key of FRONTEND_CONFIG_KEYS) {
    if (!(key in config)) {
      return { ok: false, reason: `missing key ${key}` };
    }
  }
  if (typeof config.API_WITH_CREDENTIALS !== 'string') {
    return {
      ok: false,
      reason:
        'API_WITH_CREDENTIALS must be a string (SPA calls .toLowerCase())',
    };
  }
  if (
    !config.FEATURE_FLAGS ||
    typeof config.FEATURE_FLAGS !== 'object' ||
    Array.isArray(config.FEATURE_FLAGS)
  ) {
    return { ok: false, reason: 'FEATURE_FLAGS must be an object' };
  }
  return { ok: true };
}

/**
 * @param {string} spinToml
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertSpinToml(spinToml) {
  const text = String(spinToml || '');
  for (const marker of REQUIRED_SPIN_TOML_MARKERS) {
    if (!text.includes(marker)) {
      return { ok: false, reason: `spin.toml missing marker: ${marker}` };
    }
  }
  if (text.includes('sqlite_databases')) {
    return {
      ok: false,
      reason:
        'spin.toml should use key_value_stores for Spin metadata, not sqlite_databases',
    };
  }
  if (text.includes('ALPINE_CORS')) {
    return { ok: false, reason: 'spin.toml must not reference ALPINE_CORS' };
  }
  return { ok: true };
}

/**
 * @param {string} valuesYaml
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertHelmValuesLocal(valuesYaml) {
  const text = String(valuesYaml || '');
  if (!/frontend:\s*\n\s*enabled:\s*false/.test(text)) {
    return {
      ok: false,
      reason: 'frontend.enabled must be false (SPA on Fermyon)',
    };
  }
  for (const envName of REQUIRED_DT_CORS_ENV) {
    if (!text.includes(envName)) {
      return { ok: false, reason: `missing DT v5 CORS env ${envName}` };
    }
  }
  if (/ALPINE_CORS_/.test(text)) {
    return {
      ok: false,
      reason: 'ALPINE_CORS_* is rejected by DT 5.2+; use DT_CORS_*',
    };
  }
  if (/DT_CORS_ALLOWED_ORIGINS[\s\S]{0,80}\*/.test(text)) {
    return {
      ok: false,
      reason:
        'DT_CORS_ALLOWED_ORIGINS must not be *; use Fermyon SPA origin allowlist',
    };
  }
  if (!text.includes('dependencytrack-yhmsdrfu.fermyon.app')) {
    return {
      ok: false,
      reason: 'DT_CORS_ALLOWED_ORIGINS must include Fermyon SPA origin',
    };
  }
  return { ok: true };
}

/**
 * @param {string} valuesYaml
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertAralezValuesLocal(valuesYaml) {
  const text = String(valuesYaml || '');
  for (const marker of REQUIRED_ARALEZ_VALUES_MARKERS) {
    if (!text.includes(marker)) {
      return {
        ok: false,
        reason: `deploy/aralez/values-local.yaml missing: ${marker}`,
      };
    }
  }
  if (/Access-Control-Allow-Origin\s*:\s*\*/.test(text)) {
    return {
      ok: false,
      reason:
        'Aralez must not inject Access-Control-Allow-Origin:*; DT_CORS_* owns CORS',
    };
  }
  return { ok: true };
}

/**
 * @param {string} ingressYaml
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertAralezIngress(ingressYaml) {
  const text = String(ingressYaml || '');
  for (const marker of REQUIRED_ARALEZ_INGRESS_MARKERS) {
    if (!text.includes(marker)) {
      return {
        ok: false,
        reason: `deploy/dt/ingress-aralez.yaml missing: ${marker}`,
      };
    }
  }
  return { ok: true };
}

/**
 * @param {string} taskfileYaml
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertTaskfile(taskfileYaml) {
  const text = String(taskfileYaml || '');
  for (const task of REQUIRED_TASKFILE_TASKS) {
    if (!text.includes(`${task}:`)) {
      return { ok: false, reason: `Taskfile missing task ${task}` };
    }
  }
  if (!text.includes(String(DT_PORTS.api))) {
    return {
      ok: false,
      reason: `Taskfile must reference API port ${DT_PORTS.api}`,
    };
  }
  return { ok: true };
}

/**
 * @param {string} workflowYaml
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function assertSpinDeployWorkflow(workflowYaml) {
  const text = String(workflowYaml || '');
  const markers = [
    'FERMYON_CLOUD_TOKEN',
    'kv:default=dependencytrack-kv',
    'spin cloud deploy',
    'spin build',
    'api_base_url',
    'scripts/smoke-deploy.mjs',
    'scripts/validate-netbird.mjs',
    'e2e/spin',
    '--require-api',
  ];
  for (const marker of markers) {
    if (!text.includes(marker)) {
      return { ok: false, reason: `ci-spin-deploy.yaml missing: ${marker}` };
    }
  }
  return { ok: true };
}

/**
 * Classify an HTTP status for deploy smoke monitoring.
 * Failures: any 4xx (including 400) and any 5xx (including 500).
 * @param {number} status
 * @returns {'ok'|'client_error'|'server_error'|'other'}
 */
export function classifyHttpStatus(status) {
  const code = Number(status);
  if (!Number.isFinite(code)) {
    return 'other';
  }
  if (code >= 200 && code < 400) {
    return 'ok';
  }
  if (code >= 400 && code < 500) {
    return 'client_error';
  }
  if (code >= 500 && code < 600) {
    return 'server_error';
  }
  return 'other';
}

/**
 * @param {number} status
 * @returns {{ ok: true } | { ok: false, reason: string, class: string }}
 */
export function assertSmokeHttpStatus(status) {
  const kind = classifyHttpStatus(status);
  if (kind === 'ok') {
    return { ok: true };
  }
  if (kind === 'client_error') {
    return {
      ok: false,
      class: kind,
      reason: `HTTP ${status} client error (4xx)`,
    };
  }
  if (kind === 'server_error') {
    return {
      ok: false,
      class: kind,
      reason: `HTTP ${status} server error (5xx)`,
    };
  }
  return {
    ok: false,
    class: kind,
    reason: `unexpected HTTP status ${status}`,
  };
}

/**
 * Build absolute smoke probe URLs for a deployed SPA base.
 * @param {string} baseUrl
 * @param {string[]} [paths=SMOKE_SPA_PATHS]
 */
export function buildSmokeUrls(baseUrl, paths = SMOKE_SPA_PATHS) {
  if (!baseUrl || typeof baseUrl !== 'string') {
    throw new Error('baseUrl is required');
  }
  const base = baseUrl.replace(/\/$/, '');
  return paths.map((path) => {
    const p = path.startsWith('/') ? path : `/${path}`;
    return `${base}${p}`;
  });
}

/**
 * Summarize probe results into a deploy monitoring verdict.
 * @param {Array<{ name: string, url: string, status?: number, error?: string, required?: boolean }>} results
 */
export function summarizeSmokeResults(results) {
  const failures = [];
  for (const row of results || []) {
    if (row.error) {
      if (row.required !== false) {
        failures.push({
          name: row.name,
          url: row.url,
          reason: row.error,
        });
      }
      continue;
    }
    const check = assertSmokeHttpStatus(row.status);
    if (!check.ok) {
      failures.push({
        name: row.name,
        url: row.url,
        reason: check.reason,
      });
    }
  }
  return {
    ok: failures.length === 0,
    failures,
    checked: (results || []).length,
  };
}

/**
 * CLI arg parser shared with spin-env and smoke/validate CLIs.
 * Leading `--flags` are allowed with no positional command.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  let command;
  let rest = argv;
  if (argv[0] && !String(argv[0]).startsWith('--')) {
    command = argv[0];
    rest = argv.slice(1);
  }
  const flags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg.startsWith('--')) {
      const [key, inline] = arg.slice(2).split('=');
      if (inline !== undefined) {
        flags[key] = inline;
      } else if (rest[i + 1] && !rest[i + 1].startsWith('--')) {
        flags[key] = rest[i + 1];
        i += 1;
      } else {
        flags[key] = 'true';
      }
    }
  }
  return { command, flags };
}
