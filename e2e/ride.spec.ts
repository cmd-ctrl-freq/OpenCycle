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
  await page.getByRole('button', { name: 'Connect heart rate (optional)' }).click();
  await expect(page.getByText(/HR SIM HRM/)).toBeVisible();
  await page.getByRole('button', { name: 'Connect trainer & start' }).click();
  await expect(page.getByTestId('ride-target')).not.toHaveText('free', { timeout: 15_000 });
  await expect(page.getByTestId('ride-hr')).toHaveText(/^\d+$/);
  await page.getByRole('button', { name: 'Harder' }).click();
  await expect(page.getByTestId('ride-clock')).toContainText('105%');
  await expect(page.getByRole('heading', { name: 'Workout complete' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Average \/ max power/)).toBeVisible();
  await expect(page.getByText(/Average \/ max heart rate/)).toBeVisible();
  await expect(page.getByTestId('ride-saved')).toHaveText('Saved to your ride history.');
  const fit = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download FIT' }).click();
  const file = await fit;
  expect(file.suggestedFilename()).toMatch(/^opencycle-\d{4}-\d{2}-\d{2}-\d{4}-easy-spin-20\.fit$/);
  await file.saveAs(test.info().outputPath('ride.fit'));

  await page.getByRole('link', { name: 'Ride history' }).click();
  const item = page.getByTestId('ride-item').first();
  await expect(item).toContainText('Easy spin 20');
  await expect(item).toContainText('completed');
  await expect(item).toContainText('bpm avg');
  const log = page.waitForEvent('download');
  await item.getByTestId('ride-capture').click();
  expect((await log).suggestedFilename()).toMatch(/^opencycle-ride-.+\.json$/);
  await item.getByRole('button', { name: 'Show chart' }).click();
  await expect(item.locator('svg.wchart')).toBeVisible();
});

test('a ride survives a page reload: it is already in the history', async ({ page }) => {
  await page.goto('/?sim=1#/workouts');
  await page.getByTestId('ftp').fill('200');
  await page.getByTestId('ftp').blur();
  await page.goto('/?sim=1&rideScale=10#/ride/builtin%3Aendurance-45');
  await page.getByRole('button', { name: 'Connect trainer & start' }).click();
  await expect(page.getByTestId('ride-target')).toHaveText(/^\d+$/, { timeout: 15_000 });
  await page.waitForTimeout(7000); // past the first autosave
  await page.reload(); // like a crash or a closed tab
  await page.goto('/?sim=1#/rides');
  const item = page.getByTestId('ride-item').first();
  await expect(item).toContainText('Endurance 45');
  await expect(item).toContainText('in progress');
  await expect(item.getByRole('button', { name: 'Download FIT' })).toBeEnabled();
  await expect(item.getByTestId('ride-capture')).toBeVisible(); // the trainer log survived too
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

test('filter the workout library and ride a short-interval session on the simulator', async ({ page }) => {
  await page.goto('/?sim=1&rideScale=20#/workouts');
  await page.getByTestId('ftp').fill('250');
  await page.getByTestId('ftp').blur();
  const cards = page.getByTestId('workout-card');
  expect(await cards.count()).toBeGreaterThanOrEqual(30);

  await page.getByRole('button', { name: 'VO2max', exact: true }).click();
  await expect(cards.filter({ hasText: 'VO2max 4×8' })).toBeVisible();
  await expect(cards.filter({ hasText: 'Easy spin 20' })).toHaveCount(0);
  const card = cards.filter({ hasText: '30/30 intervals' });
  await expect(card.getByText(/Billat et al\. 2000/)).toBeVisible();
  await expect(card.getByLabel('Difficulty 4 of 5')).toBeVisible();


  await page.getByRole('button', { name: '90+ min' }).click();
  await expect(cards).toHaveCount(0);
  await expect(page.getByTestId('no-workouts')).toBeVisible();
  await page.getByRole('button', { name: 'Endurance', exact: true }).click();
  await expect(cards.filter({ hasText: 'Endurance 90' })).toBeVisible();
  await expect(cards.filter({ hasText: 'Endurance 60' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Under 30 min' }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Easy spin 20');
  await page.getByRole('button', { name: 'Any length' }).click();
  await page.getByRole('button', { name: 'VO2max', exact: true }).click();

  await card.getByRole('link', { name: 'Ride' }).click();
  await expect(page.getByText(/Warm-up: 10:00 113→175 W/)).toBeVisible();
});

test('leaving the ride page through the app asks first; staying keeps the ride going', async ({ page }) => {
  await page.goto('/?sim=1#/workouts');
  await page.getByTestId('ftp').fill('180');
  await page.getByTestId('ftp').blur();
  await page.goto('/?sim=1#/ride/builtin%3Aendurance-45');
  await page.getByRole('button', { name: 'Connect trainer & start' }).click();
  await expect(page.getByTestId('ride-target')).toHaveText(/^\d+$/, { timeout: 15_000 });
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); void d.dismiss(); });
  await page.getByRole('link', { name: 'Rides', exact: true }).click();
  await expect.poll(() => asked).toMatch(/ride will end/);
  await expect(page).toHaveURL(/#\/ride\/builtin%3Aendurance-45$/);
  await expect(page.getByRole('button', { name: 'End ride' })).toBeVisible();
  let accepted = false;
  page.once('dialog', (d) => { accepted = true; void d.accept(); });
  await page.evaluate(() => history.back()); // the Back button asks too
  await expect.poll(() => accepted).toBe(true);
  await expect(page.getByTestId('ftp')).toBeVisible(); // back on the workouts page
});

test('the next ride starts with the trainer used last, without the picker', async ({ page }) => {
  await page.goto('/?sim=1#/workouts');
  await page.getByTestId('ftp').fill('180');
  await page.getByTestId('ftp').blur();
  await page.goto('/?sim=1#/ride/builtin%3Aendurance-45');
  await page.getByRole('button', { name: 'Connect trainer & start' }).click();
  await expect(page.getByTestId('ride-target')).toHaveText(/^\d+$/, { timeout: 15_000 });
  await page.getByRole('button', { name: 'End ride' }).click();
  await page.getByRole('button', { name: 'Tap again to end' }).click();
  await expect(page.getByTestId('ride-result')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Choose another trainer' })).toBeVisible();
  await page.getByRole('button', { name: 'Start with SIM H3' }).click();
  await expect(page.getByTestId('ride-target')).toHaveText(/^\d+$/, { timeout: 15_000 });
});

test('the Advanced page shows what this browser supports and can forget the trainer', async ({ page }) => {
  await page.goto('/?sim=1#/workouts');
  await page.getByTestId('ftp').fill('180');
  await page.getByTestId('ftp').blur();
  await page.goto('/?sim=1#/advanced');
  await expect(page.getByTestId('adv-remember')).toHaveText('supported');
  await expect(page.getByTestId('adv-known')).toContainText('None yet');
  await expect(page.getByTestId('adv-flag')).toHaveCount(2);
  await expect(page.getByText('chrome://flags/#enable-web-bluetooth-new-permissions-backend')).toBeVisible();

  await page.goto('/?sim=1#/ride/builtin%3Aendurance-45');
  await page.getByRole('button', { name: 'Connect trainer & start' }).click();
  await expect(page.getByTestId('ride-target')).toHaveText(/^\d+$/, { timeout: 15_000 });
  await page.getByRole('button', { name: 'End ride' }).click();
  await page.getByRole('button', { name: 'Tap again to end' }).click();
  await expect(page.getByTestId('ride-result')).toBeVisible();

  await page.getByRole('link', { name: 'Advanced' }).click();
  await expect(page.getByTestId('adv-known')).toHaveText('SIM H3');
  await page.getByRole('button', { name: 'Forget this trainer' }).click();
  await expect(page.getByTestId('adv-known')).toContainText('None yet');
  await page.goto('/?sim=1#/ride/builtin%3Aendurance-45');
  await expect(page.getByRole('button', { name: 'Connect trainer & start' })).toBeVisible();
});
