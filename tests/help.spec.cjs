const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
test.use({ contextOptions: { reducedMotion: 'reduce' } });

for (const [view, name, purpose] of [
  ['stand', 'Playground', 'Build and audition sound assignments for common game UI events.'],
  ['game', 'Game', 'Test your shared sound assignments in a game-style menu and settings flow.'],
  ['export', 'Export', 'Download event assignments and copies of assigned audio for your game.']
]) {
  test(`${name} has contextual modal help with native dismissal and focus return`, async ({ page }) => {
    await page.goto(appUrl);
    await page.locator(`[data-view="${view}"]`).click();
    const help = page.getByRole('button', { name: `Help for ${name}`, exact: true });
    await expect(help).toBeVisible();
    const offset = await help.evaluate(el => {
      const icon = el.querySelector('svg'), box = icon.getBBox(), button = el.getBoundingClientRect();
      const center = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(icon.getScreenCTM());
      return { x: center.x - button.x - button.width / 2, y: center.y - button.y - button.height / 2 };
    });
    expect(Math.abs(offset.x)).toBeLessThan(.1);
    expect(Math.abs(offset.y)).toBeLessThan(.1);
    expect(await help.evaluate(el => el.previousElementSibling.matches('.view-switch'))).toBe(true);
    await help.press('Enter');
    const dialog = page.getByRole('dialog', { name: `${name} help`, exact: true });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(el => el.matches(':modal'))).toBe(true);
    await expect(dialog.getByText(purpose, { exact: true })).toBeVisible();
    await expect(dialog.locator('[data-help-view]:visible')).toHaveCount(1);
    await expect(dialog).toHaveCSS('border-radius', '10px');
    const close = dialog.getByRole('button', { name: 'Close help', exact: true });
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement.closest('.app-header, main'))).toBe(false);
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
    await help.press('Enter');
    await close.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
    await help.press('Enter');
    await dialog.getByText(purpose, { exact: true }).click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
    await expect(page.locator(`[data-view="${view}"]`)).toHaveAttribute('aria-current', 'page');
  });
}

test('help keeps its close button visible in a short window and blocks underlying controls', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 300 });
  await page.goto(appUrl);
  await page.getByRole('button', { name: 'Help for Playground', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Playground help', exact: true });
  const close = dialog.getByRole('button', { name: 'Close help', exact: true });
  await dialog.evaluate(async el => { await Promise.allSettled(el.getAnimations().map(animation => animation.finished)); });
  const header = await dialog.locator('.mode-help__header').boundingBox();
  const box = await dialog.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(32);
  expect(box.y + box.height).toBeLessThanOrEqual(268);
  const content = dialog.locator('.mode-help__body');
  expect(await content.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await content.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await dialog.locator('.mode-help__header').boundingBox()).toEqual(header);
  await page.locator('#add-files').focus();
  await expect(close).toBeFocused();
  await close.click();
  await expect(dialog).toBeHidden();
});

test('opening help cancels a pending wire and Escape from game help never pauses or emits sound', async ({ page }) => {
  await page.addInitScript(observeEvents);
  await page.goto(appUrl);
  await expect(page.locator('#try-sample')).toBeEnabled();
  await page.locator('#try-sample').click();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.locator('.port--output').first().press('Enter');
  await expect(page.locator('body')).toHaveClass(/is-connecting/);
  await page.getByRole('button', { name: 'Help for Playground', exact: true }).press('Enter');
  await expect(page.locator('body')).not.toHaveClass(/is-connecting/);
  await expect(page.locator('#wires .wire-preview')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.locator('[data-view="game"]').click();
  await page.getByRole('button', { name: 'Press to play', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'New game', exact: true }).press('Enter');
  await expect(page.getByRole('region', { name: 'Loot cards' })).toBeVisible();
  await page.evaluate(() => { window.__sfxEvents.length = 0; });
  await page.getByRole('button', { name: 'Help for Game', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#mode-help')).not.toBeVisible();
  await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'playing');
  await expect(page.getByRole('complementary', { name: 'Pause', exact: true })).not.toBeVisible();
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
});

for (const fallback of [false, true]) {
  test(`outside click closes help but dragging from the window does not (${fallback ? 'fallback' : 'native'})`, async ({ page }) => {
    if (fallback) await page.addInitScript(() => { delete HTMLDialogElement.prototype.closedBy; });
    await page.goto(appUrl);
    const help = page.getByRole('button', { name: 'Help for Playground', exact: true });
    await help.click();
    const dialog = page.locator('#mode-help');
    if (fallback) await expect(dialog).not.toHaveAttribute('closedby');
    const box = await dialog.boundingBox();
    const text = await dialog.locator('[data-help-view="stand"] p').first().boundingBox();
    await page.mouse.move(text.x + 20, text.y + 6);
    await page.mouse.down();
    await page.mouse.move(box.x - 12, text.y + 6, { steps: 5 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await page.mouse.click(box.x - 12, text.y + 6);
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
  });

  test(`outside click closes the Playground dialog and emits its close event (${fallback ? 'fallback' : 'native'})`, async ({ page }) => {
    if (fallback) await page.addInitScript(() => { delete HTMLDialogElement.prototype.closedBy; });
    await page.addInitScript(observeEvents);
    await page.goto(appUrl);
    const open = page.getByRole('button', { name: 'Open dialog', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Dialog', exact: true });
    await open.click();
    await dialog.getByRole('heading', { name: 'Dialog', exact: true }).click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(10, 100);
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.__sfxEvents.filter(id => id.startsWith('ui_modal_') || id === 'ui_close_click')))
      .toEqual(['ui_modal_open', 'ui_modal_close']);
  });
}

test('dialogs scale between 0.9 and 1 in 150 ms and honor reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(appUrl);
  for (const [selector, label] of [['#mode-help', 'Help for Playground'], ['.game-dialog', 'Open dialog']]) {
    const dialog = page.locator(selector);
    const open = page.getByRole('button', { name: label, exact: true });
    await dialog.evaluate(el => {
      window.__dialogTransitions = [];
      el.addEventListener('transitionrun', event => {
        if (event.target !== el || event.pseudoElement || event.propertyName !== 'scale') return;
        const transition = el.getAnimations().find(animation => animation.transitionProperty === 'scale');
        const { duration } = transition.effect.getTiming();
        const scales = transition.effect.getKeyframes().map(frame => Number(frame.scale));
        window.__dialogTransitions.push({ duration, scales });
      });
    });
    await open.click();
    await expect.poll(() => page.evaluate(() => window.__dialogTransitions)).toEqual([{ duration: 150, scales: [0.9, 1] }]);
    await expect(dialog).toHaveCSS('scale', '1');
    const closingLayout = await dialog.evaluate(el => {
      const layout = () => ({ width: el.offsetWidth, height: el.offsetHeight, titleTop: el.querySelector('h2').offsetTop });
      const before = layout();
      el.close();
      return { before, during: layout() };
    });
    expect(closingLayout.during).toEqual(closingLayout.before);
    await expect.poll(() => page.evaluate(() => window.__dialogTransitions)).toEqual([
      { duration: 150, scales: [0.9, 1] },
      { duration: 150, scales: [1, 0.9] }
    ]);
    await expect(dialog).toBeHidden();
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Help for Playground', exact: true }).click();
  const dialog = page.locator('#mode-help');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveCSS('transition-duration', '0s');
  expect(await dialog.evaluate(el => el.getAnimations().length)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
