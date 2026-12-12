import { expect, test } from '@playwright/test';

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).pathname;

test('set FTP, import a .zwo, and ride a workout to the end on the simulator', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?sim=1&rideScale=100#/workouts');
  await page.getByTestId('ftp').fill('200');
  await page.getByTestId('ftp').blur();
  await page.getByTestId('import').setInputFiles(fixture('mini.zwo'));
  await expect(page.getByText('Imported "Mini" from mini.zwo.')).toBeVisible();
  await page.getByTestId('import').setInputFiles(fixture('bad.zwo'));
  await expect(page.getByText(/bad\.zwo: Not a \.zwo workout/)).toBeVisible();

  const card = page.getByTestId('workout-card').filter({ hasText: 'Easy spin 20' });
  await card.getByRole('link', { name: 'Ride' }).click();
  await expect(page.getByText('Warm-up: 5:00 80→120 W')).toBeVisible();
  await page.getByRole('button', { name: 'Connect trainer & start' }).click();
  await expect(page.getByTestId('ride-target')).not.toHaveText('free', { timeout: 15_000 });
  await page.getByRole('button', { name: 'Harder' }).click();
  await expect(page.getByTestId('ride-clock')).toContainText('105%');
  await expect(page.getByRole('heading', { name: 'Workout complete' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Average power/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download ride' }).click();
  expect((await download).suggestedFilename()).toMatch(/^opencycle-ride-.*\.json$/);
});

test('ending a ride needs a second tap and releases the brake', async ({ page }) => {
  await page.goto('/?sim=1#/workouts');
  await page.getByTestId('ftp').fill('180');
  await page.getByTestId('ftp').blur();
  await page.goto('/?sim=1#/ride/builtin%3Aendurance-45');
  await page.getByRole('button', { name: 'Connect trainer & start' }).click();
  await expect(page.getByTestId('ride-target')).toHaveText(/^\d+$/, { timeout: 15_000 });
  await page.getByRole('button', { name: 'End ride' }).click();
  await expect(page.getByRole('button', { name: 'Tap again to end' })).toBeVisible();
  await page.getByRole('button', { name: 'Tap again to end' }).click();
  await expect(page.getByTestId('ride-result')).toHaveText('Ride ended. Brake released.');
});
