const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;

function wav(duration) {
  const samples = Math.round(22050 * duration);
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
const audio = (name, duration = 0.12) => ({ name, mimeType: 'audio/wav', buffer: wav(duration) });
const card = (page, name) => page.locator('.sound-card').filter({ hasText: name });

async function open(page) {
  await page.addInitScript(() => {
    window.__starts = [];
    window.__stops = [];
    window.__holdNextDecode = false;
    window.__gateEntered = false;
    window.__gateSettled = false;
    window.__pendingDecodes = 0;
    const start = AudioBufferSourceNode.prototype.start;
    const stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.start = function (...args) {
      this.__testNodeId = window.__starts.length + 1;
      window.__starts.push({ id: this.__testNodeId, duration: this.buffer?.duration });
      return start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function (...args) {
      window.__stops.push(this.__testNodeId);
      return stop.apply(this, args);
    };
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args) {
      window.__pendingDecodes++;
      const held = window.__holdNextDecode;
      if (held) { window.__holdNextDecode = false; window.__gateEntered = true; }
      try {
        if (held) await new Promise((resolve, reject) => { window.__releaseDecode = resolve; window.__rejectDecode = reject; });
        return await decode.apply(this, args);
      } finally {
        window.__pendingDecodes--;
        if (held) window.__gateSettled = true;
      }
    };
  });
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
}

async function importAudio(page, files) {
  await page.locator('#file-input').setInputFiles(files);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

async function nextDecodeHeld(page) {
  await page.evaluate(() => { window.__gateEntered = false; window.__gateSettled = false; window.__holdNextDecode = true; });
}

async function settleAudio(page) {
  await expect.poll(() => page.evaluate(() => window.__pendingDecodes)).toBe(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

for (const gesture of ['wire', 'card', 'label']) {
  test(`closing a select to begin a ${gesture} gesture does not trigger its gameplay sound`, async ({ page }) => {
    await open(page);
    await importAudio(page, [audio('select-close.wav')]);
    await card(page, 'select-close.wav').locator('.port--output').press('Enter');
    await page.locator('#slot-list .port--input[data-event="ui_select_close"]').press('Enter');
    await page.getByRole('button', { name: /^Dropdown Option / }).click();
    await expect(page.locator('.game-select-options')).toBeVisible();
    const starts = await page.evaluate(() => window.__starts.length);
    if (gesture === 'wire') {
      await card(page, 'select-close.wav').locator('.port--output').click();
      await expect(page.locator('body')).toHaveClass(/is-connecting/);
    } else if (gesture === 'label') {
      const label = page.locator('#game-host .game-event').filter({ has: page.locator('.port[data-event="ui_select_close"]') }).locator('span');
      await label.click();
    } else {
      const handle = await card(page, 'select-close.wav').locator('.sound-card__name').boundingBox();
      await page.mouse.move(handle.x + 20, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(handle.x + 45, handle.y + handle.height / 2 + 20, { steps: 4 });
      await page.mouse.up();
    }
    await expect(page.locator('.game-select-options')).toBeHidden();
    await settleAudio(page);
    expect(await page.evaluate(() => window.__starts.length)).toBe(starts);
    await expect(page.locator('#slot-list .event-slot[data-event="ui_select_close"]')).not.toHaveClass(/is-fired/);
    await page.keyboard.press('Escape');
  });
}

test('late failure of an abandoned preview does not stop the newer active preview', async ({ page }) => {
  await open(page);
  await importAudio(page, [audio('current-long.wav', 4), audio('abandoned.wav', 0.15)]);
  await nextDecodeHeld(page);
  await page.getByRole('button', { name: 'Preview abandoned.wav', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__gateEntered)).toBe(true);
  await page.getByRole('button', { name: 'Preview current-long.wav', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__starts.length)).toBe(1);
  const active = await page.evaluate(() => window.__starts[0]);
  expect(active.duration).toBeCloseTo(4, 2);
  await expect(page.getByRole('button', { name: 'Stop current-long.wav', exact: true })).toBeVisible();
  await page.evaluate(() => window.__rejectDecode(new Error('Controlled abandoned-preview failure')));
  await expect.poll(() => page.evaluate(() => window.__gateSettled)).toBe(true);
  await settleAudio(page);
  expect(await page.evaluate(id => window.__stops.includes(id), active.id)).toBe(false);
  await expect(page.getByRole('button', { name: 'Stop current-long.wav', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__starts.length)).toBe(1);
});

test('pending missing-file recovery disables destructive controls and permits retry after decode failure', async ({ page }) => {
  await open(page);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('sfx-placer', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('workspace', 'readwrite');
      transaction.objectStore('workspace').put({
        schemaVersion: 1,
        sounds: [{ id: 'lost', name: 'lost.wav', position: { x: 24, y: 24 }, duration: 0.12, peaks: [], blob: null }],
        assignments: { ui_start_click: 'lost' }, overrides: {}
      }, 'current');
      transaction.oncomplete = () => { db.close(); resolve(); };
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    };
  }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Restore lost.wav', exact: true })).toBeEnabled();

  async function beginRecovery() {
    await nextDecodeHeld(page);
    const pending = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Restore lost.wav', exact: true }).click();
    await (await pending).setFiles(audio('recovered.wav', 0.17));
    await expect.poll(() => page.evaluate(() => window.__gateEntered)).toBe(true);
    await expect(page.getByRole('button', { name: 'Delete lost.wav', exact: true })).toBeDisabled();
    await expect(card(page, 'lost.wav').locator('.sound-card__play')).toBeDisabled();
    await expect(page.locator('.sound-card')).toHaveCount(1);
    await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(1);
  }

  await beginRecovery();
  await page.evaluate(() => window.__rejectDecode(new Error('Controlled recovery failure')));
  await expect.poll(() => page.evaluate(() => window.__gateSettled)).toBe(true);
  await expect(page.locator('#toast')).toContainText('Could not restore');
  await expect(page.getByRole('button', { name: 'Restore lost.wav', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Delete lost.wav', exact: true })).toBeEnabled();
  await beginRecovery();
  await page.evaluate(() => window.__releaseDecode());
  const recovered = page.locator('.sound-card[data-sound-id="lost"]');
  await expect(recovered).not.toHaveClass(/is-missing/);
  await expect(recovered).toContainText('recovered.wav');
  await expect(page.locator('.sound-card')).toHaveCount(1);
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(1);
  await expect(page.locator('#slot-list .event-slot[data-event="ui_start_click"]')).toContainText('recovered.wav');
  await expect(page.getByRole('button', { name: 'Preview recovered.wav', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Delete recovered.wav', exact: true })).toBeEnabled();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
});
