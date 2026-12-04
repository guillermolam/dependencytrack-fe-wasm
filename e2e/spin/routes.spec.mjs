import { expect, test } from '@playwright/test';
import {
  INTEGRATION_SPA_ROUTES,
  assertSmokeHttpStatus,
  classifyHttpStatus,
} from '../../scripts/lib/deploy-config.mjs';

/**
 * Route integration: each static SPA route must serve without 4xx/5xx on the
 * document navigation, and the shell must render. Same-origin XHR/fetch that
 * returns 4xx/5xx during the visit fails the test (deploy monitoring).
 */
for (const route of INTEGRATION_SPA_ROUTES) {
  test(`route ${route.path} (${route.name}) integrates without 4xx/5xx`, async ({
    page,
  }) => {
    const badResponses = [];
    const assetTypes = new Set([
      'document',
      'stylesheet',
      'script',
      'image',
      'font',
      'media',
    ]);
    page.on('response', (response) => {
      const type = response.request().resourceType();
      // Route integration covers navigation + static assets.
      // API xhr/fetch 401s when logged out are expected; smoke-deploy covers API.
      if (!assetTypes.has(type)) {
        return;
      }
      const status = response.status();
      const kind = classifyHttpStatus(status);
      if (kind === 'client_error' || kind === 'server_error') {
        badResponses.push({
          url: response.url(),
          status,
          type,
        });
      }
    });

    const response = await page.goto(route.path, {
      waitUntil: 'domcontentloaded',
    });
    expect(response, `navigation response for ${route.path}`).toBeTruthy();
    const navCheck = assertSmokeHttpStatus(response.status());
    expect(navCheck.ok, navCheck.reason || `HTTP ${response.status()}`).toBe(
      true,
    );

    await expect(page.locator('body')).toBeVisible();
    // Allow SPA bootstrap / redirects to settle briefly.
    await page.waitForTimeout(500);

    expect(
      badResponses,
      `4xx/5xx during ${route.path}: ${JSON.stringify(badResponses)}`,
    ).toEqual([]);
  });
}

test('unknown path still serves SPA shell (fallback, not 5xx)', async ({
  page,
  request,
}) => {
  const path = '/__spin_route_probe_missing__';
  const http = await request.get(path);
  const check = assertSmokeHttpStatus(http.status());
  expect(check.ok, check.reason).toBe(true);

  const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
  expect(response).toBeTruthy();
  expect(assertSmokeHttpStatus(response.status()).ok).toBe(true);
  await expect(page.locator('body')).toBeVisible();
});
