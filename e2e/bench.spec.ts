import { expect, test } from '@playwright/test';

test('bench test drives ERG on the simulated H3, and STOP releases it', async ({ page }) => {
  await page.goto('/?sim=1&benchScale=0.1#/bench');
  await expect(page.getByText('Targets: 85 W and 120 W')).toBeVisible();
  await page.getByRole('button', { name: 'Connect & start' }).click();
  await expect(page.getByTestId('bench-step')).toHaveText('Free spin');
  await expect(page.getByTestId('bench-step')).toHaveText('FTMS ERG 85 W', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Too hard (−20%)' }).click();
  await expect(page.getByText('Intensity 80%')).toBeVisible();
  await page.getByRole('button', { name: 'STOP' }).click();
  await expect(page.getByTestId('bench-status')).toContainText('Stopped. Brake released.');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download capture' }).click();
  expect((await download).suggestedFilename()).toMatch(/^opencycle-bench-.*\.json$/);
});

test('a full shortened run reports ERG working on both paths', async ({ page }) => {
  test.setTimeout(200_000); // ~2 min of quarter-speed riding
  await page.goto('/?sim=1&benchScale=0.25#/bench');
  await page.getByRole('button', { name: 'Connect & start' }).click();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible({ timeout: 90_000 });
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByTestId('bench-status')).toContainText('Finished', { timeout: 90_000 });
  await expect(page.locator('.verdict')).toHaveCount(2);
  await expect(page.locator('.verdict').first()).toContainText('FTMS: ERG works');
});
