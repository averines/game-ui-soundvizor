const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');

const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
const origin = 'ui_start_click';
const shared = 'ui_start_hover';
const marker = 'ui_menu_click';
const row = (page, id) => page.locator(`#slot-list .event-slot[data-event="${id}"]`);
const port = (page, id) => page.locator(`#game-host .port--input[data-event="${id}"]`);
const event = (page, id) => page.locator('#game-host .game-event').filter({ has: page.locator(`.port[data-event="${id}"]`) });
const card = page => page.locator('.sound-card[data-sound-id]');
const silenceItem = page => page.locator('.assignment-menu__silence');
const disconnectItem = page => page.locator('.assignment-menu__item:not(.assignment-menu__silence)');

function audio() {
  const samples = 2646;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(22050, 24); buffer.writeUInt32LE(44100, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2);
  return { name: 'silence.wav', mimeType: 'audio/wav', buffer };
}

async function settled(page) {
  await expect(page.locator('body')).toHaveAttribute('data-save-state', /^(saved|ready)$/);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function state(page) {
  await settled(page);
  return page.evaluate(async () => {
    const value = await SFXMedia.createStore().load();
    return { ...value, sounds: await Promise.all(value.sounds.map(async sound => ({ ...sound, blob: [...new Uint8Array(await sound.blob.arrayBuffer())] }))) };
  });
}

async function assign(page, id) {
  await card(page).locator('.port--output').press('Enter');
  await row(page, id).locator('.port--input').press('Enter');
  await expect(row(page, id)).toContainText('silence.wav');
  await settled(page);
}

async function open(page, { fallback = false } = {}) {
  await page.addInitScript(observeEvents);
  await page.addInitScript(() => {
    window.__silenceStarts = [];
    window.__silenceWrites = 0;
    window.__silenceDecodes = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__silenceStarts.push(this.buffer?.duration);
      return start.apply(this, args);
    };
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args) {
      window.__silenceDecodes++;
      try { return await decode.apply(this, args); }
      finally { window.__silenceDecodes--; }
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'workspace') window.__silenceWrites++;
      return put.apply(this, args);
    };
  });
  if (fallback) await page.addInitScript(() => { delete HTMLElement.prototype.popover; delete HTMLElement.prototype.focusGroup; });
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.locator('#file-input').setInputFiles(audio());
  await expect(card(page)).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await assign(page, origin);
  await assign(page, shared);
}

async function setQuietFromContext(page, id) {
  await event(page, id).locator('span').click({ button: 'right' });
  await expect(silenceItem(page)).toHaveAttribute('role', 'menuitemcheckbox');
  await expect(silenceItem(page)).toHaveText('Keep silent');
  await expect(silenceItem(page).locator('svg')).toHaveCSS('display', 'none');
  await silenceItem(page).click();
  await expect(page.locator('.assignment-menu')).toBeHidden();
  await settled(page);
}

async function expectQuiet(page, id, quiet = true) {
  if (quiet) {
    await expect(event(page, id)).toHaveClass(/is-silent/);
    await expect(port(page, id)).toHaveClass(/is-silent/);
    await expect(port(page, id)).toHaveAttribute('aria-disabled', 'true');
    await expect(port(page, id)).toHaveCSS('cursor', 'default');
    await expect(port(page, id).locator('svg circle')).toHaveCount(1);
    expect(await port(page, id).evaluate(node => node.disabled)).toBe(false);
    await expect(row(page, id)).toHaveClass(/is-silent/);
    await expect(row(page, id)).toContainText('Keep silent');
    await expect(row(page, id).locator('.event-slot__silence')).toHaveAttribute('aria-pressed', 'true');
  } else {
    await expect(event(page, id)).not.toHaveClass(/is-silent/);
    await expect(port(page, id)).not.toHaveClass(/is-silent/);
    await expect(port(page, id)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(port(page, id).locator('svg')).toHaveCount(0);
    await expect(row(page, id)).not.toHaveClass(/is-silent/);
    await expect(row(page, id).locator('.event-slot__silence')).toHaveAttribute('aria-pressed', 'false');
  }
}

async function noAudio(page) {
  await expect.poll(() => page.evaluate(() => window.__silenceDecodes)).toBe(0);
  await settled(page);
  expect(await page.evaluate(() => window.__silenceStarts)).toEqual([]);
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
}

test('stand silence checkbox synchronizes markers, sidebar and output through history and reload; clearing it leaves the event unassigned', async ({ page }) => {
  await open(page);
  const initial = await state(page);
  await setQuietFromContext(page, origin);
  await expectQuiet(page, origin);
  await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
  await setQuietFromContext(page, shared);
  await expectQuiet(page, shared);
  await expect(card(page).locator('.port--output')).not.toHaveClass(/is-connected/);
  const bothQuiet = await state(page);
  await page.locator('#undo').click();
  await expectQuiet(page, shared, false);
  await expect(row(page, shared)).toContainText('silence.wav');
  await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
  await page.locator('#undo').click();
  expect(await state(page)).toEqual(initial);
  await page.locator('#redo').click();
  await page.locator('#redo').click();
  expect(await state(page)).toEqual(bothQuiet);
  await page.reload();
  await expectQuiet(page, origin);
  await expectQuiet(page, shared);
  await expect(card(page).locator('.port--output')).not.toHaveClass(/is-connected/);
  await event(page, origin).locator('span').click({ button: 'right' });
  await expect(silenceItem(page)).toHaveAttribute('aria-checked', 'true');
  const icon = silenceItem(page).locator('svg');
  await expect(icon).toBeVisible();
  await expect(icon.locator('path')).toHaveAttribute('d', 'M20 6 9 17l-5-5');
  await expect(icon.locator('rect')).toHaveCount(0);
  await silenceItem(page).click();
  await expectQuiet(page, origin, false);
  await expect(row(page, origin)).toContainText('Unassigned');
  await expectQuiet(page, shared);
  await expect(card(page).locator('.port--output')).not.toHaveClass(/is-connected/);
  await page.locator('#undo').click();
  await expectQuiet(page, origin);
  await page.locator('#redo').click();
  await expectQuiet(page, origin, false);
  await noAudio(page);
});

test('mouse and keyboard new-wire attempts cannot override silence, write storage or discard a redo branch', async ({ page }) => {
  await open(page);
  await setQuietFromContext(page, origin);
  await assign(page, marker);
  await page.locator('#undo').click();
  const before = await state(page);
  await page.evaluate(() => { window.__silenceWrites = 0; });
  const output = card(page).locator('.port--output');
  const target = event(page, origin).locator('span');
  await output.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const from = await output.boundingBox(), to = await target.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await expect(event(page, origin)).not.toHaveClass(/is-wire-target/);
  await expect(port(page, origin)).toHaveCSS('cursor', 'default');
  await expect(target).toHaveCSS('cursor', 'default');
  await page.mouse.up();
  await output.press('Enter');
  await row(page, origin).locator('.port--input').press('Enter');
  await page.keyboard.press('Escape');
  await expectQuiet(page, origin);
  expect(await state(page)).toEqual(before);
  expect(await page.evaluate(() => window.__silenceWrites)).toBe(0);
  await expect(page.locator('#redo')).toBeEnabled();
  await noAudio(page);
});

test('sidebar silence remains an action while a click-to-connect wire is pending', async ({ page }) => {
  await open(page);
  await card(page).locator('.port--output').press('Enter');
  await row(page, origin).locator('.event-slot__silence').click();
  await expect(row(page, origin)).toHaveClass(/is-silent/);
  await expect(port(page, origin)).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('body')).not.toHaveClass(/is-connecting/);
  const stored = await state(page);
  expect(stored.assignments[origin]).toBeUndefined();
  expect(stored.silentEvents).toContain(origin);
});

test('silencing the event ends its temporary audition and blocks reopening it until explicitly cleared', async ({ page }) => {
  await open(page);
  await row(page, origin).locator('.event-slot__audition').click();
  await expect(page.locator('#audition-panel')).toBeVisible();
  await row(page, origin).locator('.event-slot__silence').click();
  await expectQuiet(page, origin);
  await expect(page.locator('#audition-panel')).toBeHidden();
  const before = await state(page);
  await expect(row(page, origin).locator('.event-slot__audition')).toBeDisabled();
  await expect(page.locator('#audition-panel')).toBeHidden();
  expect(await state(page)).toEqual(before);
  await row(page, origin).locator('.event-slot__silence').click();
  await expectQuiet(page, origin, false);
  await row(page, origin).locator('.event-slot__audition').click();
  await expect(page.locator('#audition-panel')).toBeVisible();
  await page.locator('#audition-cancel').click();
  await expect(row(page, origin)).toContainText('Unassigned');
  await noAudio(page);
});

test('fallback keyboard context menu reaches the silence checkbox, permits explicit unlock and omits it for cards', async ({ page }) => {
  await open(page, { fallback: true });
  expect(await page.evaluate(() => 'popover' in HTMLElement.prototype || 'focusGroup' in HTMLElement.prototype)).toBe(false);
  await port(page, origin).focus();
  await page.keyboard.press('Shift+F10');
  await expect(disconnectItem(page)).toBeFocused();
  await expect(silenceItem(page)).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('ArrowDown');
  await expect(silenceItem(page)).toBeFocused();
  await page.keyboard.press('Space');
  await expectQuiet(page, origin);
  await expect(port(page, origin)).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(disconnectItem(page)).toBeDisabled();
  await expect(silenceItem(page)).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('End');
  await expect(silenceItem(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expectQuiet(page, origin, false);
  await expect(row(page, origin)).toContainText('Unassigned');
  await card(page).locator('.sound-card__header').focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.locator('.assignment-menu')).toBeVisible();
  await expect(silenceItem(page)).toBeHidden();
  await page.keyboard.press('Escape');
  await noAudio(page);
});
