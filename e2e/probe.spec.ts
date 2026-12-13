import { expect, test } from '@playwright/test';

test('probe page reaches GO against the simulated H3', async ({ page }) => {
  await page.goto('/?sim=1#/probe');
  await expect(page.getByText('SIMULATOR MODE')).toBeVisible();
  await page.getByRole('button', { name: 'Start probe' }).click();
  await expect(page.locator('.verdict')).toContainText('GO', { timeout: 30_000 });
  await expect(page.getByText('31.064-sim')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download capture' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^opencycle-probe-.*\.json$/);
});

test('a probe can be cancelled, and leaving mid-probe does not spoil the next one', async ({ page }) => {
  await page.goto('/?sim=1#/probe');
  await page.getByRole('button', { name: 'Start probe' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Probe cancelled.')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: 'Start probe' }).click();
  await expect(page.getByRole('button', { name: 'Probing…' })).toBeVisible();
  await page.locator('header').getByRole('link', { name: 'Home' }).click();
  await page.locator('header').getByRole('link', { name: 'Probe' }).click();
  await page.getByRole('button', { name: 'Start probe' }).click();
  await expect(page.locator('.verdict')).toContainText('GO', { timeout: 30_000 });
});
