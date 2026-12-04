import { expect, test } from '@playwright/test';

test('serves dynamic /static/config.json for the SPA', async ({ request }) => {
  const response = await request.get('/static/config.json');
  expect(response.ok()).toBeTruthy();
  const config = await response.json();
  expect(config).toMatchObject({
    API_BASE_URL: expect.any(String),
    API_WITH_CREDENTIALS: expect.any(String),
    OIDC_SCOPE: expect.any(String),
    OIDC_FLOW: expect.any(String),
  });
  expect(typeof config.API_WITH_CREDENTIALS.toLowerCase).toBe('function');
  expect(config.FEATURE_FLAGS).toEqual(
    expect.objectContaining({
      GLOBAL_POLICY_VIOLATION_AUDIT: true,
      GLOBAL_VULNERABILITY_AUDIT: true,
    }),
  );
});

test('serves the SPA shell', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.ok()).toBeTruthy();
  await expect(page.locator('body')).toBeVisible();
});
