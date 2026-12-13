const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;

function audio(name, frequency = 440) {
  const samples = 3528;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(22050, 24); buffer.writeUInt32LE(44100, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) buffer.writeInt16LE(Math.round(Math.sin(index * Math.PI * 2 * frequency / 22050) * 8000), 44 + index * 2);
  return { name, mimeType: 'audio/wav', buffer };
}

const cards = page => page.locator('.sound-card[data-sound-id]');
const listPort = (page, id) => page.locator(`#slot-list .port--input[data-event="${id}"]`);
const gamePort = (page, id) => page.locator(`#game-host .port--input[data-event="${id}"]`);

async function open(page) {
  await page.addInitScript(() => {
    window.__panelStarts = [];
    const original = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__panelStarts.push(this.buffer?.duration);
      return original.apply(this, args);
    };
  });
  await page.addInitScript(observeEvents);
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.locator('#file-input').setInputFiles([audio('click.wav'), audio('alternate.wav', 660)]);
  await expect(cards(page)).toHaveCount(2);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

async function assign(page, id) {
  await cards(page).first().locator('.port--output').press('Enter');
  await listPort(page, id).press('Enter');
  await expect(listPort(page, id)).toHaveClass(/is-connected/);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

async function expectWire(page, input) {
  const wire = page.locator('#wires path:not(.wire-preview)');
  await expect(wire).toHaveCount(1);
  await expect.poll(async () => {
    const [from, to, d] = await Promise.all([
      cards(page).first().locator('.port--output').boundingBox(), input.boundingBox(), wire.getAttribute('d')
    ]);
    if (!from || !to || !d) return Infinity;
    const values = d.match(/-?\d+(?:\.\d+)?/g).map(Number);
    return Math.max(
      Math.abs(values[0] - from.x - from.width / 2), Math.abs(values[1] - from.y - from.height / 2),
      Math.abs(values.at(-2) - to.x - to.width / 2), Math.abs(values.at(-1) - to.y - to.height / 2)
    );
  }).toBeLessThan(0.8);
}

async function cardState(page) {
  return cards(page).evaluateAll(elements => elements.map(element => ({
    id: element.dataset.soundId, left: element.style.left, top: element.style.top,
    selected: element.classList.contains('is-selected')
  })));
}

async function expectRestoreCorner(page, button, side) {
  const field = await page.locator('#sound-viewport').boundingBox();
  const bounds = await button.boundingBox();
  expect(bounds.y).toBeCloseTo(field.y, 0);
  expect(side === 'left' ? bounds.x : bounds.x + bounds.width).toBeCloseTo(side === 'left' ? field.x : field.x + field.width, 0);
  const corners = await button.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
  });
  expect(corners).toEqual(side === 'left' ? ['0px', '0px', '6px', '0px'] : ['0px', '0px', '0px', '6px']);
}

for (const width of [1280, 1500]) {
  test(`panel hiding expands the sound field and preserves the workspace at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1050 });
    await open(page);
    await assign(page, 'ui_start_click');
    await expectWire(page, listPort(page, 'ui_start_click'));
    const beforeCards = await cardState(page);
    const field = page.locator('.panel--sounds');
    const initialWidth = (await field.boundingBox()).width;
    const hideGame = page.getByRole('button', { name: 'Hide playground', exact: true });
    const hideEvents = page.getByRole('button', { name: 'Hide events', exact: true });
    const restoreGame = page.getByRole('button', { name: 'Show playground', exact: true });
    const restoreEvents = page.getByRole('button', { name: 'Show events', exact: true });

    await hideGame.click();
    await expect(page.locator('.panel--game')).toBeHidden();
    expect(await page.locator('.panel--game').boundingBox()).toBeNull();
    await expect(restoreGame).toBeFocused();
    await expectRestoreCorner(page, restoreGame, 'left');
    await expect.poll(async () => (await field.boundingBox()).width).toBeGreaterThan(initialWidth + 300);
    await expectWire(page, listPort(page, 'ui_start_click'));
    expect(await cardState(page)).toEqual(beforeCards);

    await hideEvents.click();
    await expect(page.locator('.panel--events')).toBeHidden();
    expect(await page.locator('.panel--events').boundingBox()).toBeNull();
    await expect(restoreEvents).toBeFocused();
    await expectRestoreCorner(page, restoreGame, 'left');
    await expectRestoreCorner(page, restoreEvents, 'right');
    await expect(page.locator('#wires path')).toHaveCount(0);
    const fullField = await field.boundingBox();
    expect(fullField.x).toBeCloseTo(0, 0);
    expect(fullField.width).toBeCloseTo(width, 0);
    expect(await cardState(page)).toEqual(beforeCards);

    await restoreGame.focus();
    await page.keyboard.press('Enter');
    await expect(hideGame).toBeFocused();
    await expect(page.locator('.panel--game')).toBeVisible();
    await expect(restoreGame).toBeHidden();
    await expectWire(page, gamePort(page, 'ui_start_click'));
    await restoreEvents.focus();
    await page.keyboard.press('Space');
    await expect(hideEvents).toBeFocused();
    await expect(page.locator('.panel--events')).toBeVisible();
    await expect(restoreEvents).toBeHidden();
    await expectWire(page, listPort(page, 'ui_start_click'));
    expect(await cardState(page)).toEqual(beforeCards);
    await expect(listPort(page, 'ui_start_click')).toHaveClass(/is-connected/);
    await page.getByRole('button', { name: /Boot screen action/ }).click();
    await expect.poll(() => page.evaluate(() => window.__panelStarts.length)).toBe(1);

    await hideGame.click();
    await hideEvents.click();
    await page.reload();
    await expect(page.locator('#add-files')).toBeEnabled();
    await expect(page.locator('.panel--game')).toBeVisible();
    await expect(page.locator('.panel--events')).toBeVisible();
    await expect(restoreGame).toBeHidden();
    await expect(restoreEvents).toBeHidden();
    const reloadedCards = await cardState(page);
    expect(reloadedCards.map(({ selected, ...saved }) => saved)).toEqual(beforeCards.map(({ selected, ...saved }) => saved));
    await expect(listPort(page, 'ui_start_click')).toHaveClass(/is-connected/);
    await expectWire(page, gamePort(page, 'ui_start_click'));
    await expect(field.getByRole('group', { name: 'Align cards', exact: true })).toBeVisible();
    await expect(page.locator('.app-header .sound-selection-tools')).toHaveCount(0);
    await expect(page.locator('body > .app-header #add-files')).toHaveCount(1);
    const navigation = await page.locator('body > .app-header').boundingBox();
    const standPanel = await page.locator('.panel--game').boundingBox();
    const soundPanel = await field.boundingBox();
    const eventsPanel = await page.locator('.panel--events').boundingBox();
    expect(navigation.y).toBe(0);
    expect(navigation.width).toBe(width);
    expect(navigation.height).toBeGreaterThanOrEqual(40);
    expect(standPanel.y).toBe(soundPanel.y);
    expect(eventsPanel.y).toBe(soundPanel.y);
    expect(navigation.y + navigation.height).toBeLessThanOrEqual(standPanel.y);
    const controls = await page.locator('.app-header button, .app-header input, .app-header select').evaluateAll(elements => elements.filter(el => el.getClientRects().length).map(el => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom };
    }));
    for (const control of controls) {
      expect(control.left).toBeGreaterThanOrEqual(0);
      expect(control.right).toBeLessThanOrEqual(width);
      expect(control.bottom).toBeLessThanOrEqual(navigation.y + navigation.height);
    }
    expect(await page.locator('.app-header__controls').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const toolbar = await page.locator('.app-header__controls').boundingBox();
    expect(toolbar.x).toBeGreaterThanOrEqual(0);
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(width);
    await page.locator('#stop-all').scrollIntoViewIfNeeded();
    await page.locator('#stop-all').focus();
    const stop = await page.locator('#stop-all').boundingBox();
    expect(stop.x).toBeGreaterThanOrEqual(toolbar.x);
    expect(stop.x + stop.width).toBeLessThanOrEqual(toolbar.x + toolbar.width);
    await expect(page.locator('#stand-view > footer, .save-status')).toHaveCount(0);
  });
}

test('Playground header stays on one row and alignment is centered below it on desktop', async ({ page }) => {
  await open(page);
  const header = page.locator('.app-header');
  const field = page.getByRole('region', { name: 'Sound field', exact: true });
  const stage = field.locator('.sound-stage');
  const alignment = field.getByRole('group', { name: 'Align cards', exact: true });
  for (const width of [1536, 1920]) {
    await page.setViewportSize({ width, height: 1050 });
    await expect(alignment).toBeVisible();
    const [headerBox, stageBox, alignmentBox] = await Promise.all([header.boundingBox(), stage.boundingBox(), alignment.boundingBox()]);
    expect(alignmentBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
    expect(alignmentBox.y).toBe(stageBox.y);
    expect(alignmentBox.x + alignmentBox.width / 2).toBeCloseTo(stageBox.x + stageBox.width / 2, 1);
    const centers = await header.locator('.sound-tools > :not(.sound-tools__separator)').evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect();
      return rect.y + rect.height / 2;
    }));
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
  }
});

test('restore buttons stay at the field corners through scrolling and resize while uncovered content remains interactive', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Hide playground', exact: true }).click();
  await page.getByRole('button', { name: 'Hide events', exact: true }).click();
  const left = page.getByRole('button', { name: 'Show playground', exact: true });
  const right = page.getByRole('button', { name: 'Show events', exact: true });
  await expect(page.locator('.app-header .panel-restore')).toHaveCount(0);
  await expectRestoreCorner(page, left, 'left');
  await expectRestoreCorner(page, right, 'right');
  const before = [await left.boundingBox(), await right.boundingBox()];
  await page.locator('#sound-canvas').evaluate(node => { node.style.width = '2600px'; node.style.height = '2400px'; });
  await page.locator('#sound-viewport').evaluate(node => { node.scrollLeft = 700; node.scrollTop = 600; });
  expect(await page.locator('#sound-viewport').evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual([700, 600]);
  expect([await left.boundingBox(), await right.boundingBox()]).toEqual(before);
  await page.setViewportSize({ width: 1280, height: 850 });
  await expectRestoreCorner(page, left, 'left');
  await expectRestoreCorner(page, right, 'right');
  await page.locator('#sound-viewport').evaluate(node => { node.scrollLeft = 0; node.scrollTop = 0; });
  await cards(page).first().locator('.sound-card__header').click();
  await expect(cards(page).first()).toHaveClass(/is-selected/);
  await right.click();
  await expect(page.locator('.panel--events')).toBeVisible();
  await expectRestoreCorner(page, left, 'left');
  await left.click();
  await expect(page.locator('.panel--game')).toBeVisible();
  await expect(left).toBeHidden();
  await expect(right).toBeHidden();
});

test('one header stays above the game and switches controls when returning to export and the stand', async ({ page }) => {
  await open(page);
  const navigation = page.locator('body > .app-header');
  const navItems = () => navigation.evaluate(node => [...node.querySelectorAll('.brand, .view-switch')].map(item => {
    const rect = item.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('SoundVizor');
  const alignment = page.locator('.sound-selection-tools');
  const removed = ['Expedition 07', 'Beyond the familiar', 'Expedition settings', 'UI sound volume.', 'Interface settings for this expedition.', 'Visual settings are for demonstration only.'];
  for (const viewport of [{ width: 1100, height: 650 }, { width: 1500, height: 1050 }, { width: 1920, height: 1050 }]) {
    await page.setViewportSize(viewport);
    const previousNavigation = await navItems();
    const initialHeader = await navigation.boundingBox();
    const addSounds = await navigation.locator('#add-files').boundingBox();
    expect((await navigation.locator('.sound-filter').boundingBox()).height).toBe(addSounds.height);
    expect((await navigation.locator('.view-switch').boundingBox()).height).toBe(addSounds.height);
    await page.locator('[data-view="game"]').click();
    const game = page.locator('#play-host');
    await expect(navigation).toBeVisible();
    expect(await navItems()).toEqual(previousNavigation);
    await expect(page.locator('.sound-tools')).toBeHidden();
    await expect(page.locator('.export-toolbar')).toBeHidden();
    await expect(alignment).toBeHidden();
    await expect(page.locator('.app-header')).toHaveCount(1);
    const scene = await game.locator('.play-scene').boundingBox();
    const nav = await navigation.boundingBox();
    expect(nav).toEqual(initialHeader);
    expect(scene.y).toBeCloseTo(nav.y + nav.height, 0);
    expect(nav.x).toBe(0);
    expect(nav.width).toBe(viewport.width);
    expect(scene.y + scene.height).toBeCloseTo(viewport.height, 0);
    if (await game.locator('.play-scene').getAttribute('data-screen') === 'start') {
      await game.getByRole('button', { name: 'Press to play', exact: true }).press('Enter');
    }
    for (const label of removed) await expect(game.getByText(label, { exact: true })).toHaveCount(0);
    const world = game.getByRole('region', { name: 'Loot cards', exact: true });
    await expect(world).toBeHidden();
    await game.getByRole('button', { name: 'Settings', exact: true }).click();
    const settingsBefore = await game.locator('.play-settings').boundingBox();
    for (const name of ['Interface', 'Graphics', 'Audio']) {
      await game.getByRole('tab', { name, exact: true }).click();
      expect(await game.locator('.play-settings').boundingBox()).toEqual(settingsBefore);
    }
    for (const label of removed) await expect(game.getByText(label, { exact: true })).toHaveCount(0);
    await game.getByRole('button', { name: 'Back', exact: true }).click();
    await game.getByRole('button', { name: 'New game', exact: true }).click();
    await expect(world).toBeVisible();
    const hud = await world.boundingBox();
    expect(hud.y).toBeGreaterThan(nav.y + nav.height);
    for (const label of removed) await expect(game.getByText(label, { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    const pause = game.getByRole('complementary', { name: 'Pause', exact: true });
    const confirm = game.getByRole('dialog', { name: 'Return to main menu?' }).getByRole('button', { name: 'Return to menu', exact: true });
    await pause.getByRole('button', { name: 'Main menu', exact: true }).click();
    await confirm.click();
    await game.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(world).toBeVisible();
    await page.keyboard.press('Escape');
    await pause.getByRole('button', { name: 'Main menu', exact: true }).click();
    await confirm.click();
    await navigation.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(navigation).toBeVisible();
    await expect(navigation.locator('.export-toolbar')).toBeVisible();
    await expect(navigation.locator('.sound-tools')).toBeHidden();
    await expect(alignment).toBeHidden();
    expect(await navigation.boundingBox()).toEqual(initialHeader);
    expect(await navItems()).toEqual(previousNavigation);
    await navigation.locator('[data-view="stand"]').click();
    await expect(navigation.locator('.sound-tools')).toBeVisible();
    await expect(navigation.locator('.export-toolbar')).toBeHidden();
    await expect(alignment).toBeVisible();
    expect(await navigation.boundingBox()).toEqual(initialHeader);
  }
});

test('panel controls cancel pending wires and close the gameplay select without playing it', async ({ page }) => {
  await open(page);
  await assign(page, 'ui_select_close');
  const hideGame = page.getByRole('button', { name: 'Hide playground', exact: true });
  const restoreGame = page.getByRole('button', { name: 'Show playground', exact: true });
  await page.getByRole('button', { name: /^Dropdown Option / }).click();
  await expect(page.locator('.game-select-options')).toBeVisible();
  await hideGame.click();
  await expect(page.locator('.game-select-options')).toBeHidden();
  await expect(page.locator('.panel--game')).toBeHidden();
  await expect(restoreGame).toBeFocused();
  await restoreGame.press('Enter');
  await expect(hideGame).toBeFocused();
  expect(await page.evaluate(() => window.__panelStarts.length)).toBe(0);
  expect(await page.evaluate(() => window.__sfxEvents)).not.toContain('ui_select_close');

  await cards(page).first().locator('.port--output').press('Enter');
  await expect(page.locator('body')).toHaveClass(/is-connecting/);
  await expect(page.locator('#wires .wire-preview')).toHaveCount(1);
  await hideGame.click();
  await expect(page.locator('body')).not.toHaveClass(/is-connecting/);
  await expect(page.locator('#wires .wire-preview')).toHaveCount(0);
  await restoreGame.press('Enter');
  await expect(listPort(page, 'ui_select_close')).toHaveClass(/is-connected/);
  await page.getByRole('button', { name: /^Dropdown Option / }).click();
  await expect(page.locator('.game-select-options')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__panelStarts.length)).toBe(1);
});
