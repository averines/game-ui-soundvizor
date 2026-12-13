const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
const menuIds = ['ui_menu_hover', 'ui_menu_click'];
const buttonIds = ['ui_button_hover', 'ui_button_click', 'ui_button_disabled_click', 'ui_button_attention', 'ui_back_click'];
const source = page => page.locator('.sound-card .port--output');
const standPort = (page, id) => page.locator(`#game-host .port--input[data-event="${id}"]`);
const listPort = (page, id) => page.locator(`#slot-list .port--input[data-event="${id}"]`);

function audio(name = 'routing.wav', period = 8) {
  const samples = 2646;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(22050, 24); buffer.writeUInt32LE(44100, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin(i / period) * 8000), 44 + i * 2);
  return { name, mimeType: 'audio/wav', buffer };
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
      if (area === 'list') { expect(wire.clip).toBeNull(); continue; }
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
  await listPort(page, 'ui_menu_click').evaluate(port => port.scrollIntoView({ block: 'nearest' }));
  await expectRouting(page, ids, 'list');
  await page.getByRole('button', { name: 'Show playground', exact: true }).click();
  await expectRouting(page, ids);
  expect(await page.evaluate(async () => (await SFXMedia.createStore().load()).assignments)).toEqual(assignments);
});

test('Events wires share a long approach, split beside the panel, and keep sounds on separate tracks', async ({ page }) => {
  const first = ['ui_start_hover', 'ui_menu_hover', 'ui_button_hover'];
  const second = ['ui_start_click', 'ui_menu_click', 'ui_button_click'];
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.getByRole('button', { name: 'Hide playground', exact: true }).click();
  await page.locator('#file-input').setInputFiles([audio(), audio('alternate.wav', 12)]);
  await expect(source(page)).toHaveCount(2);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');

  const field = await page.locator('#sound-viewport').boundingBox();
  async function moveCard(index, left, top) {
    const header = page.locator('.sound-card__header').nth(index);
    const box = await header.boundingBox();
    await page.mouse.move(box.x + 30, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(field.x + left + 40, field.y + top + 20, { steps: 10 });
    await page.mouse.up();
  }
  await moveCard(0, 40, 390);
  await moveCard(1, 420, 390);
  for (const [index, ids] of [first, second].entries()) {
    for (const id of ids) {
      await source(page).nth(index).press('Enter');
      await listPort(page, id).press('Enter');
      await expect(listPort(page, id)).toHaveClass(/is-connected/);
    }
  }
  await page.locator('#slot-list').evaluate(list => { list.scrollTop = 0; });
  const wires = page.locator('#wires path[data-event]');
  await expect(wires).toHaveCount(6);

  async function expectTracks() {
    await expect(async () => {
      const routes = await wires.evaluateAll((paths, firstIds) => {
        const [left, right] = Array.from(document.querySelectorAll('.sound-card'), card => {
          const output = card.querySelector('.port--output').getBoundingClientRect();
          return { bounds: card.getBoundingClientRect(), x: output.x + output.width / 2, y: output.y + output.height / 2 };
        });
        return paths.map(wire => {
          const id = wire.dataset.event;
          const fromLeft = firstIds.includes(id);
          const output = fromLeft ? left : right;
          const length = wire.getTotalLength();
          const points = Array.from({ length: Math.ceil(length) + 1 }, (_, step) => {
            const point = wire.getPointAtLength(Math.min(length, step));
            return { x: point.x, y: point.y };
          });
          const start = points[0], end = points.at(-1);
          const input = document.querySelector(`#slot-list [data-event="${id}"].port`).getBoundingClientRect();
          const levels = [.25, .6].map(ratio => points.find(point => point.x >= right.x + (end.x - right.x) * ratio).y);
          const track = points.find((point, index) => index > 20 && point.x > end.x - 150 &&
            Math.abs(point.x - points[index - 20].x) < .05 && Math.abs(point.y - points[index - 20].y) > 18);
          const { left: minX, right: maxX, top, bottom } = right.bounds;
          const crossesCard = fromLeft && points.some(({ x, y }) => x > minX && x < maxX && y > top && y < bottom);
          return { id, start, end, output: { x: output.x, y: output.y }, input: { x: input.x + input.width / 2, y: input.y + input.height / 2 }, levels, track, crossesCard };
        });
      }, first);
      const tracks = [first, second].map(ids => {
        const bundle = routes.filter(route => ids.includes(route.id));
        expect(bundle).toHaveLength(3);
        for (const route of bundle) {
          expect(route.start.x).toBeCloseTo(route.output.x, 1);
          expect(route.start.y).toBeCloseTo(route.output.y, 1);
          expect(route.end.x).toBeCloseTo(route.input.x, 1);
          expect(route.end.y).toBeCloseTo(route.input.y, 1);
          expect(route.levels).toEqual(bundle[0].levels);
          expect(route.crossesCard).toBe(false);
          expect(route.track).toBeDefined();
          expect(route.track.x).toBeCloseTo(bundle[0].track.x, 1);
        }
        return bundle[0];
      });
      expect(Math.abs(tracks[0].track.x - tracks[1].track.x)).toBeGreaterThanOrEqual(8);
      expect(Math.abs(tracks[0].levels[0] - tracks[1].levels[0])).toBeGreaterThanOrEqual(6);
    }).toPass({ timeout: 2500 });
  }

  await expectTracks();
  const before = await source(page).nth(1).boundingBox();
  await moveCard(1, 420, 500);
  expect((await source(page).nth(1).boundingBox()).y).toBeGreaterThan(before.y + 80);
  await expectTracks();
});

test('ordinary wires are opaque and use darker colors in Events and Playground', async ({ page }) => {
  await page.goto(appUrl);
  await page.locator('#try-sample').click();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');

  const hoverSound = page.getByRole('heading', { name: 'Sample hover.wav', exact: true });
  const clickSound = page.getByRole('heading', { name: 'Sample click.wav', exact: true });
  for (const [sound, id] of [[hoverSound, 'ui_start_hover'], [clickSound, 'ui_start_click']]) {
    const card = page.locator('.sound-card').filter({ has: sound });
    await card.locator('.port--output').press('Enter');
    await listPort(page, id).press('Enter');
  }
  const listWire = id => page.locator('#wires > .wire-bundle').filter({ has: page.locator(`path[data-event="${id}"]`) });
  const standWire = id => page.locator(`#wires > path[data-event="${id}"]`);
  const hoverWires = [listWire('ui_start_hover'), standWire('ui_button_hover')];
  const clickWires = [listWire('ui_start_click'), standWire('ui_button_click')];
  const branches = (wires, eventId) => [wires[0].locator(`path[data-event="${eventId}"]`), wires[1]];
  const hoverPaths = branches(hoverWires, 'ui_start_hover');
  const clickPaths = branches(clickWires, 'ui_start_click');
  const expectStroke = async (paths, stroke) => {
    for (const path of paths) await expect(path).toHaveCSS('stroke', stroke);
  };

  await page.locator('#sound-canvas').click();
  for (const wire of [...hoverWires, ...clickWires, ...hoverPaths, ...clickPaths]) await expect(wire).toHaveCSS('opacity', '1');
  await expectStroke(hoverPaths, 'rgb(38, 57, 62)');
  await expectStroke(clickPaths, 'rgb(53, 47, 65)');

  await hoverSound.click();
  await expectStroke(hoverPaths, 'rgb(119, 194, 206)');
  await expectStroke(clickPaths, 'color(srgb 0.164706 0.147059 0.201961)');
  for (const wire of clickWires) await expect(wire).toHaveCSS('opacity', '1');

  await clickSound.click({ modifiers: ['ControlOrMeta'] });
  await expectStroke(hoverPaths, 'rgb(119, 194, 206)');
  await expectStroke(clickPaths, 'rgb(177, 157, 217)');
  await expect(standWire('ui_notification_success')).toHaveCSS('opacity', '1');

  await page.locator('#sound-canvas').click();
  await expectStroke(hoverPaths, 'rgb(38, 57, 62)');
  await expectStroke(clickPaths, 'rgb(53, 47, 65)');
});

test('Unused dims cards and their wires without highlighting matches or showing wires through cards', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await page.locator('#file-input').setInputFiles([audio('wired.wav', 8), audio('cover.wav', 10), audio('unused.wav', 12)]);
  const card = name => page.locator('.sound-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const wired = card('wired.wav');
  const cover = card('cover.wav');
  const unusedCard = card('unused.wav');
  for (const [sound, target] of [[wired, standPort(page, 'ui_start_click')], [wired, listPort(page, 'ui_start_hover')], [cover, listPort(page, 'ui_start_transition')]]) {
    await sound.locator('.port--output').press('Enter');
    await target.press('Enter');
    await expect(target).toHaveClass(/is-connected/);
  }

  await wired.evaluate(node => {
    const field = node.closest('.sound-viewport');
    node.style.left = `${field.clientWidth - node.offsetWidth - 35}px`;
    node.style.top = '190px';
    window.dispatchEvent(new Event('resize'));
  });
  const standWire = page.locator('#wires > path[data-event="ui_start_click"]');
  const listWire = page.locator('#wires > .wire-bundle').filter({ has: page.locator('path[data-event="ui_start_hover"]') });
  await expect(standWire).toBeAttached();
  const { covered, visible } = await cover.evaluate(async node => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const field = node.closest('.sound-viewport');
    const bounds = field.getBoundingClientRect();
    const route = document.querySelector('#wires > path[data-event="ui_start_click"]');
    const targetX = (route.getPointAtLength(0).x + bounds.left) / 2;
    const standX = document.querySelector('#game-host').getBoundingClientRect().right - 12;
    const clip = ({ x, y }) => ({ x: Math.round(x) - 5, y: Math.round(y) - 5, width: 10, height: 10 });
    let covered;
    for (let distance = 0; distance < route.getTotalLength(); distance++) {
      const point = route.getPointAtLength(distance);
      if (!covered && point.x <= targetX) {
        covered = clip(point);
        node.style.left = `${point.x - bounds.left + field.scrollLeft - node.offsetWidth / 2}px`;
        node.style.top = `${point.y - bounds.top + field.scrollTop - node.offsetHeight / 2}px`;
      }
      if (covered && point.x <= standX) {
        window.dispatchEvent(new Event('resize'));
        return { covered, visible: clip(point) };
      }
    }
    throw new Error('The Playground wire did not cross the sound field.');
  });

  const filters = page.getByRole('group', { name: 'Sound filter' });
  await filters.getByText('Unused', { exact: true }).click();
  await expect(unusedCard).not.toHaveClass(/is-search-match/);
  await expect(unusedCard).toHaveCSS('outline-style', 'none');
  await expect(cover).toHaveCSS('opacity', '0.16');
  for (const wire of [standWire, listWire]) await expect(wire).toHaveCSS('opacity', '0.16');

  const wires = page.locator('#wires');
  const masked = await page.screenshot({ clip: covered });
  const exposed = await page.screenshot({ clip: visible });
  await wires.evaluate(svg => { svg.style.visibility = 'hidden'; });
  expect(await page.screenshot({ clip: covered })).toEqual(masked);
  expect(await page.screenshot({ clip: visible })).not.toEqual(exposed);
  await wires.evaluate(svg => { svg.style.visibility = ''; svg.style.mask = 'none'; });
  expect(await page.screenshot({ clip: covered })).not.toEqual(masked);
  await wires.evaluate(svg => { svg.style.mask = ''; });

  await unusedCard.getByRole('heading').click();
  await expect(unusedCard).toHaveCSS('outline-style', 'solid');
  for (const wire of [standWire, listWire]) await expect(wire).toHaveCSS('opacity', '0.16');
  await wired.getByRole('heading').click();
  await expect(wired).toHaveClass(/is-selected/);
  for (const wire of [standWire, listWire]) await expect(wire).toHaveCSS('opacity', '0.16');

  await filters.getByText('All', { exact: true }).click();
  await expect(cover).toHaveCSS('opacity', '1');
  for (const wire of [standWire, listWire]) await expect(wire).toHaveCSS('opacity', '1');
});
