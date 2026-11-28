const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;

function audio(name, frequency = 440) {
  const samples = 2646;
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
const card = (page, name) => cards(page).filter({ has: page.getByRole('heading', { name, exact: true }) });
const header = (page, name) => card(page, name).locator('.sound-card__header');
const slot = (page, eventId) => page.locator(`#slot-list .event-slot[data-event="${eventId}"]`);

async function open(page, { broken = false } = {}) {
  await page.addInitScript(() => {
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args) {
      if (window.__holdDecode) {
        window.__holdDecode = false;
        window.__decodeHeld = true;
        await new Promise(resolve => { window.__releaseDecode = resolve; });
      }
      return decode.apply(this, args);
    };
  });
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.locator('#file-input').setInputFiles([
    audio('first.wav'),
    broken ? { name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid audio') } : audio('second.wav', 660),
    audio('untouched.wav', 880)
  ]);
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('#add-files')).toBeEnabled();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

async function selectPair(page, second = 'second.wav') {
  await header(page, 'first.wav').click();
  await header(page, second).click({ modifiers: ['Control'] });
  await expect(page.locator('.sound-card.is-selected')).toHaveCount(2);
}

async function positions(page) {
  return cards(page).evaluateAll(elements => Object.fromEntries(elements.map(element => [
    element.querySelector('h3').textContent,
    { x: parseFloat(element.style.left), y: parseFloat(element.style.top), width: element.offsetWidth, height: element.offsetHeight }
  ])));
}

async function assign(page, name, eventId) {
  await card(page, name).locator('.port--output').press('Enter');
  await slot(page, eventId).locator('.port--input').press('Enter');
  await expect(slot(page, eventId)).toContainText(name);
}

for (const [edge, label, axis, size, trailing] of [
  ['left', 'left', 'x', 'width', false],
  ['right', 'right', 'x', 'width', true],
  ['top', 'top', 'y', 'height', false],
  ['bottom', 'bottom', 'y', 'height', true]
]) {
  test(`align ${edge} uses the selected cards' real edges and persists without moving the third card`, async ({ page }) => {
    await open(page, { broken: true });
    await expect(card(page, 'broken.wav')).toHaveClass(/is-missing/);
    await expect(page.locator('.sound-card__grip')).toHaveCount(0);
    const align = page.getByRole('button', { name: `Align ${label} edges`, exact: true });
    await expect(align).toBeDisabled();
    await header(page, 'first.wav').click();
    await header(page, 'first.wav').press('ArrowRight');
    await header(page, 'first.wav').press('ArrowDown');
    await expect(align).toBeDisabled();
    await header(page, 'broken.wav').click();
    await header(page, 'broken.wav').press('ArrowRight');
    await header(page, 'broken.wav').press('ArrowRight');
    await header(page, 'broken.wav').press('ArrowDown');
    await header(page, 'broken.wav').press('ArrowDown');
    await selectPair(page, 'broken.wav');
    const before = await positions(page);
    // A real failed import produces a taller card; bottom alignment must account for it.
    expect(before['broken.wav'].height).toBeGreaterThan(before['first.wav'].height);
    const selected = [before['first.wav'], before['broken.wav']];
    const target = (trailing ? Math.max : Math.min)(...selected.map(position => position[axis] + (trailing ? position[size] : 0)));
    const otherAxis = axis === 'x' ? 'y' : 'x';
    await align.click();
    const after = await positions(page);
    for (const name of ['first.wav', 'broken.wav']) {
      expect(after[name][axis] + (trailing ? after[name][size] : 0)).toBe(target);
      expect(after[name][otherAxis]).toBe(before[name][otherAxis]);
    }
    expect(after['untouched.wav']).toEqual(before['untouched.wav']);
    await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
    await page.reload();
    await expect(cards(page)).toHaveCount(3);
    const restored = await positions(page);
    for (const name of Object.keys(after)) expect({ x: restored[name].x, y: restored[name].y }).toEqual({ x: after[name].x, y: after[name].y });
  });
}

test('bottom alignment at the field boundary keeps unequal-height cards aligned across reload', async ({ page }) => {
  await open(page, { broken: true });
  await page.evaluate(async () => {
    const store = SFXMedia.createStore();
    const state = await store.load();
    state.sounds.forEach((sound, index) => { sound.position = { x: 24 + index * 260, y: 15000 }; });
    await store.save(state);
  });
  await page.reload();
  await expect(page.locator('#add-files')).toBeEnabled();
  await selectPair(page, 'broken.wav');
  const before = await positions(page);
  expect(before['broken.wav'].height).toBeGreaterThan(before['first.wav'].height);
  await page.getByRole('button', { name: 'Align bottom edges', exact: true }).click();
  const after = await positions(page);
  expect(after['first.wav'].y).toBeLessThanOrEqual(15000);
  expect(after['broken.wav'].y).toBeLessThanOrEqual(15000);
  expect(after['first.wav'].y + after['first.wav'].height).toBe(after['broken.wav'].y + after['broken.wav'].height);
  expect(after['first.wav'].x).toBe(before['first.wav'].x);
  expect(after['broken.wav'].x).toBe(before['broken.wav'].x);
  expect(after['untouched.wav']).toEqual(before['untouched.wav']);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(page.locator('#add-files')).toBeEnabled();
  expect(await positions(page)).toEqual(after);
});

test('batch delete can be cancelled, then removes only the selected sounds and their assignments across reload', async ({ page }) => {
  await open(page);
  await assign(page, 'first.wav', 'ui_start_click');
  await assign(page, 'first.wav', 'ui_start_hover');
  await assign(page, 'second.wav', 'ui_tab_select');
  await assign(page, 'untouched.wav', 'ui_button_click');
  await selectPair(page);
  const before = await positions(page);
  const dialog = page.locator('#delete-dialog');
  await page.locator('#delete-selected').click();
  await expect(dialog).toBeVisible();
  await expect(page.locator('#delete-description')).toContainText('sounds (2) and their assignments (3)');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await positions(page)).toEqual(before);
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(4);
  await header(page, 'first.wav').focus();
  await page.keyboard.press('Delete');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete selected', exact: true }).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(card(page, 'untouched.wav')).toBeVisible();
  for (const eventId of ['ui_start_click', 'ui_start_hover', 'ui_tab_select']) await expect(slot(page, eventId)).not.toHaveClass(/is-connected/);
  await expect(slot(page, 'ui_button_click')).toContainText('untouched.wav');
  await expect(page.locator('#delete-selected')).toBeDisabled();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(1);
  await expect(slot(page, 'ui_button_click')).toContainText('untouched.wav');
});

test('Delete preserves the selection while editing export names, using gameplay controls, and inside dialogs', async ({ page }) => {
  await open(page);
  await assign(page, 'first.wav', 'ui_start_click');
  await selectPair(page);
  const before = await positions(page);
  const dialog = page.locator('#delete-dialog');
  await page.locator('[data-view="export"]').click();
  const input = page.getByLabel('Filename for ui_start_click', { exact: true });
  await input.fill('custom');
  await input.press('Home');
  await input.press('Delete');
  await expect(input).toHaveValue('ustom');
  await expect(dialog).toBeHidden();
  await page.locator('[data-view="stand"]').click();
  const gameButton = page.getByRole('button', { name: /Boot screen action/ });
  await gameButton.focus();
  await gameButton.press('Delete');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: /Open dialog/ }).click();
  const gameDialog = page.getByRole('dialog', { name: 'Dialog', exact: true });
  await expect(gameDialog).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(gameDialog).toBeHidden();
  await page.locator('#delete-selected').click();
  await page.keyboard.press('Delete');
  await expect(dialog).toBeVisible();
  await expect(page.locator('#delete-heading')).toHaveText('Delete selected sounds?');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await positions(page)).toEqual(before);
  await expect(page.locator('.sound-card.is-selected')).toHaveCount(2);
});

test('selection actions are disabled while a selected missing sound is being recovered', async ({ page }) => {
  await open(page, { broken: true });
  await selectPair(page, 'broken.wav');
  await page.evaluate(() => { window.__holdDecode = true; });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Restore broken.wav', exact: true }).click();
  await (await chooser).setFiles(audio('recovered.wav', 550));
  await expect.poll(() => page.evaluate(() => window.__decodeHeld)).toBe(true);
  await expect(page.locator('#delete-selected')).toBeDisabled();
  for (const align of await page.locator('[data-align]').all()) await expect(align).toBeDisabled();
  await header(page, 'first.wav').focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('#delete-dialog')).toBeHidden();
  await page.evaluate(() => window.__releaseDecode());
  await expect(card(page, 'recovered.wav')).not.toHaveClass(/is-missing/);
  await expect(page.locator('#delete-selected')).toBeEnabled();
  for (const align of await page.locator('[data-align]').all()) await expect(align).toBeEnabled();
});

test('unlink selected removes every selected assignment in one history step and preserves sounds, silence and other links', async ({ page }) => {
  await open(page);
  const unlink = page.getByRole('button', { name: 'Disconnect', exact: true });
  await expect(unlink).toBeDisabled();
  await header(page, 'untouched.wav').click();
  await expect(unlink).toBeDisabled();

  await assign(page, 'first.wav', 'ui_start_click');
  await assign(page, 'first.wav', 'ui_start_hover');
  await assign(page, 'second.wav', 'ui_tab_select');
  await assign(page, 'untouched.wav', 'ui_button_click');
  await card(page, 'first.wav').getByRole('button', { name: 'Favorites: first.wav', exact: true }).click();
  await slot(page, 'ui_modal_open').locator('.event-slot__silence').click();
  await expect(slot(page, 'ui_modal_open')).toHaveClass(/is-silent/);
  await selectPair(page);
  const beforePositions = await positions(page);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  const savedSounds = () => page.evaluate(async () => {
    const state = await SFXMedia.createStore().load();
    return Promise.all(state.sounds.map(async ({ blob, ...sound }) => ({ ...sound, bytes: [...new Uint8Array(await blob.arrayBuffer())] })));
  });
  const beforeSounds = await savedSounds();
  for (const name of ['first.wav', 'second.wav', 'untouched.wav']) await expect(card(page, name).locator('.port--output')).toHaveClass(/is-connected/);

  await expect(unlink).toBeEnabled();
  await unlink.click();
  await expect(unlink).toBeDisabled();
  await expect(cards(page)).toHaveCount(3);
  for (const eventId of ['ui_start_click', 'ui_start_hover', 'ui_tab_select']) {
    await expect(slot(page, eventId)).not.toHaveClass(/is-connected/);
    await expect(slot(page, eventId)).toContainText('Unassigned');
  }
  for (const name of ['first.wav', 'second.wav']) await expect(card(page, name).locator('.port--output')).not.toHaveClass(/is-connected/);
  await expect(card(page, 'untouched.wav').locator('.port--output')).toHaveClass(/is-connected/);
  await expect(slot(page, 'ui_button_click')).toContainText('untouched.wav');
  await expect(slot(page, 'ui_modal_open')).toHaveClass(/is-silent/);
  expect(await positions(page)).toEqual(beforePositions);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  expect(await savedSounds()).toEqual(beforeSounds);

  await page.locator('#undo').click();
  await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
  await expect(slot(page, 'ui_start_hover')).toContainText('first.wav');
  await expect(slot(page, 'ui_tab_select')).toContainText('second.wav');
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(4);
  await page.locator('#redo').click();
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(page.locator('#add-files')).toBeEnabled();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(1);
  await expect(slot(page, 'ui_button_click')).toContainText('untouched.wav');
  await expect(slot(page, 'ui_modal_open')).toHaveClass(/is-silent/);
  for (const name of ['first.wav', 'second.wav']) await expect(card(page, name).locator('.port--output')).not.toHaveClass(/is-connected/);
  expect(await positions(page)).toEqual(beforePositions);
  expect(await savedSounds()).toEqual(beforeSounds);
  expect(await page.evaluate(async () => (await SFXMedia.createStore().load()).silentEvents)).toEqual(['ui_modal_open']);
});

for (const recoveringSelected of [true, false]) test(`unlink selected stays disabled while a ${recoveringSelected ? 'selected' : 'non-selected'} sound recovers and preserves separate history`, async ({ page }) => {
  await open(page, { broken: true });
  await assign(page, 'first.wav', 'ui_start_click');
  if (recoveringSelected) await selectPair(page, 'broken.wav');
  else await header(page, 'first.wav').click();
  const unlink = page.getByRole('button', { name: 'Disconnect', exact: true });
  await expect(unlink).toBeEnabled();
  await page.evaluate(() => { window.__holdDecode = true; });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Restore broken.wav', exact: true }).click();
  await (await chooser).setFiles(audio('recovered.wav', 550));
  await expect.poll(() => page.evaluate(() => window.__decodeHeld)).toBe(true);
  await expect(unlink).toBeDisabled();
  await expect(unlink).toHaveAttribute('disabled', '');
  // Even a directly dispatched event must not bypass the busy command guard.
  await unlink.dispatchEvent('click');
  await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
  await page.evaluate(() => window.__releaseDecode());
  await expect(card(page, 'recovered.wav')).not.toHaveClass(/is-missing/);
  await expect(unlink).toBeEnabled();
  await unlink.click();
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  await expect(card(page, 'first.wav').locator('.port--output')).not.toHaveClass(/is-connected/);
  await expect(cards(page)).toHaveCount(3);
  await expect(unlink).toBeDisabled();
  await page.locator('#undo').click();
  await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
  await expect(card(page, 'recovered.wav')).not.toHaveClass(/is-missing/);
  await page.locator('#undo').click();
  await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
  await expect(card(page, 'broken.wav')).toHaveClass(/is-missing/);
});
