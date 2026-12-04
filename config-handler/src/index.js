import { AutoRouter } from 'itty-router';
import { get } from '@spinframework/spin-variables';
import { openDefault } from '@spinframework/spin-kv';

const router = AutoRouter();
const encoder = new TextEncoder();

const DEFAULT_FEATURE_FLAGS = {
  GLOBAL_POLICY_VIOLATION_AUDIT: true,
  GLOBAL_VULNERABILITY_AUDIT: true,
};

function readFeatureFlags() {
  const raw = get('feature_flags');
  if (!raw) {
    return DEFAULT_FEATURE_FLAGS;
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Fall through to defaults when the variable is not valid JSON.
  }
  return DEFAULT_FEATURE_FLAGS;
}

function touchDeployMeta() {
  try {
    const store = openDefault();
    store.set(
      'last_config_serve',
      encoder.encode(new Date().toISOString()).buffer,
    );
  } catch (error) {
    console.log(`deploy_meta update skipped: ${error}`);
  }
}

function buildConfig() {
  // SPA expects stringly API_WITH_CREDENTIALS (see src/main.js .toLowerCase()).
  const withCredentials = get('api_with_credentials') || 'false';

  return {
    API_BASE_URL: get('api_base_url') || '',
    API_WITH_CREDENTIALS: String(withCredentials),
    FEATURE_FLAGS: readFeatureFlags(),
    OIDC_ISSUER: get('oidc_issuer') || '',
    OIDC_CLIENT_ID: get('oidc_client_id') || '',
    OIDC_SCOPE: get('oidc_scope') || 'openid profile email',
    OIDC_FLOW: get('oidc_flow') || 'code',
    OIDC_LOGIN_BUTTON_TEXT: get('oidc_login_button_text') || '',
  };
}

function jsonConfigResponse() {
  touchDeployMeta();
  return new Response(JSON.stringify(buildConfig(), null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  });
}

router.get('/static/config.json', () => jsonConfigResponse());
router.get('*', () => jsonConfigResponse());

addEventListener('fetch', (event) => {
  event.respondWith(router.fetch(event.request));
});
