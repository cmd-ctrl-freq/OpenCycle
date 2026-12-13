import { expect, test } from '@playwright/test';

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).pathname;

test('a mistyped FTP keeps the saved one, and deleting a workout needs a second tap', async ({ page }) => {
  await page.goto('/?sim=1#/workouts');
  const ftp = page.getByTestId('ftp');
  await ftp.fill('200');
  await ftp.blur();
  await ftp.fill('2000');
  await ftp.blur();
  await expect(page.getByTestId('ftp-error')).toHaveText('FTP must be between 50 and 600 W. Kept 200 W.');
  await expect(page.getByTestId('ftp')).toHaveValue('200');
  await page.reload();
  await expect(page.getByTestId('ftp')).toHaveValue('200');

  await page.getByTestId('import').setInputFiles(fixture('mini.zwo'));
  const card = page.getByTestId('workout-card').filter({ hasText: 'Mini' });
  await card.getByRole('button', { name: 'Delete' }).click();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Tap again to delete' }).click();
  await expect(card).toHaveCount(0);
});

test('a broken link does not blank the app', async ({ page }) => {
  await page.goto('/?sim=1#/ride/%');
  await expect(page.locator('header h1')).toHaveText('OpenCycle');
});
