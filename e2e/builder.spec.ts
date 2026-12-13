import { expect, test, type Page } from '@playwright/test';

async function setFtp(page: Page) {
  await page.goto('/?sim=1&rideScale=20#/workouts');
  await page.getByTestId('ftp').fill('200');
  await page.getByTestId('ftp').blur();
}

test('build a workout with blocks, drag handles and exact values, save it and ride it', async ({ page }) => {
  await setFtp(page);
  await page.getByTestId('create-workout').click();
  const blocks = page.getByTestId('builder-block');
  await expect(blocks).toHaveCount(3);
  await page.getByTestId('builder-name').fill('Lunch intervals');
  await page.getByTestId('builder-name').blur();

  // the starter middle block: set it exactly
  await blocks.nth(1).click();
  await page.getByTestId('in-duration').fill('15');
  await page.getByTestId('in-duration').press('Enter');
  await page.getByTestId('in-power').fill('80');
  await page.getByTestId('in-power').blur();
  await expect(page.getByTestId('inspector')).toContainText('15:00 at 80%');
  await expect(page.getByTestId('inspector')).toContainText('160 W');

  // add an interval set after it
  await page.getByRole('button', { name: '+ Intervals' }).click();
  await expect(blocks).toHaveCount(4);
  await page.getByTestId('in-repeat').fill('4');
  await page.getByTestId('in-repeat').blur();
  await expect(page.getByTestId('inspector')).toContainText('4 × 3:00 at 105% / 2:00 at 50%');

  // drag the selected block's right edge to the right: more repeats
  const handle = page.getByTestId('handle-duration');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = await page.getByTestId('inspector').textContent();
  expect(Number(/(\d+) ×/.exec(after!)![1])).toBeGreaterThan(4);

  // drag the power handle up: harder on-power
  const ph = (await page.getByTestId('handle-power').boundingBox())!;
  await page.mouse.move(ph.x + ph.width / 2, ph.y + ph.height / 2);
  await page.mouse.down();
  await page.mouse.move(ph.x + ph.width / 2, ph.y - 20, { steps: 4 });
  await page.mouse.up();
  const pct = Number(/at (\d+)% \//.exec((await page.getByTestId('inspector').textContent())!)![1]);
  expect(pct).toBeGreaterThan(105);

  // undo takes the drag back
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('inspector')).toContainText('at 105% /');

  // keyboard: Delete removes the selected block
  await blocks.nth(2).focus();
  await page.keyboard.press('Delete');
  await expect(blocks).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(blocks).toHaveCount(4);

  await expect(page.getByTestId('zone-summary')).toContainText('Z4 threshold');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('builder-message')).toHaveText('Saved to your workouts.');
  await expect(page).toHaveURL(/#\/build\/edit\/user/);

  // it is in the library under "Yours", and can be ridden
  await page.getByRole('link', { name: 'Back to workouts' }).click();
  await page.getByRole('button', { name: 'Yours', exact: true }).click();
  const card = page.getByTestId('workout-card').filter({ hasText: 'Lunch intervals' });
  await expect(card).toBeVisible();
  await card.getByRole('link', { name: 'Ride' }).click();
  await expect(page.getByText(/10:00 90→140 W/).first()).toBeVisible();

  // and edited again, keeping its interval set as one block
  await page.goto('/?sim=1#/workouts');
  await page.getByRole('button', { name: 'Yours', exact: true }).click();
  await page.getByTestId('workout-card').filter({ hasText: 'Lunch intervals' }).getByRole('link', { name: 'Edit' }).click();
  await expect(blocks).toHaveCount(4);
  await expect(page.getByRole('heading', { name: 'Edit workout' })).toBeVisible();
});

test('copy a built-in, export it as .zwo and import the file back', async ({ page }) => {
  await setFtp(page);
  await page.getByTestId('workout-card').filter({ hasText: 'VO2max 5×5' }).getByRole('link', { name: 'Copy & edit' }).click();
  await expect(page.getByTestId('builder-name')).toHaveValue('VO2max 5×5 (copy)');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export .zwo' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('vo2max-5-5-copy.zwo');
  const path = test.info().outputPath('copy.zwo');
  await file.saveAs(path);

  await page.goto('/?sim=1#/workouts');
  await page.getByTestId('import').setInputFiles(path);
  await expect(page.getByText('Imported "VO2max 5×5 (copy)" from copy.zwo.')).toBeVisible();
  const cards = page.getByTestId('workout-card');
  const original = await cards.filter({ hasText: /^VO2max 5×5\d/ }).first().locator('.muted').first().textContent();
  const imported = await cards.filter({ hasText: 'VO2max 5×5 (copy)' }).locator('.muted').first().textContent();
  expect(imported!.split(' · ')[0]).toBe(original!.split(' · ')[0]);
});
