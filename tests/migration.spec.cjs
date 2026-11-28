const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;
const legacyIds = [
  'ui_tab_general_select', 'ui_tab_audio_select', 'ui_tab_controls_select',
  'ui_action_confirm', 'ui_action_cancel', 'ui_action_error',
  'ui_menu_play_hover', 'ui_menu_play_click', 'ui_menu_settings_hover',
  'ui_menu_settings_click', 'ui_menu_exit_hover', 'ui_menu_exit_click'
];

function wav(frequency = 440) {
  const rate = 8000;
  const samples = 960;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index += 1) {
    bytes.writeInt16LE(Math.round(Math.sin(index * 2 * Math.PI * frequency / rate) * 10000), 44 + index * 2);
  }
  return bytes;
}

const firstBytes = wav();
const secondBytes = wav(660);
const sound = (id, bytes, position) => ({
  id, name: `legacy-${id}.wav`, bytes: [...bytes], position,
  duration: 0.12, peaks: Array(72).fill(0.3), available: true, loading: false
});

async function ready(page) {
  await expect(page.locator('.app-header').getByRole('button', { name: 'Add sounds', exact: true })).toBeEnabled();
  await expect(page.locator('#slot-list .event-slot')).toHaveCount(29);
}

// Each Playwright page belongs to a disposable, isolated browser context. Seed the
// real browser database after initial loading, then exercise only normal startup.
async function seedLegacyWorkspace(page, workspace) {
  await page.goto(appUrl);
  await ready(page);
  await page.evaluate(async state => {
    const sounds = state.sounds.map(({ bytes, ...metadata }) => ({ ...metadata, blob: new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }) }));
    const request = indexedDB.open('sfx-placer', 1);
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const transaction = db.transaction('workspace', 'readwrite');
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        transaction.objectStore('workspace').put({ ...state, sounds }, 'current');
      });
    } finally { db.close(); }
  }, { schemaVersion: 1, ...workspace });
  await page.reload();
  await ready(page);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

async function persistedWorkspace(page) {
  return page.evaluate(async () => {
    const request = indexedDB.open('sfx-placer', 1);
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const state = await new Promise((resolve, reject) => {
        const transaction = db.transaction('workspace', 'readonly');
        const read = transaction.objectStore('workspace').get('current');
        transaction.oncomplete = () => resolve(read.result);
        transaction.onabort = () => reject(transaction.error);
      });
      const sounds = await Promise.all(state.sounds.map(async ({ blob, ...metadata }) => ({
        ...metadata, blobType: blob.type, bytes: [...new Uint8Array(await blob.arrayBuffer())]
      })));
      return { ...state, sounds };
    } finally { db.close(); }
  });
}

function slot(page, eventId) {
  return page.locator(`#slot-list .event-slot[data-event="${eventId}"]`);
}

async function expectLegacyEventsRemoved(page) {
  for (const id of legacyIds) {
    await expect(page.locator(`[data-event="${id}"]`)).toHaveCount(0);
    await expect(page.getByLabel(`Filename for ${id}`, { exact: true })).toHaveCount(0);
  }
}

function zipFiles(bytes) {
  const files = new Map();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    expect(bytes.readUInt16LE(offset + 8)).toBe(0);
    const length = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const extraLength = bytes.readUInt16LE(offset + 28);
    const name = bytes.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extraLength;
    files.set(name, bytes.subarray(start, start + length));
    offset = start + length;
  }
  expect(bytes.readUInt32LE(offset)).toBe(0x02014b50);
  return files;
}

test('old menu, tab and action bindings migrate on file startup and export their preserved overrides and bytes', async ({ page }) => {
  const oldMenuAssignments = {};
  const oldMenuOverrides = {};
  for (const item of ['play', 'settings', 'exit']) {
    oldMenuAssignments[`ui_menu_${item}_hover`] = 'a';
    oldMenuAssignments[`ui_menu_${item}_click`] = 'a';
    oldMenuOverrides[`ui_menu_${item}_hover`] = 'MenuHover';
    oldMenuOverrides[`ui_menu_${item}_click`] = 'MenuClick';
  }
  await seedLegacyWorkspace(page, {
    sounds: [sound('a', firstBytes, { x: 180, y: 120 })],
    assignments: { ...oldMenuAssignments, ui_tab_audio_select: 'a', ui_action_confirm: 'a', ui_action_cancel: 'a', ui_action_error: 'a' },
    overrides: { ...oldMenuOverrides, ui_tab_audio_select: 'TabPress', ui_action_confirm: 'Apply', ui_action_cancel: 'Back', ui_action_error: 'Unavailable' }
  });
  expect(new URL(page.url()).protocol).toBe('file:');
  await expect(page.locator('.sound-card[data-sound-id]')).toHaveCount(1);
  const card = page.locator('.sound-card[data-sound-id="a"]');
  await expect(card).toHaveCSS('left', '180px');
  await expect(card).toHaveCSS('top', '120px');
  const expectedOverrides = {
    ui_menu_hover: 'MenuHover', ui_menu_click: 'MenuClick', ui_tab_select: 'TabPress',
    ui_button_click: 'Apply', ui_back_click: 'Back', ui_button_disabled_click: 'Unavailable'
  };
  for (const id of Object.keys(expectedOverrides)) {
    await expect(slot(page, id)).toHaveClass(/is-connected/);
    await expect(slot(page, id)).toContainText('legacy-a.wav');
  }
  await expectLegacyEventsRemoved(page);
  const migrated = await persistedWorkspace(page);
  expect(migrated.assignments).toEqual(Object.fromEntries(Object.keys(expectedOverrides).map(id => [id, 'a'])));
  expect(migrated.overrides).toEqual(expectedOverrides);
  expect(migrated.sounds[0].position).toEqual({ x: 180, y: 120 });
  expect(migrated.sounds[0].bytes).toEqual([...firstBytes]);
  expect(migrated.sounds[0].blobType).toBe('audio/wav');

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  for (const [id, name] of Object.entries(expectedOverrides)) {
    await expect(page.getByLabel(`Filename for ${id}`, { exact: true })).toHaveValue(name);
    await expect(page.locator(`#export-rows tr[data-event="${id}"] .output-name`)).toHaveText(`${name}.wav`);
  }
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download audio ZIP', exact: true }).click();
  const download = await pending;
  expect(await download.failure()).toBeNull();
  const files = zipFiles(await fs.readFile(await download.path()));
  expect([...files.keys()].sort()).toEqual(['Apply.wav', 'Back.wav', 'MenuClick.wav', 'MenuHover.wav', 'TabPress.wav', 'Unavailable.wav']);
  for (const bytes of files.values()) expect(bytes).toEqual(firstBytes);

  await page.reload();
  await ready(page);
  expect(await persistedWorkspace(page)).toEqual(migrated);
  await expectLegacyEventsRemoved(page);
  for (const id of ['ui_menu_hover', 'ui_menu_click']) {
    await expect(slot(page, id)).toHaveClass(/is-connected/);
    await expect(slot(page, id)).toContainText('legacy-a.wav');
  }
});

test('conflicting legacy tab bindings remain archived exactly, keep both cards, and migrate only once', async ({ page }) => {
  const oldAssignments = { ui_tab_general_select: 'a', ui_tab_audio_select: 'b' };
  const oldOverrides = { ui_tab_general_select: 'GeneralFile', ui_tab_audio_select: 'AudioFile' };
  await seedLegacyWorkspace(page, {
    sounds: [sound('a', firstBytes, { x: 100, y: 90 }), sound('b', secondBytes, { x: 380, y: 310 })],
    assignments: oldAssignments,
    overrides: oldOverrides
  });
  await expect(page.locator('#toast')).toBeVisible();
  await expect(page.locator('#toast')).toContainText('conflicting legacy assignments were preserved');
  await expect(page.locator('#toast')).toHaveClass(/is-error/);
  await expect(slot(page, 'ui_tab_select')).toContainText('Unassigned');
  await expect(slot(page, 'ui_tab_select')).not.toHaveClass(/is-connected/);
  await expect(page.locator('.sound-card[data-sound-id]')).toHaveCount(2);
  await expectLegacyEventsRemoved(page);

  const migrated = await persistedWorkspace(page);
  expect(migrated.assignments).toEqual({});
  expect(migrated.overrides).toEqual({});
  expect(migrated.legacyTabEvents).toEqual({ assignments: oldAssignments, overrides: oldOverrides });
  expect(migrated.sounds.map(item => ({ id: item.id, position: item.position, bytes: item.bytes }))).toEqual([
    { id: 'a', position: { x: 100, y: 90 }, bytes: [...firstBytes] },
    { id: 'b', position: { x: 380, y: 310 }, bytes: [...secondBytes] }
  ]);

  await page.reload();
  await ready(page);
  await expect(page.locator('#toast')).toBeHidden();
  await expect(page.locator('.sound-card[data-sound-id]')).toHaveCount(2);
  await expect(slot(page, 'ui_tab_select')).toContainText('Unassigned');
  expect(await persistedWorkspace(page)).toEqual(migrated);
});
