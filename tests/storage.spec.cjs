const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;

function fixtureWav() {
  const samples = 2646;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(22050, 24); bytes.writeUInt32LE(44100, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) bytes.writeInt16LE(Math.round(Math.sin(index / 8) * 8000), 44 + index * 2);
  return bytes;
}

const bytes = fixtureWav();
const audioFile = (name = 'fixture.wav') => ({ name, mimeType: 'audio/wav', buffer: bytes });
const cards = page => page.locator('.sound-card[data-sound-id]');
const slot = (page, eventId) => page.locator(`#slot-list .event-slot[data-event="${eventId}"]`);

// Every test uses Playwright's isolated, disposable browser context; no user profile is opened.
async function open(page) {
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await expect(page.locator('body')).not.toHaveAttribute('data-save-state', 'loading');
  await expect(page.locator('#slot-list .event-slot')).toHaveCount(29);
}

async function workspace(page, operation = 'read', value) {
  return page.evaluate(({ operation, value }) => new Promise((resolve, reject) => {
    const request = indexedDB.open('sfx-placer', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('workspace', operation === 'write' ? 'readwrite' : 'readonly');
      const objectStore = transaction.objectStore('workspace');
      const record = operation === 'write' ? objectStore.put(value, 'current') : objectStore.get('current');
      transaction.oncomplete = () => { db.close(); resolve(record.result); };
      transaction.onabort = transaction.onerror = () => { db.close(); reject(transaction.error || record.error); };
    };
  }), { operation, value });
}

async function connect(page, eventId) {
  await cards(page).first().locator('.port--output').press('Enter');
  await page.locator(`#slot-list .port--input[data-event="${eventId}"]`).press('Enter');
  await expect(slot(page, eventId)).toContainText('fixture.wav');
}

test('workspace toggles persist across reloads even when the project has no sounds', async ({ page }) => {
  await open(page);
  const wires = page.getByRole('button', { name: 'Wires', exact: true });
  const snap = page.getByRole('button', { name: 'Snap cards to grid', exact: true });
  const body = page.locator('body');

  await expect(wires).toHaveAttribute('aria-pressed', 'true');
  await wires.click();
  await expect(body).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(wires).toHaveAttribute('aria-pressed', 'false');
  await expect(body).toHaveClass(/wires-hidden/);
  await expect(snap).toHaveAttribute('aria-pressed', 'true');

  await wires.click();
  await snap.click();
  await expect(body).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(wires).toHaveAttribute('aria-pressed', 'true');
  await expect(body).not.toHaveClass(/wires-hidden/);
  await expect(snap).toHaveAttribute('aria-pressed', 'false');

  await snap.click();
  await expect(body).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(snap).toHaveAttribute('aria-pressed', 'true');
});

test('older saved workspaces use their previous toggle defaults', async ({ page }) => {
  await open(page);
  const legacy = { schemaVersion: 1, sounds: [], assignments: {}, overrides: {} };
  await workspace(page, 'write', legacy);
  await page.reload();
  await expect(page.locator('#add-files')).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Wires', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Snap cards to grid', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(await workspace(page)).toEqual(legacy);
});

test('corrupt saved schema is reported and remains untouched while imports work in memory', async ({ page }) => {
  await open(page);
  const corrupt = { schemaVersion: 987, sounds: [], assignments: {}, overrides: {}, marker: 'preserve-this-corrupt-fixture' };
  await workspace(page, 'write', corrupt);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'unavailable');
  await expect(page.locator('#toast')).toContainText(/corrupted|unsupported/);
  await expect(page.locator('#toast')).toContainText('has not been overwritten');

  await page.locator('#file-input').setInputFiles(audioFile());
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).not.toHaveClass(/is-missing/);
  await expect(cards(page).first().getByRole('button', { name: 'Preview fixture.wav', exact: true })).toBeEnabled();
  await connect(page, 'ui_start_click');
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'unavailable');
  expect(await workspace(page)).toEqual(corrupt);
});

test('unavailable IndexedDB leaves a usable in-memory workspace without claiming a save', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
    window.__audioStarts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) { window.__audioStarts++; return start.apply(this, args); };
  });
  await open(page);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'unavailable');
  await expect(page.locator('#toast')).toContainText('IndexedDB storage is unavailable');
  await page.locator('#file-input').setInputFiles(audioFile());
  await expect(cards(page)).toHaveCount(1);
  await connect(page, 'ui_start_click');
  await page.getByRole('button', { name: /Boot screen action/ }).click();
  await expect.poll(() => page.evaluate(() => window.__audioStarts)).toBe(1);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'unavailable');
  await page.locator('[data-view="export"]').click();
  await expect(page.locator('tr[data-event="ui_start_click"]')).toContainText('fixture.wav');
  await expect(page.locator('#export-zip')).toBeEnabled();
});

test('quota failure retains imported cards and assignments and reports that saving failed', async ({ page }) => {
  await page.addInitScript(() => {
    window.__quotaFailures = 0;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'workspace' && key === 'current') {
        window.__quotaFailures++;
        throw new DOMException('Test quota exhausted', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
  await open(page);
  await page.locator('#file-input').setInputFiles(audioFile());
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'error');
  await expect.poll(() => page.evaluate(() => window.__quotaFailures)).toBeGreaterThan(0);
  await connect(page, 'ui_start_click');
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(1);
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'error');
  await expect.poll(() => page.evaluate(() => window.__quotaFailures)).toBeGreaterThanOrEqual(2);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'error');
  expect(await workspace(page)).toBeUndefined();
});

test('choosing a replacement for a missing Blob preserves links and restores playback and exact exported bytes', async ({ page }) => {
  await page.addInitScript(() => {
    window.__audioDurations = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) { window.__audioDurations.push(this.buffer?.duration); return start.apply(this, args); };
  });
  await open(page);
  const assignments = { ui_start_click: 'missing-fixture', ui_menu_click: 'missing-fixture' };
  await workspace(page, 'write', {
    schemaVersion: 1,
    sounds: [{ id: 'missing-fixture', name: 'missing.wav', position: { x: 24, y: 24 }, duration: 0.12, peaks: [0.2, 0.7], blob: null }],
    assignments,
    overrides: { ui_start_click: 'RecoveredStart' }
  });
  await page.reload();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toHaveClass(/is-missing/);
  await expect(cards(page).first().locator('.port--output')).toBeDisabled();
  await expect(slot(page, 'ui_start_click')).toContainText('Unavailable');
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(2);
  expect(await page.evaluate(() => window.__audioDurations)).toEqual([]);

  const chooserPromise = page.waitForEvent('filechooser');
  await cards(page).first().getByRole('button', { name: 'Restore missing.wav', exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles(audioFile('recovered.wav'));
  const recovered = page.locator('.sound-card[data-sound-id="missing-fixture"]');
  await expect(recovered).not.toHaveClass(/is-missing/);
  await expect(recovered.locator('.port--output')).toBeEnabled();
  await expect(cards(page)).toHaveCount(1);
  await expect(slot(page, 'ui_start_click')).toContainText('recovered.wav');
  await expect(slot(page, 'ui_menu_click')).toContainText('recovered.wav');
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  expect((await workspace(page)).assignments).toEqual(assignments);
  await page.getByRole('button', { name: /Boot screen action/ }).click();
  await expect.poll(() => page.evaluate(() => window.__audioDurations.length)).toBe(1);
  expect((await page.evaluate(() => window.__audioDurations))[0]).toBeCloseTo(0.12, 2);

  await page.locator('[data-view="export"]').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export-zip').click();
  const download = await downloadPromise;
  expect(await download.failure()).toBeNull();
  const zip = await fs.readFile(await download.path());
  const entries = new Map();
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    expect(zip.readUInt16LE(offset + 8)).toBe(0);
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const dataStart = offset + 30 + nameLength + extraLength;
    entries.set(zip.subarray(offset + 30, offset + 30 + nameLength).toString('utf8'), zip.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  expect([...entries.keys()].sort()).toEqual(['RecoveredStart.wav', 'ui_menu_click.wav'].sort());
  for (const content of entries.values()) expect(content).toEqual(bytes);
});
