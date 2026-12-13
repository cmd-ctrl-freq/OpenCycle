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

test.describe('on a phone', () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test('a block added to a long workout can still have its power dragged', async ({ page }) => {
    await setFtp(page);
    await page.goto('/?sim=1#/build/copy/builtin%3Aendurance-120');
    await page.getByTestId('builder-block').nth(1).click();
    await page.getByRole('button', { name: '+ Steady' }).click();
    const inspector = page.getByTestId('inspector').locator('h3');
    await expect(inspector).toContainText('10:00 at 65%');

    // grab the middle of the block's top edge, where a finger would go
    const block = (await page.locator('.bblock.sel').boundingBox())!;
    const bar = (await page.getByTestId('handle-power').boundingBox())!;
    expect(block.width).toBeGreaterThanOrEqual(44);
    const x = block.x + block.width / 2;
    const y = bar.y + bar.height / 2;
    expect(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.getAttribute('data-testid'), [x, y])).toBe('handle-power');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 30, { steps: 4 });
    await page.mouse.up();
    await expect(inspector).not.toContainText('at 65%');

    // and its length handle still works
    const dur = (await page.getByTestId('handle-duration').boundingBox())!;
    await page.mouse.move(dur.x + dur.width / 2, dur.y + dur.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(dur.x + dur.width / 2 + 40, dur.y + dur.height * 0.6, { steps: 4 });
    await page.mouse.up();
    await expect(inspector).not.toContainText('10:00 at');
  });
});

test('a value typed but not committed stays with its block, and leaving with unsaved work asks first', async ({ page }) => {
  await setFtp(page);
  await page.getByTestId('create-workout').click();
  const blocks = page.getByTestId('builder-block');
  await blocks.nth(1).click();
  await page.getByTestId('in-duration').fill('5'); // no Enter
  await blocks.nth(0).click({ position: { x: 10, y: 60 } });
  await expect(blocks.nth(1)).toHaveAttribute('aria-label', /^Steady, 5:00/);
  await expect(blocks.nth(0)).toHaveAttribute('aria-label', /^Ramp, 10:00/);
  await page.getByTestId('in-from').fill('50'); // typed, then select another block
  await blocks.nth(2).click({ position: { x: 10, y: 60 } });
  await expect(blocks.nth(0)).toHaveAttribute('aria-label', /^Ramp, 10:00 50% →/);

  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); void d.dismiss(); });
  await page.getByRole('link', { name: 'Back to workouts' }).click();
  await expect.poll(() => asked).toMatch(/unsaved changes/);
  await expect(page).toHaveURL(/#\/build\/new$/);
  await expect(blocks).toHaveCount(3); // still here, work intact
  let accepted = false;
  page.once('dialog', (d) => { accepted = true; void d.accept(); });
  await page.getByRole('link', { name: 'Workouts', exact: true }).click();
  await expect.poll(() => accepted).toBe(true);
  await expect(page.getByTestId('create-workout')).toBeVisible();
});

test('clearing a number box or typing a clamped length keeps the real value', async ({ page }) => {
  await setFtp(page);
  await page.getByTestId('create-workout').click();
  await page.getByTestId('builder-block').nth(1).click();
  await page.getByTestId('in-power').fill('80');
  await page.getByTestId('in-power').blur();
  await page.getByTestId('in-power').fill('');
  await page.getByTestId('in-power').blur();
  await expect(page.getByTestId('in-power')).toHaveValue('80');
  await expect(page.getByTestId('inspector')).toContainText('160 W');

  await page.getByTestId('in-duration').fill('1:75');
  await page.getByTestId('in-duration').press('Enter');
  await expect(page.getByTestId('in-duration')).toHaveAttribute('aria-invalid', 'true');

  await page.getByTestId('in-duration').fill('240:00');
  await page.getByTestId('in-duration').press('Enter');
  await expect(page.getByTestId('in-duration')).toHaveValue('4:00:00'); // the longest block
  await page.getByTestId('in-duration').fill('300');
  await page.getByTestId('in-duration').press('Enter');
  await expect(page.getByTestId('in-duration')).toHaveValue('4:00:00');

  await page.getByRole('button', { name: '+ Intervals' }).click();
  await page.getByTestId('in-repeat').fill('4');
  await page.getByTestId('in-repeat').blur();
  await page.getByTestId('in-repeat').fill('');
  await page.getByTestId('in-repeat').blur();
  await expect(page.getByTestId('in-repeat')).toHaveValue('4');
});

test('pressing a handle without moving it adds no undo step', async ({ page }) => {
  await setFtp(page);
  await page.getByTestId('create-workout').click();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await page.getByTestId('builder-block').nth(1).click(); // handles show on the selected block
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  const box = (await page.getByTestId('handle-power').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 30, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
});
