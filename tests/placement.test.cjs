const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/placement.js'), 'utf8'), context);
const { findPosition } = context.SFXPlacement;
const position = options => ({ ...findPosition(options) });
const overlaps = (a, b, gap = 16) => a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
  && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;

test('an empty field preserves the actual drop position, including scrolled content coordinates', () => {
  assert.deepEqual(position({ origin: { x: 320, y: 780 }, viewportWidth: 1000 }), { x: 320, y: 780 });
  assert.deepEqual(position({ origin: { x: 525, y: 1350 }, viewportWidth: 1000 }), { x: 525, y: 1350 });
});

test('drop points near field edges remain inside the available horizontal space', () => {
  assert.deepEqual(position({ origin: { x: 990, y: -20 }, viewportWidth: 1000 }), { x: 766, y: 8 });
  assert.deepEqual(position({ origin: { x: -20, y: 20000 }, viewportWidth: 10000 }), { x: 8, y: 15000 });
  assert.deepEqual(position({ origin: { x: 20000, y: 24 }, viewportWidth: 10000 }), { x: 5000, y: 24 });
  assert.deepEqual(position({ origin: { x: 20, y: 24 }, viewportWidth: 100 }), { x: 8, y: 24 });
});

test('a new batch fills free columns then rows without moving the existing cards', () => {
  const occupied = [{ x: 24, y: 24, width: 226, height: 100 }];
  const original = JSON.stringify(occupied[0]);
  const options = { origin: { x: 24, y: 24 }, viewportWidth: 800, occupied };
  const second = position(options);
  assert.deepEqual(second, { x: 274, y: 24 });
  occupied.push({ ...second, width: 226, height: 100 });
  const third = position(options);
  assert.deepEqual(third, { x: 524, y: 24 });
  occupied.push({ ...third, width: 226, height: 100 });
  const fourth = position(options);
  assert.equal(fourth.y, 146);
  assert.equal(JSON.stringify(occupied[0]), original);
  assert.ok(occupied.every(rect => !overlaps({ ...fourth, width: 226, height: 100 }, rect)));
});

test('collision checks honor actual card dimensions and a sixteen-pixel gap', () => {
  const occupied = Object.freeze([
    Object.freeze({ x: 310, y: 600, width: 390, height: 260 }),
    Object.freeze({ x: 8, y: 478, width: 226, height: 100 })
  ]);
  const result = position({ origin: { x: 300, y: 600 }, viewportWidth: 1000, occupied });
  assert.ok(occupied.every(rect => !overlaps({ ...result, width: 226, height: 100 }, rect)));
  assert.deepEqual(position({ origin: { x: 250, y: 24 }, viewportWidth: 1000,
    occupied: [{ x: 8, y: 24, width: 226, height: 100 }] }), { x: 250, y: 24 });
});

test('placement searches upward when the last row is occupied', () => {
  const occupied = [{ x: 8, y: 15000, width: 1000, height: 100 }];
  const result = position({ origin: { x: 24, y: 15000 }, viewportWidth: 500, occupied });
  assert.equal(result.y, 14878);
  assert.ok(!overlaps({ ...result, width: 226, height: 100 }, occupied[0]));
});

test('large sequential batches remain deterministic and do not overlap', () => {
  const occupied = [];
  const options = { origin: { x: 24, y: 24 }, viewportWidth: 1000, occupied };
  for (let index = 0; index < 350; index++) {
    const result = position(options);
    assert.deepEqual(position(options), result);
    const card = { ...result, width: 226, height: 100 };
    assert.ok(occupied.every(rect => !overlaps(card, rect)), `card ${index} overlaps an existing card`);
    assert.ok(result.x >= 8 && result.x <= 766 && result.y >= 8 && result.y <= 15000);
    occupied.push(card);
  }
});

test('invalid coordinates use safe defaults and a full field fails without overlapping', () => {
  assert.deepEqual(position({ origin: { x: NaN, y: Infinity }, viewportWidth: NaN }), { x: 24, y: 24 });
  assert.throws(() => findPosition({ origin: { x: 24, y: 24 }, viewportWidth: 1000,
    occupied: [{ x: -100, y: -100, width: 10000, height: 20000 }] }), { name: 'RangeError' });
});

test('grid placement respects dots, gaps, viewport edges and tall error cards', () => {
  const grid = { x: 22.6, y: 18.5, origin: 8 };
  const occupied = [];
  for (let index = 0; index < 20; index++) {
    const width = 226, height = index % 3 ? 74 : 160;
    const result = position({ origin: { x: 525, y: 1350 }, viewportWidth: 800, width, height, grid, occupied });
    for (const axis of ['x', 'y']) {
      const cells = (result[axis] - grid.origin) / grid[axis];
      assert.ok(Math.abs(cells - Math.round(cells)) < 1e-8);
    }
    assert.ok(result.x >= 8 && result.x + width + 8 <= 800);
    assert.ok(occupied.every(rect => !overlaps({ ...result, width, height }, rect)));
    occupied.push({ ...result, width, height });
  }
  const edge = position({ origin: { x: 20000, y: 20000 }, viewportWidth: 10000, grid });
  assert.ok(edge.x <= 5000 && edge.y <= 15000);
  assert.equal(position({ origin: { x: 0, y: 0 }, viewportWidth: 100, grid }).x, 8);
});

test('snapping stays on the lattice inside group bounds without reversing keyboard steps', () => {
  const snap = (value, options = {}) => context.SFXPlacement.snapCoordinate(value, { step: 22.6, origin: 8, ...options });
  assert.equal(snap(59), 53.2);
  assert.equal(snap(-100), 8);
  assert.equal(snap(5000, { max: 5000 }), 4980);
  assert.equal(snap(56, { min: 40, max: 70 }), 53.2);
  assert.equal(snap(76, { min: 60, max: 70 }), 70);
  assert.equal(snap(53.2 + 22.6), 75.8);
  assert.equal(snap(53.2 - 22.6), 30.6);
});
