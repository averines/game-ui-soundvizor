const { test, expect } = require('@playwright/test');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
const field = page => page.locator('#sound-viewport');
const first = page => page.locator('.sound-card').filter({ hasText: 'Sample hover.wav' });
const scroll = page => field(page).evaluate(el => ({ x: el.scrollLeft, y: el.scrollTop }));
const layout = page => page.locator('.sound-card').evaluateAll(cards => cards.map(el => ({ id: el.dataset.soundId, x: el.style.left, y: el.style.top, selected: el.classList.contains('is-selected') })));

test.beforeEach(async ({ page }) => {
  await page.goto(appUrl);
  await page.getByRole('button', { name: 'Try a sample', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.evaluate(async () => {
    const store = SFXMedia.createStore(), state = await store.load();
    state.sounds.forEach((sound, i) => { sound.position = i === 2 ? { x: 2200, y: 1800 } : { x: 400 + i * 300, y: 350 }; });
    await store.save(state);
  });
  await page.reload();
  await expect(first(page)).toBeVisible();
  await field(page).evaluate(el => el.scrollTo(200, 200));
  await expect.poll(() => scroll(page)).toEqual({ x: 200, y: 200 });
});

async function drag(page, target, button, dx = -60, dy = -50) {
  const box = await target.boundingBox();
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button });
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 5 });
}

test('right drag pans cards and empty space without modifying the workspace; right click retains its menu', async ({ page }) => {
  const before = await layout(page);
  await drag(page, first(page).locator('.sound-card__name'), 'right');
  await expect.poll(() => scroll(page)).toEqual({ x: 260, y: 250 });
  await expect(page.locator('body')).toHaveClass(/is-panning-field/);
  await page.mouse.up({ button: 'right' });
  await expect(page.locator('.assignment-menu')).toBeHidden();
  expect(await layout(page)).toEqual(before);
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('body')).not.toHaveClass(/is-panning-field/);
  await first(page).locator('.sound-card__name').click({ button: 'right' });
  await expect(page.locator('.assignment-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  const box = await field(page).boundingBox();
  await page.mouse.move(box.x + box.width - 80, box.y + 350);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(box.x + box.width - 140, box.y + 300, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await expect.poll(() => scroll(page)).toEqual({ x: 320, y: 300 });
  expect(await layout(page)).toEqual(before);
});

test('Space + left drag overrides card movement, preview and output port without activating them', async ({ page }) => {
  const before = await layout(page);
  await page.evaluate(() => {
    window.__previewStarts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) { window.__previewStarts++; return start.apply(this, args); };
  });
  for (const selector of ['.sound-card__name', '.sound-card__play', '.port--output']) {
    await field(page).focus();
    await page.keyboard.down('Space');
    await expect(field(page)).toHaveCSS('cursor', 'grab');
    const beforeScroll = await scroll(page);
    await drag(page, first(page).locator(selector), 'left', -20, -20);
    await expect.poll(() => scroll(page)).toEqual({ x: beforeScroll.x + 20, y: beforeScroll.y + 20 });
    await page.mouse.up();
    await page.keyboard.up('Space');
    await expect(field(page)).not.toHaveClass(/is-pan-ready/);
    await expect(page.locator('body')).not.toHaveClass(/is-panning-field|is-connecting/);
    expect(await layout(page)).toEqual(before);
  }
  expect(await page.evaluate(() => window.__previewStarts)).toBe(0);
  await expect(page.locator('#undo')).toBeDisabled();
  await first(page).locator('.sound-card__play').focus();
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.__previewStarts)).toBe(1);
  await page.locator('#sound-search').fill('hello');
  await page.keyboard.press('Space');
  await expect(page.locator('#sound-search')).toHaveValue('hello ');
  await expect(field(page)).not.toHaveClass(/is-pan-ready/);
});

for (const cancel of ['Escape', 'pointercancel', 'blur']) {
  test(`${cancel} cancels a pan, restores scrolling and clears the drag state`, async ({ page }) => {
    const before = await layout(page);
    await drag(page, first(page).locator('.sound-card__name'), 'right');
    await expect.poll(() => scroll(page)).toEqual({ x: 260, y: 250 });
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    else if (cancel === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    else await field(page).evaluate(el => el.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })));
    await page.mouse.up({ button: 'right' });
    await expect.poll(() => scroll(page)).toEqual({ x: 200, y: 200 });
    await expect(page.locator('body')).not.toHaveClass(/is-panning-field/);
    await expect(page.locator('.assignment-menu')).toBeHidden();
    expect(await layout(page)).toEqual(before);
  });
}
