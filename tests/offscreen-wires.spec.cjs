const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
const successWire = page => page.locator('#wires path[data-event="ui_notification_success"]');

async function open(page) {
  await page.setViewportSize({ width: 1500, height: 650 });
  await page.addInitScript(observeEvents);
  await page.goto(appUrl);
  await expect(page.locator('#try-sample')).toBeEnabled();
  await page.locator('#try-sample').click();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

async function expectEndpoint(wire, port) {
  await expect.poll(async () => {
    const values = (await wire.getAttribute('d')).match(/-?\d+(?:\.\d+)?/g).map(Number);
    const box = await port.boundingBox();
    return Math.max(Math.abs(values.at(-2) - box.x - box.width / 2), Math.abs(values.at(-1) - box.y - box.height / 2));
  }).toBeLessThan(.8);
}

test('a hidden demo event keeps a clipped wire to its actual position without extra controls', async ({ page }) => {
  await open(page);
  const port = page.locator('#game-host .port[data-event="ui_notification_success"]');
  await expect(successWire(page)).toHaveClass(/wire-offscreen/);
  await expect(successWire(page)).toHaveAttribute('clip-path', 'url(#stand-wire-clip)');
  await expectEndpoint(successWire(page), port);
  await expect(page.locator('.wire-endpoint, #wire-endpoints')).toHaveCount(0);
  await expect(page.locator('#wires path')).toHaveCount(7);
  const state = await page.evaluate(async () => (await SFXMedia.createStore().load()).assignments);
  await page.locator('#game-host').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(successWire(page)).not.toHaveClass(/wire-offscreen/);
  await expectEndpoint(successWire(page), port);
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
  expect(await page.evaluate(async () => (await SFXMedia.createStore().load()).assignments)).toEqual(state);
});

test('hidden playground falls back to the clipped Events wire and wire visibility still works', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Hide playground', exact: true }).click();
  await expect(successWire(page)).toHaveClass(/wire-offscreen/);
  await expect(successWire(page)).toHaveAttribute('clip-path', 'url(#list-wire-clip)');
  await expectEndpoint(successWire(page), page.locator('#slot-list .port[data-event="ui_notification_success"]'));
  const clip = await page.locator('#list-wire-clip rect').evaluateAll(els => els.map(el => ({ x: Number(el.getAttribute('x')), y: Number(el.getAttribute('y')), width: Number(el.getAttribute('width')), height: Number(el.getAttribute('height')) })));
  const header = await page.locator('.app-header').boundingBox();
  expect(clip).toHaveLength(2);
  clip.forEach(rect => expect(rect.y).toBeGreaterThanOrEqual(header.y + header.height));
  await page.getByRole('button', { name: 'Wires', exact: true }).click();
  await expect(page.locator('#wires path')).toHaveCount(0);
  await page.getByRole('button', { name: 'Wires', exact: true }).click();
  await expect(successWire(page)).toHaveClass(/wire-offscreen/);
  await page.locator('#slot-list').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(successWire(page)).not.toHaveClass(/wire-offscreen/);
  await page.getByRole('button', { name: 'Hide events', exact: true }).click();
  await expect(page.locator('#wires path')).toHaveCount(0);
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
});

test('connections above view retain real coordinates and become ordinary wires after resize', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Hide events', exact: true }).click();
  await page.locator('#game-host').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator('#wires .wire-offscreen')).toHaveCount(6);
  const wire = page.locator('#wires path[data-event="ui_start_click"]');
  const port = page.locator('#game-host .port[data-event="ui_start_click"]');
  await expectEndpoint(wire, port);
  const bounds = await port.boundingBox();
  const host = await page.locator('#game-host').boundingBox();
  expect(bounds.y).toBeLessThan(host.y);
  await page.setViewportSize({ width: 1280, height: 650 });
  await expectEndpoint(wire, port);
  await page.setViewportSize({ width: 1500, height: 1800 });
  await expect(page.locator('#wires .wire-offscreen')).toHaveCount(0);
  await expect(page.locator('#wires path')).toHaveCount(7);
});

test('offscreen source cards and clearing assignments leave no orphan wires', async ({ page }) => {
  await open(page);
  await expect(successWire(page)).toHaveClass(/wire-offscreen/);
  await page.locator('#sound-canvas').evaluate(el => { el.style.height = '2400px'; });
  await page.locator('#sound-viewport').evaluate(el => { el.scrollTop = 300; });
  await expect(page.locator('#wires path')).toHaveCount(0);
  await page.locator('#sound-viewport').evaluate(el => { el.scrollTop = 0; });
  await expect(successWire(page)).toHaveClass(/wire-offscreen/);
  await page.locator('#clear-sounds').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clear all', exact: true }).click();
  await expect(page.locator('.sound-card')).toHaveCount(0);
  await expect(page.locator('#wires path')).toHaveCount(0);
  await expect(page.locator('.wire-endpoint, #wire-endpoints')).toHaveCount(0);
});
