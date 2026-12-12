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
