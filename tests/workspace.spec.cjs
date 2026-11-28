const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
const cards = page => page.locator('.sound-card[data-sound-id]');
const card = (page, name) => cards(page).filter({ hasText: name });
const selected = page => page.locator('.sound-card.is-selected');

function audio(name, frequency) {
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

async function open(page, files = [], { snap = true } = {}) {
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.getByRole('button', { name: 'Hide playground', exact: true }).click();
  await page.getByRole('button', { name: 'Hide events', exact: true }).click();
  if (!snap) await page.getByRole('button', { name: 'Snap cards to grid', pressed: true }).click();
  if (files.length) {
    await page.locator('#file-input').setInputFiles(files);
    await expect(cards(page)).toHaveCount(files.length);
    await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  }
}

async function positions(page) {
  return cards(page).evaluateAll(elements => Object.fromEntries(elements.map(element => [element.querySelector('.sound-card__name').textContent, {
    x: parseFloat(element.style.left), y: parseFloat(element.style.top),
    width: element.offsetWidth, height: element.offsetHeight
  }])));
}

async function selectPairWithRectangle(page, first, second) {
  const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  // Start below the cards: the top-left corner now contains the restore button.
  const start = { x: Math.max(a.x + a.width, b.x + b.width) + 8, y: Math.max(a.y + a.height, b.y + b.height) + 8 };
  const end = { x: Math.min(a.x, b.x) - 8, y: Math.min(a.y, b.y) - 8 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await expect(page.locator('.selection-box')).toBeVisible();
  await expect(selected(page)).toHaveCount(2);
  await page.mouse.up();
  await expect(page.locator('.selection-box')).toBeHidden();
  await expect(first).toHaveClass(/is-selected/);
  await expect(second).toHaveClass(/is-selected/);
}

async function startCardDrag(page, target) {
  const handle = await target.locator('.sound-card__name').boundingBox();
  const point = { x: handle.x + 24, y: handle.y + handle.height / 2 };
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  return point;
}

async function dropFiles(page, files, point, count) {
  const transfer = await page.evaluateHandle(items => {
    const data = new DataTransfer();
    for (const item of items) data.items.add(new File([new Uint8Array(item.bytes)], item.name, { type: 'audio/wav' }));
    return data;
  }, files.map(file => ({ name: file.name, bytes: [...file.buffer] })));
  try {
    await page.locator('#sound-viewport').dispatchEvent('drop', {
      dataTransfer: transfer, clientX: point.x, clientY: point.y
    });
    await expect(cards(page)).toHaveCount(count);
    await expect(page.locator('#add-files')).toBeEnabled();
    await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  } finally {
    await transfer.dispose();
  }
}

function expectNoOverlap(layout) {
  const items = Object.entries(layout);
  for (let a = 0; a < items.length; a++) {
    for (let b = a + 1; b < items.length; b++) {
      const [nameA, first] = items[a];
      const [nameB, second] = items[b];
      const overlapWidth = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
      const overlapHeight = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y);
      expect(overlapWidth <= 0 || overlapHeight <= 0, `${nameA} overlaps ${nameB}`).toBe(true);
    }
  }
}

function expectOnGrid(position) {
  for (const [axis, step] of [['x', 22.6], ['y', 18.5]]) {
    const cells = (position[axis] - 8) / step;
    expect(cells).toBeCloseTo(Math.round(cells), 5);
  }
}

test('grid snapping toggles next to wires and supports pointer, keyboard, cancel and undo', async ({ page }) => {
  await open(page, [audio('first.wav', 330)]);
  const toggle = page.getByRole('button', { name: 'Snap cards to grid', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await page.locator('#wire-toggle').evaluate(el => el.nextElementSibling.id)).toBe('snap-toggle');
  const before = await positions(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(await positions(page)).toEqual(before);
  const grid = await page.locator('#sound-canvas').evaluate(el => {
    const style = getComputedStyle(el);
    return { size: style.backgroundSize, position: style.backgroundPosition, image: style.backgroundImage };
  });
  expect(grid.size).toBe('22.6px 18.5px');
  expect(grid.position).toBe('0px 0px');
  expect(grid.image).toContain('at 8px 8px');
  expect(before['first.wav'].width / 22.6).toBeCloseTo(10, 5);
  expect(before['first.wav'].height / 18.5).toBeCloseTo(4, 5);

  let start = await startCardDrag(page, card(page, 'first.wav'));
  await page.mouse.move(start.x + 77, start.y + 83, { steps: 6 });
  await page.mouse.up();
  const snapped = (await positions(page))['first.wav'];
  expectOnGrid(snapped);
  expect(Math.abs(snapped.x - before['first.wav'].x - 77)).toBeLessThanOrEqual(11.3);
  await page.getByRole('button', { name: 'Undo action' }).click();
  expect(await positions(page)).toEqual(before);
  await page.getByRole('button', { name: 'Redo action' }).click();
  expect((await positions(page))['first.wav']).toEqual(snapped);

  await card(page, 'first.wav').locator('.sound-card__header').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const keyed = (await positions(page))['first.wav'];
  expect(keyed.x - snapped.x).toBeCloseTo(22.6, 5);
  expect(keyed.y - snapped.y).toBeCloseTo(18.5, 5);
  expectOnGrid(keyed);
  start = await startCardDrag(page, card(page, 'first.wav'));
  await page.mouse.move(start.x + 69, start.y + 55, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await positions(page))['first.wav']).toEqual(keyed);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  start = await startCardDrag(page, card(page, 'first.wav'));
  await page.mouse.move(start.x + 17, start.y + 13, { steps: 6 });
  await page.mouse.up();
  const free = (await positions(page))['first.wav'];
  expect(free.x - keyed.x).toBeCloseTo(17, 5);
  expect(free.y - keyed.y).toBeCloseTo(13, 5);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(cards(page)).toHaveCount(1);
  expect((await positions(page))['first.wav']).toEqual(free);
});

test('grid snapping anchors the grabbed card and preserves mixed group offsets at the field edge', async ({ page }) => {
  await open(page, [audio('first.wav', 330), audio('second.wav', 440)], { snap: false });
  await selectPairWithRectangle(page, card(page, 'first.wav'), card(page, 'second.wav'));
  const before = await positions(page);
  const toggle = page.getByRole('button', { name: 'Snap cards to grid', exact: true });
  await toggle.click();
  let start = await startCardDrag(page, card(page, 'second.wav'));
  await page.mouse.move(start.x + 81, start.y + 99, { steps: 6 });
  await page.mouse.up();
  const after = await positions(page);
  expectOnGrid(after['second.wav']);
  expect(after['second.wav'].x - after['first.wav'].x).toBeCloseTo(before['second.wav'].x - before['first.wav'].x, 5);
  expect(after['second.wav'].y - after['first.wav'].y).toBeCloseTo(before['second.wav'].y - before['first.wav'].y, 5);

  start = await startCardDrag(page, card(page, 'second.wav'));
  await page.mouse.move(start.x - 1200, start.y - 500, { steps: 6 });
  await page.mouse.up();
  const edge = await positions(page);
  expectOnGrid(edge['second.wav']);
  expect(edge['first.wav'].x).toBeGreaterThanOrEqual(8);
  expect(edge['first.wav'].y).toBeGreaterThanOrEqual(8);
  expect(edge['second.wav'].x - edge['first.wav'].x).toBeCloseTo(before['second.wav'].x - before['first.wav'].x, 5);
  expect(edge['second.wav'].y - edge['first.wav'].y).toBeCloseTo(before['second.wav'].y - before['first.wav'].y, 5);

  // Cancelling must restore off-grid positions, even while snapping is enabled.
  await page.getByRole('button', { name: 'Undo action' }).click();
  await page.getByRole('button', { name: 'Undo action' }).click();
  expect(await positions(page)).toEqual(before);
  start = await startCardDrag(page, card(page, 'second.wav'));
  await page.mouse.move(start.x + 55, start.y + 66, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await positions(page)).toEqual(before);
});

test('snapped imports and scrolled drops fit the dots without overlapping error cards', async ({ page }) => {
  await open(page);
  await page.locator('#file-input').setInputFiles([audio('first.wav', 330), audio('second.wav', 440), { name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid audio') }]);
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  let layout = await positions(page);
  Object.values(layout).forEach(expectOnGrid);
  expectNoOverlap(layout);
  const start = await startCardDrag(page, card(page, 'first.wav'));
  await page.mouse.move(start.x + 1900, start.y + 1500, { steps: 8 });
  await page.mouse.up();
  await page.locator('#sound-viewport').evaluate(el => { el.scrollLeft = 650; el.scrollTop = 500; });
  const viewport = await page.locator('#sound-viewport').boundingBox();
  await dropFiles(page, [audio('dropped.wav', 550)], { x: viewport.x + 200, y: viewport.y + 160 }, 4);
  layout = await positions(page);
  Object.values(layout).forEach(expectOnGrid);
  expectNoOverlap(layout);
  expect(layout['dropped.wav'].x).toBeGreaterThan(650);
  expect(layout['dropped.wav'].y).toBeGreaterThan(500);
});

test('a canvas rectangle selects cards and Ctrl clicks add or remove individual cards', async ({ page }) => {
  await open(page, [audio('first.wav', 330), audio('second.wav', 440), audio('third.wav', 550)]);
  const before = await positions(page);
  await selectPairWithRectangle(page, card(page, 'first.wav'), card(page, 'second.wav'));
  await expect(card(page, 'third.wav')).not.toHaveClass(/is-selected/);

  await card(page, 'third.wav').locator('.sound-card__name').click({ modifiers: ['Control'] });
  await expect(selected(page)).toHaveCount(3);
  await card(page, 'second.wav').locator('.sound-card__name').click({ modifiers: ['Control'] });
  await expect(selected(page)).toHaveCount(2);
  await expect(card(page, 'first.wav')).toHaveClass(/is-selected/);
  await expect(card(page, 'third.wav')).toHaveClass(/is-selected/);
  await expect(card(page, 'second.wav')).not.toHaveClass(/is-selected/);
  expect(await positions(page)).toEqual(before);

  const viewport = await page.locator('#sound-viewport').boundingBox();
  await page.mouse.click(viewport.x + 30, viewport.y + 350);
  await expect(selected(page)).toHaveCount(0);
});

test('a selected group keeps offsets, Escape restores it, and the completed move survives reload', async ({ page }) => {
  await open(page, [audio('first.wav', 330), audio('second.wav', 440), audio('third.wav', 550)], { snap: false });
  await selectPairWithRectangle(page, card(page, 'first.wav'), card(page, 'second.wav'));
  const before = await positions(page);
  let start = await startCardDrag(page, card(page, 'first.wav'));
  await page.mouse.move(start.x + 80, start.y + 170, { steps: 10 });
  await expect.poll(async () => (await positions(page))['first.wav'].y).toBeGreaterThan(before['first.wav'].y + 100);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await positions(page)).toEqual(before);
  await expect(selected(page)).toHaveCount(2);

  start = await startCardDrag(page, card(page, 'second.wav'));
  await page.mouse.move(start.x + 110, start.y + 210, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  const after = await positions(page);
  const dx = after['first.wav'].x - before['first.wav'].x;
  const dy = after['first.wav'].y - before['first.wav'].y;
  expect(dx).toBeCloseTo(110, 0);
  expect(dy).toBeCloseTo(210, 0);
  expect(after['second.wav'].x - before['second.wav'].x).toBeCloseTo(dx, 1);
  expect(after['second.wav'].y - before['second.wav'].y).toBeCloseTo(dy, 1);
  expect(after['third.wav']).toEqual(before['third.wav']);
  await expect(selected(page)).toHaveCount(2);
  await page.reload();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('#add-files')).toBeEnabled();
  expect(await positions(page)).toEqual(after);
});

test('file batches use the drop point in the scrolled field and do not cover existing cards', async ({ page }) => {
  await open(page);
  let viewport = await page.locator('#sound-viewport').boundingBox();
  const firstPoint = { x: viewport.x + 220, y: viewport.y + 160 };
  await dropFiles(page, [audio('anchor.wav', 220)], firstPoint, 1);
  const anchorBox = await card(page, 'anchor.wav').boundingBox();
  // The drop may anchor either the top-left corner or the centre of the first card.
  expect(Math.abs(anchorBox.x - firstPoint.x)).toBeLessThanOrEqual(anchorBox.width);
  expect(Math.abs(anchorBox.y - firstPoint.y)).toBeLessThanOrEqual(anchorBox.height);

  const start = await startCardDrag(page, card(page, 'anchor.wav'));
  await page.mouse.move(start.x + 2200, start.y + 1600, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.locator('#sound-viewport').evaluate(element => { element.scrollLeft = 650; element.scrollTop = 500; });
  const scroll = await page.locator('#sound-viewport').evaluate(element => ({ x: element.scrollLeft, y: element.scrollTop }));
  expect(scroll.x).toBeGreaterThan(400);
  expect(scroll.y).toBeGreaterThan(400);
  viewport = await page.locator('#sound-viewport').boundingBox();
  const point = { x: viewport.x + 380, y: viewport.y + 240 };
  const fixed = (await positions(page))['anchor.wav'];
  await dropFiles(page, [audio('batch-a.wav', 440), audio('batch-b.wav', 550)], point, 3);
  const firstBatch = await positions(page);
  const near = await card(page, 'batch-a.wav').boundingBox();
  expect(Math.abs(near.x - point.x)).toBeLessThanOrEqual(near.width);
  expect(Math.abs(near.y - point.y)).toBeLessThanOrEqual(near.height);
  expect(firstBatch['batch-a.wav'].x).toBeGreaterThan(scroll.x + 100);
  expect(firstBatch['batch-a.wav'].y).toBeGreaterThan(scroll.y + 100);
  expect(firstBatch['anchor.wav']).toEqual(fixed);
  expectNoOverlap(firstBatch);

  await dropFiles(page, [audio('batch-c.wav', 660), audio('batch-d.wav', 770)], point, 5);
  const secondBatch = await positions(page);
  for (const name of Object.keys(firstBatch)) expect(secondBatch[name]).toEqual(firstBatch[name]);
  expectNoOverlap(secondBatch);
  await page.reload();
  await expect(cards(page)).toHaveCount(5);
  await expect(page.locator('#add-files')).toBeEnabled();
  expect(await positions(page)).toEqual(secondBatch);
});

test('group movement clamps at the field edge without changing offsets and supports arrow keys', async ({ page }) => {
  await open(page, [audio('first.wav', 330), audio('second.wav', 440)], { snap: false });
  await selectPairWithRectangle(page, card(page, 'first.wav'), card(page, 'second.wav'));
  const before = await positions(page);
  const start = await startCardDrag(page, card(page, 'first.wav'));
  await page.mouse.move(start.x - 180, start.y - 180, { steps: 10 });
  await page.mouse.up();
  const edge = await positions(page);
  expect(edge['first.wav'].x).toBe(8);
  expect(edge['first.wav'].y).toBe(8);
  expect(edge['second.wav'].x - edge['first.wav'].x).toBe(before['second.wav'].x - before['first.wav'].x);
  expect(edge['second.wav'].y - edge['first.wav'].y).toBe(before['second.wav'].y - before['first.wav'].y);
  await card(page, 'second.wav').locator('.sound-card__header').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  const moved = await positions(page);
  for (const name of Object.keys(edge)) {
    expect(moved[name].x - edge[name].x).toBe(15);
    expect(moved[name].y - edge[name].y).toBe(15);
  }
  await expect(selected(page)).toHaveCount(2);
});

test('an invalid audio card uses its final error height without covering an existing card', async ({ page }) => {
  await open(page, [audio('existing.wav', 330)], { snap: false });
  await card(page, 'existing.wav').locator('.sound-card__header').focus();
  for (let step = 0; step < 8; step++) await page.keyboard.press('ArrowDown');
  const before = (await positions(page))['existing.wav'];
  const viewport = await page.locator('#sound-viewport').boundingBox();
  await dropFiles(page, [{ name: 'broken.wav', buffer: Buffer.from('invalid audio') }], { x: viewport.x + 24, y: viewport.y + 24 }, 2);
  await expect(card(page, 'broken.wav').locator('.export-error')).toBeVisible();
  const layout = await positions(page);
  expect(layout['broken.wav'].height).toBeGreaterThan(100);
  expect(layout['existing.wav']).toEqual(before);
  expectNoOverlap(layout);
  await page.reload();
  await expect(cards(page)).toHaveCount(2);
  await expect(page.locator('#add-files')).toBeEnabled();
  expect(await positions(page)).toEqual(layout);
});

test('switching to export during decoding preserves placement of error cards and the rest of a batch', async ({ page }) => {
  await open(page, [audio('existing.wav', 330)], { snap: false });
  // Leave room for the transient card, but not the taller final error card.
  // The compact play button makes the old y=144 fixture leave enough room for both.
  const drag = await startCardDrag(page, card(page, 'existing.wav'));
  await page.mouse.move(drag.x, drag.y + 116, { steps: 8 });
  await page.mouse.up();
  const before = (await positions(page))['existing.wav'];
  const viewport = await page.locator('#sound-viewport').boundingBox();
  await page.evaluate(() => {
    const decode = AudioContext.prototype.decodeAudioData;
    let hold = true;
    AudioContext.prototype.decodeAudioData = async function (...args) {
      if (hold) { hold = false; await new Promise(resolve => { window.releaseDecode = resolve; }); }
      return decode.apply(this, args);
    };
  });
  const transfer = await page.evaluateHandle(items => {
    const data = new DataTransfer();
    for (const item of items) data.items.add(new File([new Uint8Array(item.bytes)], item.name, { type: 'audio/wav' }));
    return data;
  }, [{ name: 'broken.wav', bytes: [...Buffer.from('invalid audio')] }, { name: 'next.wav', bytes: [...audio('next.wav', 440).buffer] }]);
  // DragEvent coordinates are integers, while layout bounds can have fractional pixels.
  const drop = { x: Math.trunc(viewport.x + 24), y: Math.trunc(viewport.y + 24) };
  await page.locator('#sound-viewport').dispatchEvent('drop', { dataTransfer: transfer, clientX: drop.x, clientY: drop.y });
  await transfer.dispose();
  await expect.poll(() => page.evaluate(() => typeof window.releaseDecode)).toBe('function');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.evaluate(() => window.releaseDecode());
  await expect(page.locator('#add-files')).toBeEnabled();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.getByRole('button', { name: 'Playground', exact: true }).click();
  const layout = await positions(page);
  expect(layout['existing.wav']).toEqual(before);
  expectNoOverlap(layout);
  expect(layout['next.wav'].x).toBeCloseTo(drop.x - viewport.x, 3);
  expect(layout['next.wav'].y).toBeCloseTo(drop.y - viewport.y, 3);
  await expect(card(page, 'broken.wav').locator('.export-error')).toBeVisible();
  await page.reload();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('#add-files')).toBeEnabled();
  expect(await positions(page)).toEqual(layout);
});
