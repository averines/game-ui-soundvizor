const { test, expect, chromium } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;

function wav(duration = 0.12, frequency = 440) {
  const sampleRate = 22050;
  const samples = Math.round(sampleRate * duration);
  const output = Buffer.alloc(44 + samples * 2);
  output.write('RIFF');
  output.writeUInt32LE(output.length - 8, 4);
  output.write('WAVEfmt ', 8);
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(1, 22);
  output.writeUInt32LE(sampleRate, 24);
  output.writeUInt32LE(sampleRate * 2, 28);
  output.writeUInt16LE(2, 32);
  output.writeUInt16LE(16, 34);
  output.write('data', 36);
  output.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) output.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * index / sampleRate) * 10000), 44 + index * 2);
  return output;
}

const clickBytes = wav(0.12, 440);
const hoverBytes = wav(0.24, 660);
const audioFile = (name, buffer = clickBytes) => ({ name, mimeType: 'audio/wav', buffer });
const cards = page => page.locator('.sound-card[data-sound-id]');
const slot = (page, eventId) => page.locator(`#slot-list .event-slot[data-event="${eventId}"]`);

function observeAudio() {
  window.__audioStarts = [];
  const original = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    window.__audioStarts.push({ duration: this.buffer?.duration, time: performance.now() });
    return original.apply(this, args);
  };
}

async function open(page) {
  await page.addInitScript(observeAudio);
  await page.addInitScript(observeEvents);
  await page.goto(appUrl);
  await expect(page.locator('body')).not.toHaveAttribute('data-save-state', 'loading');
  await expect(page.locator('#slot-list .event-slot')).toHaveCount(38);
}

async function importSounds(page, files = [audioFile('click.wav'), audioFile('hover.wav', hoverBytes)]) {
  await page.locator('#file-input').setInputFiles(files);
  await expect(cards(page)).toHaveCount(files.length);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

async function connect(page, card, eventId, sourceName) {
  const output = card.locator('.port--output[data-sound-id]');
  const input = page.locator(`#slot-list .port--input[data-event="${eventId}"]`);
  await output.scrollIntoViewIfNeeded();
  await input.scrollIntoViewIfNeeded();
  const start = await output.boundingBox();
  const end = await input.boundingBox();
  expect(start).not.toBeNull();
  expect(end).not.toBeNull();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(slot(page, eventId)).toContainText(sourceName);
}

async function download(page, button, extension) {
  const pending = page.waitForEvent('download');
  await button.click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${extension}$`, 'i'));
  const savedPath = await file.path();
  expect(await file.failure()).toBeNull();
  return fs.readFile(savedPath);
}

function zipEntries(bytes) {
  const output = new Map();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    expect(bytes.readUInt16LE(offset + 8)).toBe(0);
    const size = bytes.readUInt32LE(offset + 18);
    const nameSize = bytes.readUInt16LE(offset + 26);
    const extraSize = bytes.readUInt16LE(offset + 28);
    const start = offset + 30;
    const name = bytes.subarray(start, start + nameSize).toString('utf8');
    const contentStart = start + nameSize + extraSize;
    output.set(name, bytes.subarray(contentStart, contentStart + size));
    offset = contentStart + size;
  }
  expect(bytes.readUInt32LE(offset)).toBe(0x02014b50);
  expect(bytes.readUInt32LE(bytes.length - 22)).toBe(0x06054b50);
  return output;
}

test('stand events flash their sound card and overlapping events extend the shared highlight', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-23T12:00:00Z') });
  await open(page);
  await page.locator('#try-sample').click();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.clock.pauseAt(new Date('2026-11-23T12:00:10Z'));
  const sound = cards(page).filter({ has: page.getByRole('heading', { name: 'Sample click.wav', exact: true }) });
  const name = sound.locator('.sound-card__name');
  const before = await name.evaluate(el => getComputedStyle(el).color);
  const selection = await sound.evaluate(el => el.classList.contains('is-selected'));
  await page.getByRole('button', { name: 'Just btn', exact: true }).press('Enter');
  await expect(sound).toHaveClass(/is-fired/);
  await expect(slot(page, 'ui_button_click')).toHaveClass(/is-fired/);
  await expect(name).toHaveCSS('color', before);
  expect(await sound.evaluate(el => getComputedStyle(el).backgroundImage)).toContain('linear-gradient');
  await expect(page.locator('.sound-card.is-fired')).toHaveCount(1);
  expect(await sound.evaluate(el => el.classList.contains('is-selected'))).toBe(selection);
  await page.clock.runFor(150);
  await page.getByRole('button', { name: 'Menu item 1', exact: true }).press('Enter');
  await page.clock.runFor(80);
  await expect(slot(page, 'ui_button_click')).not.toHaveClass(/is-fired/);
  await expect(slot(page, 'ui_menu_click')).toHaveClass(/is-fired/);
  await expect(sound).toHaveClass(/is-fired/);
  await page.clock.runFor(141);
  await expect(sound).not.toHaveClass(/is-fired/);
  await expect(name).toHaveCSS('color', before);
  await expect(sound).toHaveCSS('background-image', 'none');
});

test('card feedback follows the audition candidate, respects silence and clears on undo', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-23T12:00:00Z') });
  await open(page);
  await page.locator('#try-sample').click();
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.clock.pauseAt(new Date('2026-11-23T12:00:10Z'));
  const click = cards(page).filter({ hasText: 'Sample click.wav' });
  const success = cards(page).filter({ hasText: 'Sample success.wav' });
  await slot(page, 'ui_button_click').locator('.event-slot__audition').press('Enter');
  await page.locator('#audition-next').press('Enter');
  await expect(success).toHaveClass(/is-candidate/);
  await page.getByRole('button', { name: 'Just btn', exact: true }).press('Enter');
  await expect(success).toHaveClass(/is-fired/);
  await expect(click).not.toHaveClass(/is-fired/);
  await page.clock.runFor(221);
  await page.locator('#audition-cancel').press('Enter');
  await slot(page, 'ui_button_click').locator('.event-slot__silence').press('Enter');
  await page.getByRole('button', { name: 'Just btn', exact: true }).press('Enter');
  await expect(slot(page, 'ui_button_click')).toHaveClass(/is-fired/);
  await expect(page.locator('.sound-card.is-fired')).toHaveCount(0);
  await page.getByRole('button', { name: 'Boot screen action', exact: true }).press('Enter');
  await expect(click).toHaveClass(/is-fired/);
  await page.getByRole('button', { name: 'Undo action', exact: true }).press('Enter');
  await expect(page.locator('.sound-card.is-fired')).toHaveCount(0);
  await page.clock.runFor(1000);
  await expect(page.locator('.sound-card.is-fired')).toHaveCount(0);
});

test('first-run sample works offline, plays real audio, exports and restores as one history action', async ({ page }) => {
  const network = [];
  page.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  await open(page);
  await expect(page.getByRole('button', { name: 'Add sounds', exact: true })).toHaveCount(2);
  const sample = page.getByRole('button', { name: 'Try a sample', exact: true });
  await expect(sample).toBeEnabled();
  await sample.click();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await expect(sample).toBeHidden();
  await expect(page.locator('.sound-card.is-missing')).toHaveCount(0);
  await expect(page.locator('#toast')).toContainText('Sample ready');
  const info = await page.evaluate(async () => {
    const state = await SFXMedia.createStore().load();
    return {
      sounds: state.sounds.map(sound => ({ name: sound.name, duration: sound.duration, available: sound.available, size: sound.blob.size, peak: Math.max(...sound.peaks) })),
      assignments: Object.fromEntries(Object.entries(state.assignments).map(([id, soundId]) => [id, state.sounds.find(sound => sound.id === soundId).name]))
    };
  });
  expect(info.sounds.map(sound => sound.name)).toEqual(['Sample hover.wav', 'Sample click.wav', 'Sample success.wav']);
  for (const sound of info.sounds) {
    expect(sound.available).toBe(true); expect(sound.size).toBeGreaterThan(44);
    expect(sound.peak).toBeGreaterThan(.05); expect(sound.duration).toBeGreaterThanOrEqual(.079);
  }
  expect(info.assignments).toMatchObject({ ui_button_hover: 'Sample hover.wav', ui_button_click: 'Sample click.wav', ui_notification_success: 'Sample success.wav' });
  expect(await page.evaluate(() => window.__audioStarts)).toEqual([]);
  await page.getByRole('button', { name: 'Just btn', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(1);
  await page.getByRole('button', { name: 'Success', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(2);
  await page.getByRole('button', { name: 'Preview Sample hover.wav', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(3);
  const played = await page.evaluate(() => window.__audioStarts.map(start => start.duration));
  expect(played[0]).toBeCloseTo(.08, 2); expect(played[1]).toBeCloseTo(.5, 2); expect(played[2]).toBeCloseTo(.1, 2);
  await page.getByRole('button', { name: 'Undo action', exact: true }).click();
  await expect(cards(page)).toHaveCount(0);
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(0);
  await expect(sample).toBeVisible();
  await page.getByRole('button', { name: 'Redo action', exact: true }).click();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(cards(page)).toHaveCount(3);
  await expect(slot(page, 'ui_button_click')).toContainText('Sample click.wav');
  expect(await page.evaluate(() => window.__audioStarts)).toEqual([]);
  await page.locator('[data-view="export"]').click();
  const zip = zipEntries(await download(page, page.locator('#export-zip'), 'zip'));
  const expected = await page.evaluate(async () => {
    const state = await SFXMedia.createStore().load();
    return Array.from(new Uint8Array(await state.sounds.find(sound => sound.name === 'Sample click.wav').blob.arrayBuffer()));
  });
  expect(zip.get('ui_button_click.wav')).toEqual(Buffer.from(expected));
  expect(zip.size).toBe(Object.keys(info.assignments).length);
  expect(network).toEqual([]);
});

test('sample loading rejects duplicate starts and reports a decode failure without assigning broken audio', async ({ page }) => {
  await page.addInitScript(() => {
    const original = AudioContext.prototype.decodeAudioData;
    let calls = 0;
    AudioContext.prototype.decodeAudioData = function (...args) {
      calls += 1;
      if (calls === 1) return new Promise(resolve => { window.__releaseSample = () => resolve(original.apply(this, args)); });
      if (calls === 2) return Promise.reject(new Error('Sample decode failure'));
      return original.apply(this, args);
    };
  });
  await open(page);
  await page.locator('#try-sample').click();
  await expect.poll(() => page.evaluate(() => typeof window.__releaseSample)).toBe('function');
  await expect(page.locator('#try-sample')).toBeDisabled();
  await expect(page.locator('#add-files')).toBeDisabled();
  await page.evaluate(() => document.querySelector('#try-sample').dispatchEvent(new MouseEvent('click')));
  await page.evaluate(() => window.__releaseSample());
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('.sound-card.is-missing')).toHaveCount(1);
  await expect(slot(page, 'ui_button_click')).toContainText('Unassigned');
  await expect(slot(page, 'ui_button_hover')).toContainText('Sample hover.wav');
  await expect(slot(page, 'ui_notification_success')).toContainText('Sample success.wav');
  await expect(page.locator('#toast')).toContainText('errors: 1');
  await expect(page.locator('#add-files')).toBeEnabled();
});

test('hidden sample action preserves an existing workspace and normal imports accept prototype-like filenames', async ({ page }) => {
  await open(page);
  await importSounds(page, [audioFile('constructor')]);
  await expect(page.locator('#try-sample')).toBeHidden();
  await page.evaluate(() => document.querySelector('#try-sample').dispatchEvent(new MouseEvent('click')));
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('constructor');
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(0);
});

test('batch import isolates bad audio, distinguishes equal names, deduplicates bytes and deletes linked cards', async ({ page }) => {
  await open(page);
  await page.locator('#file-input').setInputFiles([
    audioFile('same.wav'), audioFile('same.wav', hoverBytes), audioFile('broken.wav', Buffer.from('not audio'))
  ]);
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('#toast')).toContainText(/errors: 1/);
  const broken = cards(page).filter({ hasText: 'broken.wav' });
  await expect(broken).toHaveClass(/is-missing/);
  await expect(broken).toContainText(/Unsupported|corrupted/);
  await expect(broken.locator('.port--output')).toBeDisabled();
  const ids = await cards(page).evaluateAll(elements => elements.map(element => element.dataset.soundId));
  expect(new Set(ids).size).toBe(3);
  await expect(cards(page).nth(0)).toContainText('same.wav');
  await expect(cards(page).nth(1)).toContainText('same.wav');
  await expect(cards(page).nth(0).locator('.sound-card__duration')).toHaveText('0.12');
  await expect(cards(page).nth(1).locator('.sound-card__duration')).toHaveText('0.24');
  await expect(cards(page).nth(0).locator('.sound-card__wave')).toBeVisible();
  await cards(page).nth(0).getByRole('button', { name: 'Preview same.wav', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(1);
  const starts = await page.evaluate(() => window.__audioStarts);
  expect(starts[0].duration).toBeCloseTo(0.12, 2);

  await page.locator('#file-input').setInputFiles([audioFile('same.wav')]);
  await expect(page.locator('#toast')).toContainText(/already|duplicate/i);
  await expect(cards(page)).toHaveCount(3);
  const second = cards(page).nth(1);
  await connect(page, second, 'ui_start_click', 'same.wav');
  await connect(page, second, 'ui_start_hover', 'same.wav');
  await second.getByRole('button', { name: 'Delete same.wav', exact: true }).click();
  await expect(page.locator('#delete-description')).toContainText('2');
  await page.locator('#delete-dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(cards(page)).toHaveCount(2);
  await expect(slot(page, 'ui_start_click')).not.toContainText('same.wav');
  await expect(slot(page, 'ui_start_hover')).not.toContainText('same.wav');
});

test('wire, move, audition, rename, export and reload a real local workspace', async ({ page }) => {
  const network = [];
  const errors = [];
  page.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await importSounds(page);
  const first = cards(page).filter({ hasText: 'click.wav' });
  await connect(page, first, 'ui_start_click', 'click.wav');
  await connect(page, first, 'ui_start_hover', 'click.wav');
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(2);
  const soundId = await first.getAttribute('data-sound-id');
  await expect(page.locator(`#game-host .port--input[data-event="ui_start_click"]`)).toHaveClass(/is-connected/);
  expect(await page.evaluate(() => window.__audioStarts.length)).toBe(0);

  const header = first.locator('.sound-card__name');
  const initial = await first.boundingBox();
  const handle = await header.boundingBox();
  await page.mouse.move(handle.x + 25, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 105, handle.y + handle.height / 2 + 70, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await first.boundingBox()).x).toBeGreaterThan(initial.x + 40);
  const finalPosition = await first.evaluate(element => ({ left: element.style.left, top: element.style.top }));

  const source = await first.locator('.port--output').boundingBox();
  await page.mouse.move(source.x + 5, source.y + 5);
  await page.mouse.down();
  await page.mouse.move(source.x + 40, source.y + 30);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(2);
  expect(await page.evaluate(() => window.__audioStarts.length)).toBe(0);

  await page.getByRole('button', { name: /Boot screen action/ }).click();
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(2);
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_start_click'))).toBe(true);

  const replacement = cards(page).filter({ hasText: 'hover.wav' });
  await connect(page, replacement, 'ui_start_click', 'hover.wav');
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(2);
  expect(await page.evaluate(() => window.__audioStarts.length)).toBe(2);
  await page.getByRole('button', { name: /Boot screen action/ }).click();
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(4);
  const replacedStarts = await page.evaluate(() => window.__audioStarts.slice(2));
  expect(replacedStarts.map(start => Math.round(start.duration * 100)).sort()).toEqual([12, 24]);
  await connect(page, first, 'ui_start_click', 'click.wav');

  await page.locator('[data-view="export"]').click();
  await page.getByLabel('Filename for ui_start_click', { exact: true }).fill('  CustomStart  ');
  await expect(page.locator('tr[data-event="ui_start_click"]')).toContainText('CustomStart.wav');
  const csv = await download(page, page.locator('#export-csv'), 'csv');
  expect(csv.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect(csv.toString('utf8')).toContain('"ui_start_click"');
  expect(csv.toString('utf8')).toContain('"click.wav"');
  expect(csv.toString('utf8')).toContain('"CustomStart.wav"');
  const zip = zipEntries(await download(page, page.locator('#export-zip'), 'zip'));
  expect([...zip.keys()].sort()).toEqual(['CustomStart.wav', 'ui_start_hover.wav'].sort());
  expect(zip.get('CustomStart.wav')).toEqual(clickBytes);
  expect(zip.get('ui_start_hover.wav')).toEqual(clickBytes);

  await page.getByLabel('Filename for ui_start_hover', { exact: true }).fill('customstart');
  await expect(page.locator('tr[data-event="ui_start_click"]')).toContainText(/matches/i);
  await expect(page.locator('tr[data-event="ui_start_hover"]')).toContainText(/matches/i);
  await page.locator('#export-zip').click();
  await expect(page.locator('#toast')).toContainText(/error|fix|filename/i);
  await page.getByLabel('Filename for ui_start_hover', { exact: true }).fill('');
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');

  await page.reload();
  await expect(cards(page)).toHaveCount(2);
  await expect(slot(page, 'ui_start_click')).toContainText('click.wav');
  const restored = page.locator(`.sound-card[data-sound-id="${soundId}"]`);
  expect(await restored.evaluate(element => ({ left: element.style.left, top: element.style.top }))).toEqual(finalPosition);
  expect(await page.evaluate(() => window.__audioStarts.length)).toBe(0);
  await page.getByRole('button', { name: /Boot screen action/ }).click();
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(2);
  await page.locator('[data-view="export"]').click();
  await expect(page.getByLabel('Filename for ui_start_click', { exact: true })).toHaveValue(/CustomStart/);
  const restoredZip = zipEntries(await download(page, page.locator('#export-zip'), 'zip'));
  expect(restoredZip.get('CustomStart.wav')).toEqual(clickBytes);
  expect(network).toEqual([]);
  expect(errors).toEqual([]);
});

test('every stand control emits its assigned event through real Web Audio', async ({ page }) => {
  await open(page);
  await importSounds(page, [audioFile('event.wav')]);
  const eventIds = await page.locator('#slot-list .event-slot').evaluateAll(elements => elements.map(element => element.dataset.event));
  for (const eventId of eventIds) await connect(page, cards(page).first(), eventId, 'event.wav');
  expect(await page.evaluate(() => window.__audioStarts.length)).toBe(0);

  async function action(eventId, perform) {
    const count = await page.evaluate(() => window.__audioStarts.length);
    const from = await page.evaluate(() => window.__sfxEvents.length);
    await perform();
    await expect.poll(() => page.evaluate(({ from, eventId }) => window.__sfxEvents.slice(from).includes(eventId), { from, eventId })).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBeGreaterThan(count);
  }

  await action('ui_start_hover', () => page.getByRole('button', { name: /Boot screen action/ }).hover());
  await action('ui_start_click', () => page.getByRole('button', { name: /Boot screen action/ }).click());
  await action('ui_start_transition', () => page.getByRole('button', { name: /Boot screen action/ }).press('Enter'));
  for (const [key, label] of [['play', 'Play'], ['settings', 'Settings'], ['exit', 'Quit']]) {
    const menuButton = page.locator(`#game-host [data-action="menu-${key}"]`);
    await action('ui_menu_hover', () => menuButton.hover());
    await action('ui_menu_click', () => menuButton.click());
  }
  await action('ui_modal_open', () => page.getByRole('button', { name: /Open dialog/ }).click());
  await expect(page.getByRole('dialog', { name: 'Dialog', exact: true })).toBeVisible();
  await action('ui_modal_close', () => page.keyboard.press('Escape'));
  await expect(page.getByRole('dialog', { name: 'Dialog', exact: true })).toBeHidden();

  await action('ui_tab_hover', () => page.getByRole('tab', { name: 'Tab 2', exact: true }).hover());
  await action('ui_tab_select', () => page.getByRole('tab', { name: 'Tab 2', exact: true }).click());
  const afterTab = await page.evaluate(() => window.__audioStarts.length);
  await page.getByRole('tab', { name: 'Tab 2', exact: true }).click();
  expect(await page.evaluate(() => window.__audioStarts.length)).toBe(afterTab);
  await action('ui_tab_hover', () => page.getByRole('tab', { name: 'Tab 3', exact: true }).hover());
  await action('ui_tab_select', () => page.getByRole('tab', { name: 'Tab 3', exact: true }).click());
  await action('ui_tab_select', () => page.getByRole('tab', { name: 'Tab 1', exact: true }).click());
  await action('ui_checkbox_on', () => page.getByRole('checkbox', { name: 'Checkbox' }).check());
  await action('ui_checkbox_off', () => page.getByRole('checkbox', { name: 'Checkbox' }).uncheck());
  await action('ui_toggle_off', () => page.getByRole('switch', { name: 'Switch' }).uncheck());
  await action('ui_toggle_on', () => page.getByRole('switch', { name: 'Switch' }).check());
  await action('ui_select_open', () => page.getByRole('button', { name: /^Dropdown Option / }).click());
  const beforeSelection = await page.evaluate(() => window.__audioStarts.length);
  const beforeSelectionEvents = await page.evaluate(() => window.__sfxEvents.length);
  await action('ui_select_change', () => page.getByRole('option', { name: 'Option 4', exact: true }).click());
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(beforeSelection + 1);
  expect(await page.evaluate(from => window.__sfxEvents.slice(from), beforeSelectionEvents)).not.toContain('ui_select_close');
  await expect(page.getByRole('button', { name: /^Dropdown Option / })).toContainText('Option 4');
  await action('ui_select_open', () => page.getByRole('button', { name: /^Dropdown Option / }).click());
  await action('ui_select_close', () => page.keyboard.press('Escape'));

  const slider = page.getByRole('slider', { name: 'Slider' });
  await slider.scrollIntoViewIfNeeded();
  await slider.focus();
  await action('ui_slider_change', () => page.keyboard.press('ArrowRight'));
  const sliderBox = await slider.boundingBox();
  const thumbX = sliderBox.x + 8 + (sliderBox.width - 16) * Number(await slider.inputValue()) / 100;
  await page.mouse.move(thumbX, sliderBox.y + sliderBox.height / 2);
  await action('ui_slider_drag_start', () => page.mouse.down());
  await action('ui_slider_change', () => page.mouse.move(sliderBox.x + sliderBox.width * 0.9, sliderBox.y + sliderBox.height / 2, { steps: 8 }));
  await action('ui_slider_drag_end', () => page.mouse.up());

  const scrollingText = page.getByRole('region', { name: 'Scrolling sample text' });
  await scrollingText.scrollIntoViewIfNeeded();
  await scrollingText.focus();
  await action('ui_scroll_step', () => page.keyboard.press('ArrowDown'));
  await expect(scrollingText).toBeFocused();
  await action('ui_scroll_boundary', () => page.keyboard.press('End'));
  await action('ui_button_hover', () => page.getByRole('button', { name: 'Just btn', exact: true }).hover());
  await action('ui_button_click', () => page.getByRole('button', { name: 'Just btn', exact: true }).click());
  await action('ui_back_click', () => page.getByRole('button', { name: 'Back btn', exact: true }).click());
  // aria-disabled communicates unavailable gameplay, but the demonstration intentionally accepts attempts.
  await action('ui_button_disabled_click', () => page.getByRole('button', { name: 'Disabled btn', exact: true }).press('Enter'));
  await action('ui_modal_open', () => page.getByRole('button', { name: /Open dialog/ }).click());
  const beforeClose = await page.evaluate(() => window.__sfxEvents.length);
  await action('ui_close_click', () => page.getByRole('dialog', { name: 'Dialog', exact: true }).getByRole('button', { name: 'Close dialog', exact: true }).press('Enter'));
  await expect.poll(() => page.evaluate(from => window.__sfxEvents.slice(from).includes('ui_modal_close'), beforeClose)).toBe(true);
  for (const [key, label] of [['info', 'Info'], ['success', 'Success'], ['warning', 'Warning']]) {
    await action(`ui_notification_${key}`, () => page.locator(`#game-host [data-action="notify-${key}"]`).click());
    await expect(page.locator('.game-toast')).toHaveAttribute('data-kind', key);
  }
});

test('closing and relaunching Chrome restores blobs, links and names in the same real profile', async ({}, testInfo) => {
  const profile = testInfo.outputPath('chrome-profile');
  let context;
  const launch = async () => chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1500, height: 1050 }, acceptDownloads: true });
  try {
    context = await launch();
    let page = await context.newPage();
    await open(page);
    await importSounds(page, [audioFile('persistent.wav')]);
    await connect(page, cards(page).first(), 'ui_start_click', 'persistent.wav');
    await page.locator('[data-view="export"]').click();
    await page.getByLabel('Filename for ui_start_click', { exact: true }).fill('SavedStart');
    await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
    await context.close();
    context = await launch();
    page = await context.newPage();
    await open(page);
    await expect(cards(page)).toHaveCount(1);
    await expect(slot(page, 'ui_start_click')).toContainText('persistent.wav');
    expect(await page.evaluate(() => window.__audioStarts.length)).toBe(0);
    await page.getByRole('button', { name: /Boot screen action/ }).click();
    await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(1);
    await page.locator('[data-view="export"]').click();
    await expect(page.getByLabel('Filename for ui_start_click', { exact: true })).toHaveValue('SavedStart');
    const entries = zipEntries(await download(page, page.locator('#export-zip'), 'zip'));
    expect([...entries.keys()]).toEqual(['SavedStart.wav']);
    expect(entries.get('SavedStart.wav')).toEqual(clickBytes);
  } finally {
    if (context) await context.close();
  }
});

test('stand and keyboard connections share assignments and wires follow visible port centers', async ({ page }) => {
  await open(page);
  await importSounds(page);
  const first = cards(page).filter({ hasText: 'click.wav' });
  const second = cards(page).filter({ hasText: 'hover.wav' });
  const gameInput = page.locator('#game-host .port--input[data-event="ui_start_click"]');
  const listInput = page.locator('#slot-list .port--input[data-event="ui_start_click"]');

  async function expectWire(output, input) {
    await expect(page.locator('#wires path:not(.wire-preview)')).toHaveCount(1);
    await expect.poll(async () => {
      const [from, to, d] = await Promise.all([
        output.boundingBox(), input.boundingBox(), page.locator('#wires path:not(.wire-preview)').getAttribute('d')
      ]);
      const values = d.match(/-?\d+(?:\.\d+)?/g).map(Number);
      return Math.max(
        Math.abs(values[0] - (from.x + from.width / 2)),
        Math.abs(values[1] - (from.y + from.height / 2)),
        Math.abs(values.at(-2) - (to.x + to.width / 2)),
        Math.abs(values.at(-1) - (to.y + to.height / 2))
      );
    }).toBeLessThan(0.8);
  }

  const output = first.locator('.port--output');
  await gameInput.scrollIntoViewIfNeeded();
  const from = await output.boundingBox();
  const to = await gameInput.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(slot(page, 'ui_start_click')).toContainText('click.wav');
  await expect(gameInput).toHaveClass(/is-connected/);
  await expectWire(output, gameInput);
  expect(await page.evaluate(() => window.__audioStarts.length)).toBe(0);
  await page.getByRole('button', { name: /Boot screen action/ }).click();
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(1);
  expect(await page.evaluate(() => window.__audioStarts[0].duration)).toBeCloseTo(0.12, 2);

  // This uses native button activation, without synthesizing pointer or assignment events.
  const replacementOutput = second.locator('.port--output');
  await replacementOutput.focus();
  await page.keyboard.press('Enter');
  await listInput.focus();
  await page.keyboard.press('Enter');
  await expect(slot(page, 'ui_start_click')).toContainText('hover.wav');
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(1);
  await expectWire(replacementOutput, listInput);
  expect(await page.evaluate(() => window.__audioStarts.length)).toBe(1);
  await page.getByRole('button', { name: /Boot screen action/ }).click();
  await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(2);
  expect(await page.evaluate(() => window.__audioStarts[1].duration)).toBeCloseTo(0.24, 2);

  const before = await second.boundingBox();
  const viewport = await page.locator('#sound-viewport').boundingBox();
  const handle = await second.locator('.sound-card__name').boundingBox();
  const targetTop = viewport.y + viewport.height - before.height - 20;
  await page.mouse.move(handle.x + 25, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x - 35, handle.y + handle.height / 2 + targetTop - before.y, { steps: 20 });
  await page.mouse.up();
  await expect.poll(async () => (await second.boundingBox()).y).toBeGreaterThan(before.y + 100);
  await expectWire(replacementOutput, listInput);

  await page.setViewportSize({ width: 1280, height: 850 });
  await expect(page.locator('#wires path')).toHaveCount(0);
  await replacementOutput.scrollIntoViewIfNeeded();
  await expect.poll(() => page.locator('#sound-viewport').evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expectWire(replacementOutput, listInput);
  await page.locator('#sound-viewport').evaluate(element => { element.scrollTop = 0; });
  await expect(page.locator('#wires path')).toHaveCount(0);
  await replacementOutput.scrollIntoViewIfNeeded();
  await expectWire(replacementOutput, listInput);
  await page.setViewportSize({ width: 1500, height: 1050 });
  await expectWire(replacementOutput, listInput);
});

test('file drop imports multiple browser Files and dropping elsewhere preserves the workspace', async ({ page }) => {
  await open(page);
  const transfer = await page.evaluateHandle(files => {
    const data = new DataTransfer();
    for (const file of files) data.items.add(new File([new Uint8Array(file.bytes)], file.name, { type: 'audio/wav' }));
    return data;
  }, [{ name: 'dropped-click.wav', bytes: [...clickBytes] }, { name: 'dropped-hover.wav', bytes: [...hoverBytes] }]);
  try {
    await page.locator('#sound-viewport').dispatchEvent('dragenter', { dataTransfer: transfer });
    await expect(page.locator('#sound-viewport')).toHaveClass(/is-dropping/);
    await page.locator('#sound-viewport').dispatchEvent('drop', { dataTransfer: transfer });
    await expect(cards(page)).toHaveCount(2);
    await expect(page.locator('#sound-viewport')).not.toHaveClass(/is-dropping/);
    await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
    const first = cards(page).filter({ hasText: 'dropped-click.wav' });
    await expect(first.locator('.sound-card__duration')).toHaveText('0.12');
    await expect(cards(page).filter({ hasText: 'dropped-hover.wav' }).locator('.sound-card__duration')).toHaveText('0.24');
    await first.getByRole('button', { name: 'Preview dropped-click.wav', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(1);
    await connect(page, first, 'ui_start_click', 'dropped-click.wav');

    const outsideDrop = await page.locator('.app-header').evaluate((target, bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], 'outside.wav', { type: 'audio/wav' }));
      const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data });
      target.dispatchEvent(event);
      return { defaultPrevented: event.defaultPrevented, url: location.href };
    }, [...wav(0.18, 880)]);
    expect(outsideDrop.defaultPrevented).toBe(true);
    expect(outsideDrop.url).toBe(appUrl);
    await expect(page).toHaveURL(appUrl);
    await expect(page.locator('#toast')).toContainText('Drop audio files into the sound field');
    await expect(cards(page)).toHaveCount(2);
    await expect(slot(page, 'ui_start_click')).toContainText('dropped-click.wav');
    await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(1);
    await page.getByRole('button', { name: /Boot screen action/ }).click();
    await expect.poll(() => page.evaluate(() => window.__audioStarts.length)).toBe(2);
    expect(await page.evaluate(() => window.__audioStarts[1].duration)).toBeCloseTo(0.12, 2);
    await page.locator('[data-view="export"]').click();
    const entries = zipEntries(await download(page, page.locator('#export-zip'), 'zip'));
    expect([...entries.keys()]).toEqual(['ui_start_click.wav']);
    expect(entries.get('ui_start_click.wav')).toEqual(clickBytes);
  } finally {
    await transfer.dispose();
  }
});
