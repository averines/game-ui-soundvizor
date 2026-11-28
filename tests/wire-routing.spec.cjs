const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
const menuIds = ['ui_menu_hover', 'ui_menu_click'];
const buttonIds = ['ui_button_hover', 'ui_button_click', 'ui_button_disabled_click', 'ui_back_click'];
const source = page => page.locator('.sound-card .port--output');
const standPort = (page, id) => page.locator(`#game-host .port--input[data-event="${id}"]`);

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
  return { name: 'routing.wav', mimeType: 'audio/wav', buffer };
}

async function open(page, ids, { wrapEvents = false } = {}) {
  await page.goto(appUrl);
  // Force a wrap independently of the translated label lengths.
  if (wrapEvents) await page.addStyleTag({ content: '.game-events:has([data-event="ui_button_hover"]){max-inline-size:180px}' });
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.locator('#file-input').setInputFiles(audio());
  await expect(page.locator('.sound-card')).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  for (const id of ids) {
    await source(page).press('Enter');
    await standPort(page, id).press('Enter');
    await expect(standPort(page, id)).toHaveClass(/is-connected/);
  }
  await page.locator('#game-host').evaluate(node => { node.scrollTop = 0; });
}

async function routingSnapshot(page) {
  return page.evaluate(() => {
    const center = node => {
      if (!node?.getClientRects().length) return null;
      const rect = node.getBoundingClientRect();
      const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      if (point.x < 0 || point.x > innerWidth || point.y < 0 || point.y > innerHeight) return null;
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (/(auto|scroll|hidden)/.test(style.overflow + style.overflowX + style.overflowY)) {
          const bounds = parent.getBoundingClientRect();
          if (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) return null;
        }
      }
      return point;
    };
    const host = document.querySelector('#game-host').getBoundingClientRect();
    const sounds = document.querySelector('#sound-viewport').getBoundingClientRect();
    const clip = document.querySelector('#stand-wire-clip');
    const labels = [...document.querySelectorAll('#game-host .game-event > span')].filter(center).map(node => {
      const rect = node.getBoundingClientRect();
      return { text: node.textContent, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    const inputs = [...document.querySelectorAll('.port--input[data-event]')].flatMap(node => {
      const point = center(node);
      return point ? [{ ...point, id: node.dataset.event, area: node.closest('#game-host') ? 'stand' : 'list' }] : [];
    });
    return {
      from: center(document.querySelector('.sound-card .port--output')),
      gate: host.right + 6,
      domains: [host, sounds].map(rect => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })),
      clip: clip ? { units: clip.getAttribute('clipPathUnits'), rects: [...clip.querySelectorAll('rect')].map(rect => ({
        x: Number(rect.getAttribute('x')), y: Number(rect.getAttribute('y')),
        width: Number(rect.getAttribute('width')), height: Number(rect.getAttribute('height'))
      })) } : null,
      labels,
      paths: [...document.querySelectorAll('#wires path:not(.wire-preview)')].map(node => {
        const d = node.getAttribute('d');
        const values = d.match(/-?\d+(?:\.\d+)?/g).map(Number);
        const end = { x: values.at(-2), y: values.at(-1) };
        const closest = inputs.toSorted((a, b) => Math.hypot(a.x - end.x, a.y - end.y) - Math.hypot(b.x - end.x, b.y - end.y))[0];
        return { d, values, commands: d.match(/[A-Za-z]/g), clip: node.getAttribute('clip-path'), input: closest };
      })
    };
  });
}

// Liang–Barsky clipping tests line segments against the text rectangle, including
// half the visible stroke width. The test observes layout rather than CSS values.
function crossesLabel(from, to, rect) {
  const left = rect.left - 0.85, right = rect.right + 0.85;
  const top = rect.top - 0.85, bottom = rect.bottom + 0.85;
  const dx = to.x - from.x, dy = to.y - from.y;
  let lower = 0, upper = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [from.x - left, right - from.x, from.y - top, bottom - from.y];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) { if (q[i] < 0) return false; }
    else {
      const ratio = q[i] / p[i];
      if (p[i] < 0) lower = Math.max(lower, ratio);
      else upper = Math.min(upper, ratio);
      if (lower > upper) return false;
    }
  }
  return true;
}

async function expectRouting(page, ids, area = 'stand') {
  await expect(page.locator('#wires path:not(.wire-preview)')).toHaveCount(ids.length);
  await expect(async () => {
    const snapshot = await routingSnapshot(page);
    expect(snapshot.from).not.toBeNull();
    expect(snapshot.paths.map(wire => wire.input?.id).sort()).toEqual([...ids].sort());
    for (const wire of snapshot.paths) {
      const { values: v, input } = wire;
      expect(input.area).toBe(area);
      expect(v[0]).toBeCloseTo(snapshot.from.x, 1);
      expect(v[1]).toBeCloseTo(snapshot.from.y, 1);
      expect(v.at(-2)).toBeCloseTo(input.x, 1);
      expect(v.at(-1)).toBeCloseTo(input.y, 1);
      if (area === 'list') { expect(wire.commands).toEqual(['M', 'C']); expect(wire.clip).toBeNull(); continue; }
      expect(wire.commands).toEqual(['M', 'C', 'L', 'L']);
      expect(wire.clip).toBe('url(#stand-wire-clip)');
      for (const x of [v[0], v[2], v[4], v[6]]) expect(x).toBeGreaterThanOrEqual(snapshot.gate - 0.8);
      const bend = { x: v[6], y: v[7] }, rail = { x: v[8], y: v[9] }, end = { x: v[10], y: v[11] };
      expect(rail.y).toBeCloseTo(bend.y, 1);
      const collisions = snapshot.labels.filter(label => crossesLabel(bend, rail, label) || crossesLabel(rail, end, label));
      expect(collisions, `wire to ${input.id} crosses event text`).toEqual([]);
    }
    if (area === 'stand') {
      expect(snapshot.clip.units).toBe('userSpaceOnUse');
      expect(snapshot.clip.rects).toHaveLength(3);
      for (const domain of snapshot.domains) {
        expect(snapshot.clip.rects.some(rect => Object.keys(domain).every(key => Math.abs(rect[key] - domain[key]) < 0.8))).toBe(true);
      }
      for (const wire of snapshot.paths) {
        const gatePoint = { x: wire.values[6], y: wire.values[7] };
        expect(snapshot.clip.rects.some(rect => gatePoint.x >= rect.x && gatePoint.x <= rect.x + rect.width && gatePoint.y >= rect.y && gatePoint.y <= rect.y + rect.height)).toBe(true);
      }
    }
  }).toPass({ timeout: 10000 });
  return routingSnapshot(page);
}

test('two events in one stand row receive separate rails below text and curves stay outside the stand', async ({ page }) => {
  await open(page, menuIds);
  const snapshot = await expectRouting(page, menuIds);
  expect(snapshot.paths[0].input.y).toBeCloseTo(snapshot.paths[1].input.y, 0);
  expect(Math.abs(snapshot.paths[0].values[7] - snapshot.paths[1].values[7])).toBeGreaterThanOrEqual(2.5);
});

test('events wrapping across multiple stand rows keep every straight wire segment clear of labels', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1050 });
  await open(page, buttonIds, { wrapEvents: true });
  const snapshot = await expectRouting(page, buttonIds);
  const rows = new Set(snapshot.paths.map(wire => Math.round(wire.input.y)));
  expect(rows.size).toBeGreaterThan(1);
});

test('routing and endpoint counts survive resize, scrolling and panel fallback without changing assignments', async ({ page }) => {
  const ids = [...buttonIds, ...menuIds];
  await open(page, ids);
  await expectRouting(page, ids);
  const assignments = await page.evaluate(async () => (await SFXMedia.createStore().load()).assignments);
  await page.setViewportSize({ width: 1280, height: 1050 });
  await expectRouting(page, ids);
  await page.locator('#game-host').evaluate(node => { node.scrollTop = 35; });
  await expectRouting(page, ids);
  await page.getByRole('button', { name: 'Hide events', exact: true }).click();
  await expectRouting(page, ids);
  await page.getByRole('button', { name: 'Hide playground', exact: true }).click();
  await expect(page.locator('#wires path')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show events', exact: true }).click();
  await expectRouting(page, ids, 'list');
  await page.getByRole('button', { name: 'Show playground', exact: true }).click();
  await expectRouting(page, ids);
  expect(await page.evaluate(async () => (await SFXMedia.createStore().load()).assignments)).toEqual(assignments);
});
