import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPIN_VARIABLE_NAMES,
  DT_PORTS,
  FRONTEND_CONFIG_KEYS,
  GITHUB_SECRET_NAMES,
  INTEGRATION_SPA_ROUTES,
  FERMYON_OIDC_REDIRECT_URI,
  NETBIRD_EXPOSE,
  OP_ENVIRONMENT_ID_DEFAULT,
  OP_ENVIRONMENT_NAME,
  REQUIRED_TASKFILE_TASKS,
  SMOKE_SPA_PATHS,
  assertAralezIngress,
  assertAralezValuesLocal,
  assertFrontendConfig,
  assertHealthPayload,
  assertHelmValuesLocal,
  assertNetbirdAccessPolicy,
  assertNetbirdNamePrefix,
  assertNetbirdPeerReady,
  assertSmokeHttpStatus,
  assertSpinDeployWorkflow,
  assertSpinToml,
  assertTaskfile,
  buildExposeArgv,
  buildMeshApiUrl,
  buildReverseProxyApiUrl,
  buildSmokeUrls,
  classifyHttpStatus,
  parseArgs,
  parseNetbirdPeerIdentity,
  parseNetbirdStatus,
  parseNetbirdStatusJson,
  summarizeSmokeResults,
} from './deploy-config.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

function readRoot(relPath) {
  return readFileSync(join(root, relPath), 'utf8');
}

describe('deploy-config constants', () => {
  it('pins 1Password Environment and GitHub secret names', () => {
    expect(OP_ENVIRONMENT_ID_DEFAULT).toBe('lhcdahtskuamop2hzp6vo7tfje');
    expect(OP_ENVIRONMENT_NAME).toBe('FERMYON_CLOUD');
    expect(GITHUB_SECRET_NAMES).toEqual(['FERMYON_CLOUD_TOKEN']);
    expect(DEFAULT_SPIN_VARIABLE_NAMES).toContain('API_BASE_URL');
    expect(DEFAULT_SPIN_VARIABLE_NAMES).toContain('FERMYON_CLOUD_TOKEN');
  });

  it('aligns DT ports with e2e/compose local defaults', () => {
    expect(DT_PORTS.api).toBe(18080);
    expect(DT_PORTS.management).toBe(19000);
  });
});

describe('parseNetbirdStatus / buildMeshApiUrl', () => {
  const sample = `
OS: darwin/arm64
Management: Connected
Signal: Connected
FQDN: glam-mac.example.netbird.cloud
NetBird IP: 100.64.12.34/16
`.trim();

  it('parses FQDN, IP (CIDR stripped), and management from status text', () => {
    expect(parseNetbirdStatus(sample)).toEqual({
      fqdn: 'glam-mac.example.netbird.cloud',
      ip: '100.64.12.34',
      managementConnected: true,
    });
  });

  it('returns nulls when fields are missing', () => {
    expect(parseNetbirdStatus('')).toEqual({
      fqdn: null,
      ip: null,
      managementConnected: null,
    });
  });

  it('parses netbird status --json variants', () => {
    expect(
      parseNetbirdStatusJson({
        fqdn: 'peer.netbird.cloud',
        netBirdIp: '100.64.1.2/16',
        management: 'Connected to https://api.netbird.io:443',
      }),
    ).toEqual({
      fqdn: 'peer.netbird.cloud',
      ip: '100.64.1.2',
      managementConnected: true,
    });
  });

  it('auto-detects JSON vs text identity', () => {
    expect(
      parseNetbirdPeerIdentity('{"fqdn":"a.netbird.cloud","ip":"100.64.0.1"}'),
    ).toMatchObject({ fqdn: 'a.netbird.cloud', ip: '100.64.0.1' });
    expect(parseNetbirdPeerIdentity(sample).fqdn).toBe(
      'glam-mac.example.netbird.cloud',
    );
  });

  it('asserts peer readiness', () => {
    expect(
      assertNetbirdPeerReady({
        fqdn: 'a.netbird.cloud',
        ip: '100.64.0.1',
        managementConnected: true,
      }),
    ).toEqual({ ok: true });
    expect(
      assertNetbirdPeerReady({
        fqdn: null,
        ip: null,
        managementConnected: true,
      }).ok,
    ).toBe(false);
    expect(
      assertNetbirdPeerReady({
        fqdn: 'a.netbird.cloud',
        ip: '100.64.0.1',
        managementConnected: false,
      }).ok,
    ).toBe(false);
  });

  it('builds mesh API URL with default and custom ports', () => {
    expect(buildMeshApiUrl('peer.example.netbird.cloud')).toBe(
      'http://peer.example.netbird.cloud:18080',
    );
    expect(buildMeshApiUrl('peer.example.netbird.cloud/', 18080)).toBe(
      'http://peer.example.netbird.cloud:18080',
    );
  });

  it('builds HTTPS reverse-proxy API URL for Fermyon', () => {
    expect(FERMYON_OIDC_REDIRECT_URI).toMatch(/oidc-callback\.html$/);
    expect(buildReverseProxyApiUrl('dtrack-api.abc.eu.proxy.netbird.io')).toBe(
      'https://dtrack-api.abc.eu.proxy.netbird.io',
    );
    expect(
      buildReverseProxyApiUrl('https://dtrack-api.abc.eu.proxy.netbird.io/'),
    ).toBe('https://dtrack-api.abc.eu.proxy.netbird.io');
    expect(() => buildReverseProxyApiUrl('')).toThrow(/domain/i);
  });

  it('rejects empty fqdn', () => {
    expect(() => buildMeshApiUrl('')).toThrow(/fqdn/i);
  });
});

describe('NetBird expose + ACL contracts (Context7 /docs)', () => {
  it('pins expose defaults and validates name prefix rules', () => {
    expect(NETBIRD_EXPOSE).toEqual({
      port: 18080,
      protocol: 'http',
      namePrefix: 'dtrack-api',
    });
    expect(assertNetbirdNamePrefix('dtrack-api')).toEqual({ ok: true });
    expect(assertNetbirdNamePrefix('-bad').ok).toBe(false);
    expect(assertNetbirdNamePrefix('Bad_Prefix').ok).toBe(false);
    expect(buildExposeArgv()).toEqual([
      'expose',
      '18080',
      '--protocol=http',
      '--with-name-prefix=dtrack-api',
    ]);
  });

  it('validates deploy/dt/netbird-access-policy.json', () => {
    const policy = JSON.parse(readRoot('deploy/dt/netbird-access-policy.json'));
    expect(assertNetbirdAccessPolicy(policy)).toEqual({ ok: true });
  });
});

describe('assertHealthPayload', () => {
  it('accepts Quarkus-style UP payload', () => {
    expect(
      assertHealthPayload({
        status: 'UP',
        checks: [{ name: 'Database', status: 'UP' }],
      }),
    ).toEqual({ ok: true });
  });

  it('rejects missing status or checks', () => {
    expect(assertHealthPayload(null).ok).toBe(false);
    expect(assertHealthPayload({ status: 'DOWN', checks: [] }).ok).toBe(false);
    expect(assertHealthPayload({ status: 'UP' }).ok).toBe(false);
  });
});

describe('assertFrontendConfig', () => {
  it('accepts public/static/config.json', () => {
    const config = JSON.parse(readRoot('public/static/config.json'));
    expect(assertFrontendConfig(config)).toEqual({ ok: true });
    for (const key of FRONTEND_CONFIG_KEYS) {
      expect(config).toHaveProperty(key);
    }
  });

  it('rejects non-string API_WITH_CREDENTIALS', () => {
    const config = JSON.parse(readRoot('public/static/config.json'));
    config.API_WITH_CREDENTIALS = false;
    expect(assertFrontendConfig(config).reason).toMatch(/string/);
  });
});

describe('repo deploy contracts (deterministic fixtures)', () => {
  it('validates spin.toml', () => {
    expect(assertSpinToml(readRoot('spin.toml'))).toEqual({ ok: true });
  });

  it('rejects sqlite_databases and ALPINE_CORS in spin.toml fixtures', () => {
    expect(assertSpinToml('sqlite_databases = ["default"]').ok).toBe(false);
    expect(assertSpinToml('ALPINE_CORS_ENABLED=true').ok).toBe(false);
  });

  it('validates deploy/dt/values-local.yaml', () => {
    expect(
      assertHelmValuesLocal(readRoot('deploy/dt/values-local.yaml')),
    ).toEqual({ ok: true });
  });

  it('validates Aralez values + DT Ingress contracts', () => {
    expect(
      assertAralezValuesLocal(readRoot('deploy/aralez/values-local.yaml')),
    ).toEqual({ ok: true });
    expect(
      assertAralezIngress(readRoot('deploy/dt/ingress-aralez.yaml')),
    ).toEqual({ ok: true });
  });

  it('rejects ALPINE_CORS in Helm values', () => {
    const bad = 'frontend:\n  enabled: false\nALPINE_CORS_ENABLED: true\n';
    expect(assertHelmValuesLocal(bad).ok).toBe(false);
  });

  it('validates Taskfile.yml tasks', () => {
    const yaml = readRoot('Taskfile.yml');
    expect(assertTaskfile(yaml)).toEqual({ ok: true });
    for (const task of REQUIRED_TASKFILE_TASKS) {
      expect(yaml).toContain(`${task}:`);
    }
  });

  it('validates ci-spin-deploy workflow markers', () => {
    expect(
      assertSpinDeployWorkflow(
        readRoot('.github/workflows/ci-spin-deploy.yaml'),
      ),
    ).toEqual({ ok: true });
  });
});

describe('parseArgs', () => {
  it('parses command and flags', () => {
    expect(
      parseArgs([
        'upsert',
        '--name',
        'API_BASE_URL',
        '--value=https://x',
        '--concealed',
      ]),
    ).toEqual({
      command: 'upsert',
      flags: {
        name: 'API_BASE_URL',
        value: 'https://x',
        concealed: 'true',
      },
    });
  });

  it('parses flag-only CLIs without a positional command', () => {
    expect(
      parseArgs(['--base-url', 'https://app.example', '--require-api']),
    ).toEqual({
      command: undefined,
      flags: {
        'base-url': 'https://app.example',
        'require-api': 'true',
      },
    });
    expect(parseArgs(['--offline']).flags.offline).toBe('true');
  });
});

describe('smoke HTTP classification + summary', () => {
  it('treats 2xx/3xx as ok and 400/500 as failures', () => {
    expect(classifyHttpStatus(200)).toBe('ok');
    expect(classifyHttpStatus(301)).toBe('ok');
    expect(classifyHttpStatus(400)).toBe('client_error');
    expect(classifyHttpStatus(404)).toBe('client_error');
    expect(classifyHttpStatus(500)).toBe('server_error');
    expect(assertSmokeHttpStatus(200)).toEqual({ ok: true });
    expect(assertSmokeHttpStatus(400).ok).toBe(false);
    expect(assertSmokeHttpStatus(500).ok).toBe(false);
  });

  it('builds smoke URLs from SPA base and integration routes', () => {
    const urls = buildSmokeUrls('https://app.example/');
    expect(urls[0]).toBe('https://app.example/');
    expect(urls).toContain('https://app.example/static/config.json');
    expect(urls).toContain('https://app.example/login');
    expect(SMOKE_SPA_PATHS.length).toBeGreaterThanOrEqual(8);
    expect(INTEGRATION_SPA_ROUTES.map((r) => r.path)).toContain('/dashboard');
  });

  it('summarizes required probe failures including transport errors', () => {
    const summary = summarizeSmokeResults([
      { name: 'spa:/', url: 'https://x/', status: 200, required: true },
      {
        name: 'spa:/dashboard',
        url: 'https://x/dashboard',
        status: 500,
        required: true,
      },
      {
        name: 'api:version',
        url: 'http://api/api/version',
        error: 'timeout',
        required: true,
      },
      {
        name: 'api:optional',
        url: 'http://api/api/version',
        error: 'timeout',
        required: false,
      },
    ]);
    expect(summary.ok).toBe(false);
    expect(summary.failures).toHaveLength(2);
  });
});
