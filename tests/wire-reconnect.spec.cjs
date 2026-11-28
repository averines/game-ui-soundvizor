const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');

const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
const originId = 'ui_start_click';
const sharedId = 'ui_start_hover';
const occupiedId = 'ui_button_click';
const emptyId = 'ui_back_click';
const markerId = 'ui_menu_click';

function audio(name, duration, frequency) {
  const samples = Math.round(22050 * duration);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(22050, 24); buffer.writeUInt32LE(44100, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin(i * Math.PI * 2 * frequency / 22050) * 8000), 44 + i * 2);
  return { name, mimeType: 'audio/wav', buffer };
}

const first = audio('source.wav', 0.12, 440);
const second = audio('other.wav', 0.24, 660);
const cards = page => page.locator('.sound-card[data-sound-id]');
const card = (page, name = first.name) => cards(page).filter({ has: page.getByRole('heading', { name, exact: true }) });
const row = (page, id) => page.locator(`#slot-list .event-slot[data-event="${id}"]`);
const input = (page, area, id) => page.locator(`#${area === 'stand' ? 'game-host' : 'slot-list'} .port--input[data-event="${id}"]`);
const standLabel = (page, id) => page.locator('#game-host .game-event').filter({ has: page.locator(`.port[data-event="${id}"]`) }).locator('span');

async function settled(page) {
  await expect(page.locator('body')).toHaveAttribute('data-save-state', /^(saved|ready)$/);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function state(page) {
  await settled(page);
  return page.evaluate(async () => {
    const value = await SFXMedia.createStore().load();
    return { ...value, sounds: await Promise.all(value.sounds.map(async sound => ({
      ...sound, blob: sound.blob ? [...new Uint8Array(await sound.blob.arrayBuffer())] : null
    }))) };
  });
}

async function assign(page, name, eventId) {
  await card(page, name).locator('.port--output').press('Enter');
  await input(page, 'list', eventId).press('Enter');
  await expect(row(page, eventId)).toContainText(name);
  await settled(page);
}

async function center(locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function begin(page, source, target) {
  if (target) await target.scrollIntoViewIfNeeded();
  await source.scrollIntoViewIfNeeded();
  const start = await center(source);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  return start;
}

async function move(page, point) {
  await page.mouse.move(point.x, point.y, { steps: 10 });
}

async function noTechnicalAudio(page) {
  await expect.poll(() => page.evaluate(() => window.__reconnectDecodes)).toBe(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => window.__reconnectStarts)).toEqual([]);
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
}

async function resetObservations(page) {
  await settled(page);
  await page.evaluate(() => { window.__reconnectWrites = 0; window.__sfxEvents = []; window.__reconnectStarts = []; });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(observeEvents);
  await page.addInitScript(() => {
    window.__reconnectStarts = [];
    window.__reconnectDecodes = 0;
    window.__reconnectWrites = 0;
    window.__reconnectBlur = 0;
    document.addEventListener('pointerdown', event => { window.__reconnectPointer = event.pointerId; }, { capture: true });
    window.addEventListener('blur', () => { window.__reconnectBlur++; });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__reconnectStarts.push(this.buffer?.duration);
      return start.apply(this, args);
    };
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args) {
      window.__reconnectDecodes++;
      try { return await decode.apply(this, args); }
      finally { window.__reconnectDecodes--; }
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'workspace') window.__reconnectWrites++;
      return put.apply(this, args);
    };
  });
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.locator('#file-input').setInputFiles([first, second]);
  await expect(cards(page)).toHaveCount(2);
  await expect(page.locator('#add-files')).toBeEnabled();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await settled(page);
  await assign(page, first.name, originId);
  await assign(page, first.name, sharedId);
  await assign(page, second.name, occupiedId);
  await resetObservations(page);
});

test('empty stand ports keep their ordinary appearance on hover and remain highlighted as wire targets', async ({ page }) => {
  const port = input(page, 'stand', emptyId);
  const zone = port.locator('..');
  await page.mouse.move(900, 5);
  const border = await port.evaluate(node => getComputedStyle(node).borderColor);
  await port.hover();
  await expect(port).toHaveCSS('outline-style', 'none');
  await expect(port).toHaveCSS('border-color', border);
  await expect(zone).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await port.focus();
  await expect(port).toHaveCSS('outline-style', 'solid');
  await card(page).locator('.port--output').press('Enter');
  await port.hover();
  await expect(port).toHaveClass(/is-target/);
  await expect(port).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Escape');
});

test('an assigned stand label preserves click and context actions, and Escape cancels its drag', async ({ page }) => {
  const label = standLabel(page, originId);
  const before = await state(page);
  await expect(label).toHaveCSS('cursor', 'grab');
  await label.click();
  expect(await state(page)).toEqual(before);
  await label.click({ button: 'right' });
  await expect(page.locator('.assignment-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await begin(page, label);
  await move(page, await center(standLabel(page, emptyId)));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await state(page)).toEqual(before);
  expect(await page.evaluate(() => window.__reconnectWrites)).toBe(0);
  await noTechnicalAudio(page);
});

for (const handle of ['input', 'label']) test(`dragging a stand ${handle} to a list label moves one assignment atomically and persists original audio bytes`, async ({ page }) => {
  const before = await state(page);
  const source = handle === 'label' ? standLabel(page, originId) : input(page, 'stand', originId);
  const target = row(page, emptyId).locator('.event-slot__label');
  await begin(page, source, target);
  const destination = await center(target);
  await move(page, destination);
  await expect(row(page, emptyId)).toHaveClass(/is-wire-target/);
  expect(await state(page)).toEqual(before);
  expect(await page.evaluate(() => window.__reconnectWrites)).toBe(0);
  await page.mouse.up();
  await expect(row(page, originId)).toContainText('Unassigned');
  await expect(row(page, emptyId)).toContainText(first.name);
  await expect(row(page, sharedId)).toContainText(first.name);
  await expect(row(page, occupiedId)).toContainText(second.name);
  const after = await state(page);
  const expectedAssignments = { ...before.assignments, [emptyId]: before.assignments[originId] };
  delete expectedAssignments[originId];
  expect(after.assignments).toEqual(expectedAssignments);
  await noTechnicalAudio(page);
  await page.locator('#undo').click();
  expect(await state(page)).toEqual(before);
  await page.locator('#redo').click();
  expect(await state(page)).toEqual(after);
  await page.reload();
  await expect(row(page, emptyId)).toContainText(first.name);
  expect(await state(page)).toEqual(after);
  expect((await state(page)).sounds.find(sound => sound.name === first.name).blob).toEqual([...first.buffer]);
});

test('dragging a list input onto an occupied stand label replaces only that event and one Undo restores both bindings', async ({ page }) => {
  const before = await state(page);
  const source = input(page, 'list', originId);
  const target = standLabel(page, occupiedId);
  await begin(page, source, target);
  await move(page, await center(target));
  await page.mouse.up();
  await expect(row(page, originId)).toContainText('Unassigned');
  await expect(row(page, occupiedId)).toContainText(first.name);
  await expect(row(page, sharedId)).toContainText(first.name);
  await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
  await expect(card(page, second.name).locator('.port--output')).not.toHaveClass(/is-connected/);
  await expect(cards(page)).toHaveCount(2);
  await noTechnicalAudio(page);
  const after = await state(page);
  await page.locator('#undo').click();
  expect(await state(page)).toEqual(before);
  await expect(card(page, second.name).locator('.port--output')).toHaveClass(/is-connected/);
  await page.locator('#redo').click();
  expect(await state(page)).toEqual(after);
  await expect(card(page, second.name).locator('.port--output')).not.toHaveClass(/is-connected/);
});

test('a silent target blocks reconnection until explicitly unlocked without creating a history step', async ({ page }) => {
  await row(page, emptyId).locator('.event-slot__silence').click();
  await assign(page, second.name, markerId);
  await page.locator('#undo').click();
  const before = await state(page);
  await resetObservations(page);
  const source = input(page, 'list', originId);
  const target = input(page, 'stand', emptyId);
  await expect(target).toHaveAttribute('aria-disabled', 'true');
  await expect(target).toHaveClass(/is-silent/);
  await begin(page, source, target);
  await move(page, await center(target));
  await page.mouse.up();
  await expect(row(page, emptyId)).toContainText('Keep silent');
  await expect(row(page, originId)).toContainText(first.name);
  expect(await state(page)).toEqual(before);
  expect(await page.evaluate(() => window.__reconnectWrites)).toBe(0);
  await expect(page.locator('#redo')).toBeEnabled();
  await row(page, emptyId).locator('.event-slot__silence').click();
  await expect(row(page, emptyId)).toContainText('Unassigned');
  await expect(target).not.toHaveClass(/is-silent/);
  await expect(target).not.toHaveAttribute('aria-disabled', 'true');
  const unlocked = await state(page);
  await begin(page, source, target);
  await move(page, await center(target));
  await page.mouse.up();
  await expect(row(page, emptyId)).toContainText(first.name);
  expect((await state(page)).silentEvents).not.toContain(emptyId);
  await page.locator('#undo').click();
  expect(await state(page)).toEqual(unlocked);
  await expect(row(page, emptyId)).toContainText('Unassigned');
  await noTechnicalAudio(page);
});

test('the original wire follows the pointer while other assignment wires remain in place', async ({ page }) => {
  const source = input(page, 'list', originId);
  await source.scrollIntoViewIfNeeded();
  await expect(page.locator('#wires path')).toHaveCount(3);
  const paths = await page.locator('#wires path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')));
  const before = await state(page);
  const start = await begin(page, source);
  const point = { x: start.x - 45, y: start.y + 25 };
  await move(page, point);
  await expect(page.locator('#wires path.wire-preview')).toHaveCount(1);
  await expect(page.locator('#wires path:not(.wire-preview)')).toHaveCount(2);
  const remaining = await page.locator('#wires path:not(.wire-preview)').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')));
  expect(remaining.every(d => paths.includes(d))).toBe(true);
  const end = await page.locator('#wires path.wire-preview').evaluate(node => {
    const point = node.getPointAtLength(node.getTotalLength());
    return { x: point.x, y: point.y };
  });
  expect(end.x).toBeCloseTo(point.x, 1);
  expect(end.y).toBeCloseTo(point.y, 1);
  expect(await state(page)).toEqual(before);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('#wires path.wire-preview')).toHaveCount(0);
  await expect(page.locator('#wires path')).toHaveCount(3);
  expect(await state(page)).toEqual(before);
  await noTechnicalAudio(page);
});

for (const area of ['stand', 'list', 'stand-label']) {
  test(`dropping a ${area} input over another card's play button detaches only the origin without playing or moving cards`, async ({ page }) => {
    const before = await state(page);
    const target = card(page, second.name).locator('.sound-card__play');
    await begin(page, area === 'stand-label' ? standLabel(page, originId) : input(page, area, originId), target);
    await move(page, await center(target));
    await page.mouse.up();
    await expect(row(page, originId)).toContainText('Unassigned');
    await expect(row(page, sharedId)).toContainText(first.name);
    await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
    const after = await state(page);
    const expected = { ...before, assignments: { ...before.assignments } };
    delete expected.assignments[originId];
    expect(after).toEqual(expected);
    await noTechnicalAudio(page);
    await page.locator('#undo').click();
    expect(await state(page)).toEqual(before);
    await page.locator('#redo').click();
    expect(await state(page)).toEqual(after);
    await page.reload();
    await expect(row(page, originId)).toContainText('Unassigned');
    expect(await state(page)).toEqual(after);
  });
}

for (const cancellation of ['Escape', 'pointercancel', 'lost pointer capture', 'window blur event', 'outside drop', 'same event']) {
  test(`${cancellation} cancels input reconnection without storage writes or discarding the redo branch`, async ({ page }) => {
    await assign(page, second.name, markerId);
    await page.locator('#undo').click();
    await expect(page.locator('#redo')).toBeEnabled();
    const before = await state(page);
    await resetObservations(page);
    const source = input(page, 'list', originId);
    const target = input(page, 'stand', emptyId);
    await begin(page, source, target);
    await move(page, await center(target));
    expect(await state(page)).toEqual(before);
    if (cancellation === 'Escape') await page.keyboard.press('Escape');
    else if (cancellation === 'pointercancel') {
      await source.evaluate(node => node.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: window.__reconnectPointer, pointerType: 'mouse' })));
    } else if (cancellation === 'lost pointer capture') {
      expect(await source.evaluate(node => node.hasPointerCapture(window.__reconnectPointer))).toBe(true);
      await source.evaluate(node => node.releasePointerCapture(window.__reconnectPointer));
      const point = await center(target);
      await page.mouse.move(point.x + 1, point.y + 1);
    } else if (cancellation === 'window blur event') {
      // Headless Chrome keeps all pages focused on bringToFront; this covers the
      // application blur handler, not the OS/browser's production of that event.
      await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      expect(await page.evaluate(() => window.__reconnectBlur)).toBe(1);
    } else if (cancellation === 'outside drop') {
      await move(page, await center(page.locator('#sound-search')));
    } else {
      await move(page, await center(input(page, 'stand', originId)));
    }
    await page.mouse.up();
    await settled(page);
    await expect(page.locator('.is-wire-target')).toHaveCount(0);
    await expect(page.locator('#wires path.wire-preview')).toHaveCount(0);
    expect(await state(page)).toEqual(before);
    expect(await page.evaluate(() => window.__reconnectWrites)).toBe(0);
    await expect(page.locator('#redo')).toBeEnabled();
    await noTechnicalAudio(page);
    await page.locator('#redo').click();
    await expect(row(page, markerId)).toContainText(second.name);
  });
}

test('simple clicks on assigned and empty inputs preserve history, and the existing new-wire gesture still assigns', async ({ page }) => {
  await assign(page, second.name, markerId);
  await page.locator('#undo').click();
  const before = await state(page);
  await resetObservations(page);
  for (const area of ['stand', 'list']) {
    await input(page, area, originId).click();
    await input(page, area, emptyId).click();
  }
  expect(await state(page)).toEqual(before);
  expect(await page.evaluate(() => window.__reconnectWrites)).toBe(0);
  await expect(page.locator('#redo')).toBeEnabled();
  await expect(page.locator('body')).not.toHaveClass(/is-connecting/);
  await noTechnicalAudio(page);
  const output = card(page).locator('.port--output');
  const target = row(page, emptyId).locator('.event-slot__label');
  await begin(page, output, target);
  await move(page, await center(target));
  await page.mouse.up();
  await expect(row(page, emptyId)).toContainText(first.name);
  await expect(row(page, originId)).toContainText(first.name);
  await expect(row(page, sharedId)).toContainText(first.name);
  await noTechnicalAudio(page);
});

test('output connection state tracks the last assignment through field detach, silence, history and reload', async ({ page }) => {
  await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
  await expect(card(page, second.name).locator('.port--output')).toHaveClass(/is-connected/);
  const source = input(page, 'list', occupiedId);
  const viewport = page.locator('#sound-viewport');
  await begin(page, source, viewport);
  const box = await viewport.boundingBox();
  await move(page, { x: box.x + box.width / 2, y: box.y + box.height - 35 });
  await page.mouse.up();
  await expect(row(page, occupiedId)).toContainText('Unassigned');
  await expect(card(page, second.name).locator('.port--output')).not.toHaveClass(/is-connected/);
  await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
  await noTechnicalAudio(page);
  await page.locator('#undo').click();
  await expect(card(page, second.name).locator('.port--output')).toHaveClass(/is-connected/);
  await page.locator('#redo').click();
  await expect(card(page, second.name).locator('.port--output')).not.toHaveClass(/is-connected/);
  await settled(page);
  await page.reload();
  await expect(card(page, second.name).locator('.port--output')).not.toHaveClass(/is-connected/);
  await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
  await row(page, originId).locator('.event-slot__silence').click();
  await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
  await row(page, sharedId).locator('.event-slot__silence').click();
  await expect(card(page).locator('.port--output')).not.toHaveClass(/is-connected/);
  await page.locator('#undo').click();
  await expect(row(page, sharedId)).toContainText(first.name);
  await expect(card(page).locator('.port--output')).toHaveClass(/is-connected/);
  await noTechnicalAudio(page);
});

for (const action of ['navigation', 'panel hide']) {
  test(`${action} cancels the pending reconnection before release without detaching the origin`, async ({ page }) => {
    await assign(page, second.name, markerId);
    await page.locator('#undo').click();
    const before = await state(page);
    await resetObservations(page);
    const source = input(page, 'list', originId);
    const target = input(page, 'stand', emptyId);
    await begin(page, source, target);
    await move(page, await center(target));
    if (action === 'navigation') await page.locator('[data-view="export"]').press('Enter');
    else await page.getByRole('button', { name: 'Hide playground', exact: true }).press('Enter');
    await expect(page.locator('#wires path.wire-preview')).toHaveCount(0);
    await page.mouse.up();
    if (action === 'navigation') await page.locator('[data-view="stand"]').press('Enter');
    expect(await state(page)).toEqual(before);
    expect(await page.evaluate(() => window.__reconnectWrites)).toBe(0);
    await expect(row(page, originId)).toContainText(first.name);
    await expect(row(page, emptyId)).toContainText('Unassigned');
    await expect(page.locator('#redo')).toBeEnabled();
    await noTechnicalAudio(page);
  });
}

test('events from another pointer cannot move, finish or cancel the captured reconnection', async ({ page }) => {
  const before = await state(page);
  const source = input(page, 'list', originId);
  const target = input(page, 'stand', emptyId);
  await begin(page, source, target);
  const destination = await center(target);
  await move(page, { x: destination.x + 20, y: destination.y + 20 });
  await expect(page.locator('#wires path.wire-preview')).toHaveCount(1);
  const preview = await page.locator('#wires path.wire-preview').getAttribute('d');
  await source.evaluate(node => {
    for (const type of ['pointermove', 'pointerup', 'pointercancel']) {
      node.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: window.__reconnectPointer + 10, pointerType: 'touch', clientX: 50, clientY: 50 }));
    }
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  await expect(page.locator('#wires path.wire-preview')).toHaveAttribute('d', preview);
  expect(await state(page)).toEqual(before);
  expect(await page.evaluate(() => window.__reconnectWrites)).toBe(0);
  await move(page, destination);
  await page.mouse.up();
  await expect(row(page, originId)).toContainText('Unassigned');
  await expect(row(page, emptyId)).toContainText(first.name);
  await expect(row(page, sharedId)).toContainText(first.name);
  await noTechnicalAudio(page);
});
