const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;

function wav(duration = 0.16, frequency = 440) {
  const samples = Math.round(22050 * duration);
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(22050, 24); bytes.writeUInt32LE(44100, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) bytes.writeInt16LE(Math.round(Math.sin(index * Math.PI * 2 * frequency / 22050) * 8000), 44 + index * 2);
  return bytes;
}

const soundFile = (name, buffer) => ({ name, mimeType: 'audio/wav', buffer });
const cards = page => page.locator('.sound-card[data-sound-id]');
const assigned = page => page.locator('#slot-list .event-slot.is-connected');

async function open(page) {
  await page.addInitScript(() => {
    window.__clearStarts = [];
    window.__clearStops = [];
    window.__holdNextDecode = false;
    window.__gateEntered = false;
    window.__pendingDecodes = 0;
    const start = AudioBufferSourceNode.prototype.start;
    const stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.start = function (...args) {
      this.__clearTestId = window.__clearStarts.length + 1;
      window.__clearStarts.push({ id: this.__clearTestId, duration: this.buffer?.duration });
      return start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function (...args) {
      window.__clearStops.push(this.__clearTestId);
      return stop.apply(this, args);
    };
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args) {
      window.__pendingDecodes++;
      try {
        if (window.__holdNextDecode) {
          window.__holdNextDecode = false;
          window.__gateEntered = true;
          await new Promise(resolve => { window.__releaseDecode = resolve; });
        }
        return await decode.apply(this, args);
      } finally { window.__pendingDecodes--; }
    };
  });
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
}

async function storedWorkspace(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('sfx-placer', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('workspace', 'readonly');
      const read = transaction.objectStore('workspace').get('current');
      transaction.oncomplete = () => { db.close(); resolve(read.result); };
      transaction.onabort = transaction.onerror = () => { db.close(); reject(transaction.error); };
    };
  }));
}

async function assign(page, eventId) {
  await cards(page).first().locator('.port--output').press('Enter');
  await page.locator(`#slot-list .port--input[data-event="${eventId}"]`).press('Enter');
  await expect(page.locator(`#slot-list .event-slot[data-event="${eventId}"]`)).toHaveClass(/is-connected/);
}

async function confirmClear(page) {
  await page.locator('#clear-sounds').click();
  await expect(page.getByRole('dialog', { name: 'Clear the sound field?', exact: true })).toBeVisible();
  await page.locator('#delete-dialog').getByRole('button', { name: 'Clear all', exact: true }).click();
  await expect(cards(page)).toHaveCount(0);
  await expect(assigned(page)).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

test('clear cancellation preserves all data and confirmation stops audio, clears durable assignments and permits reimport', async ({ page }) => {
  await open(page);
  await expect(page.locator('#clear-sounds')).toBeDisabled();
  const firstBytes = wav(4);
  await page.locator('#file-input').setInputFiles([soundFile('long.wav', firstBytes), soundFile('short.wav', wav(0.16, 660))]);
  await expect(cards(page)).toHaveCount(2);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await assign(page, 'ui_start_click');
  await assign(page, 'ui_start_hover');
  await expect(assigned(page)).toHaveCount(2);
  await page.locator('[data-view="export"]').click();
  await page.getByLabel('Filename for ui_start_click', { exact: true }).fill('KeepThisName');
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  const before = await storedWorkspace(page);
  await page.locator('[data-view="stand"]').click();
  await page.locator('#clear-sounds').click();
  const dialog = page.getByRole('dialog', { name: 'Clear the sound field?', exact: true });
  await expect(dialog).toBeVisible();
  await expect.poll(async () => ((await page.locator('#delete-description').textContent()).match(/\b2\b/g) || []).length).toBeGreaterThanOrEqual(2);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(cards(page)).toHaveCount(2);
  await expect(assigned(page)).toHaveCount(2);
  const cancelled = await storedWorkspace(page);
  expect(cancelled.sounds.map(sound => sound.id)).toEqual(before.sounds.map(sound => sound.id));
  expect(cancelled.assignments).toEqual(before.assignments);
  expect(cancelled.overrides).toEqual(before.overrides);

  await page.getByRole('button', { name: 'Preview long.wav', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__clearStarts.length)).toBe(1);
  const active = await page.evaluate(() => window.__clearStarts[0]);
  await confirmClear(page);
  expect(await page.evaluate(id => window.__clearStops.includes(id), active.id)).toBe(true);
  await expect(page.locator('#clear-sounds')).toBeDisabled();
  const cleared = await storedWorkspace(page);
  expect(cleared.sounds).toEqual([]);
  expect(cleared.assignments).toEqual({});
  expect(cleared.overrides).toEqual(before.overrides);
  await expect(page.locator('#wires path')).toHaveCount(0);

  await page.reload();
  await expect(page.locator('#add-files')).toBeEnabled();
  await expect(cards(page)).toHaveCount(0);
  await expect(assigned(page)).toHaveCount(0);
  await expect(page.locator('#clear-sounds')).toBeDisabled();
  await page.locator('#file-input').setInputFiles(soundFile('long.wav', firstBytes));
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await assign(page, 'ui_start_click');
  await expect(assigned(page)).toHaveCount(1);
  await page.getByRole('button', { name: /Boot screen action/ }).click();
  await expect.poll(() => page.evaluate(() => window.__clearStarts.length)).toBe(1);
  expect(await page.evaluate(() => window.__clearStarts[0].duration)).toBeCloseTo(4, 2);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  const reimported = await storedWorkspace(page);
  expect(reimported.sounds).toHaveLength(1);
  expect(Object.keys(reimported.assignments)).toEqual(['ui_start_click']);
  expect(reimported.overrides).toEqual(before.overrides);
});

test('clear is disabled during import decoding and cancels a subsequently pending preview', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.__holdNextDecode = true; });
  await page.locator('#file-input').setInputFiles(soundFile('pending.wav', wav()));
  await expect.poll(() => page.evaluate(() => window.__gateEntered)).toBe(true);
  await expect(page.locator('#clear-sounds')).toBeDisabled();
  await page.evaluate(() => window.__releaseDecode());
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await expect(page.locator('#clear-sounds')).toBeEnabled();
  await page.evaluate(() => { window.__holdNextDecode = true; window.__gateEntered = false; });
  await page.getByRole('button', { name: 'Preview pending.wav', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__gateEntered)).toBe(true);
  expect(await page.evaluate(() => window.__clearStarts.length)).toBe(0);
  await confirmClear(page);
  await page.evaluate(() => window.__releaseDecode());
  await expect.poll(() => page.evaluate(() => window.__pendingDecodes)).toBe(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => window.__clearStarts.length)).toBe(0);
  await expect(cards(page)).toHaveCount(0);
  await expect(assigned(page)).toHaveCount(0);
  await expect(page.locator('#clear-sounds')).toBeDisabled();
  const stored = await storedWorkspace(page);
  expect(stored.sounds).toEqual([]);
  expect(stored.assignments).toEqual({});
});
