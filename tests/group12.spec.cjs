const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');

const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;

function audio(name, duration = 0.12, frequency = 440, amplitude = 8000) {
  const sampleRate = 22050;
  const samples = Math.round(sampleRate * duration);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24); buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin(i * Math.PI * 2 * frequency / sampleRate) * amplitude), 44 + i * 2);
  return { name, mimeType: 'audio/wav', buffer };
}

const firstAudio = audio('Écho-Click.wav');
const secondAudio = audio('second-hover.wav', 0.24, 660);
const thirdAudio = audio('unused.wav', 0.36, 880);
const cards = page => page.locator('.sound-card[data-sound-id]');
const card = (page, name) => cards(page).filter({ has: page.getByRole('heading', { name, exact: true }) });
const slot = (page, id) => page.locator(`#slot-list .event-slot[data-event="${id}"]`);
const startButton = page => page.locator('#game-host').getByRole('button', { name: /Boot screen action/ });

async function open(page) {
  await page.addInitScript(observeEvents);
  await page.addInitScript(() => {
    window.__group12Starts = [];
    window.__group12Pending = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.__group12Starts.push({ duration: this.buffer?.duration });
      return start.apply(this, args);
    };
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (...args) {
      window.__group12Pending++;
      try { return await decode.apply(this, args); }
      finally { window.__group12Pending--; }
    };
  });
  await page.goto(appUrl);
  await expect(page.locator('#add-files')).toBeEnabled();
  await expect(page.locator('#slot-list .event-slot')).toHaveCount(29);
}

async function importAudio(page, files = [firstAudio, secondAudio, thirdAudio]) {
  await page.locator('#file-input').setInputFiles(files);
  await expect(cards(page)).toHaveCount(files.length);
  await saved(page);
}

async function saved(page) {
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
}

async function state(page) {
  await expect(page.locator('body')).toHaveAttribute('data-save-state', /^(saved|ready)$/);
  return page.evaluate(async () => {
    const value = await SFXMedia.createStore().load();
    return { ...value, sounds: await Promise.all(value.sounds.map(async sound => ({
      ...sound, blob: sound.blob ? Array.from(new Uint8Array(await sound.blob.arrayBuffer())) : null
    }))) };
  });
}

async function assign(page, name, eventId) {
  await card(page, name).locator('.port--output').press('Enter');
  await slot(page, eventId).locator('.port--input').press('Enter');
  await expect(slot(page, eventId)).toContainText(name);
  await saved(page);
}

async function positions(page) {
  return cards(page).evaluateAll(elements => Object.fromEntries(elements.map(element => [
    element.dataset.soundId, { left: element.style.left, top: element.style.top, width: element.offsetWidth, height: element.offsetHeight }
  ])));
}

async function download(page, button, extension) {
  const pending = page.waitForEvent('download');
  await button.click();
  const result = await pending;
  expect(result.suggestedFilename()).toMatch(new RegExp(`\\.${extension}$`, 'i'));
  expect(await result.failure()).toBeNull();
  const stream = await result.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function zipEntries(bytes) {
  const entries = new Map();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    expect(bytes.readUInt16LE(offset + 8)).toBe(0);
    const size = bytes.readUInt32LE(offset + 18);
    const nameSize = bytes.readUInt16LE(offset + 26);
    const extraSize = bytes.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = bytes.subarray(nameStart, nameStart + nameSize).toString('utf8');
    const dataStart = nameStart + nameSize + extraSize;
    expect(entries.has(name)).toBe(false);
    entries.set(name, bytes.subarray(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  expect(bytes.readUInt32LE(offset)).toBe(0x02014b50);
  expect(bytes.readUInt32LE(bytes.length - 22)).toBe(0x06054b50);
  return entries;
}

async function settleAudio(page) {
  await expect.poll(() => page.evaluate(() => window.__group12Pending)).toBe(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test('search dims nonmatches without moving cards, changing selection or creating history', async ({ page }) => {
  await open(page);
  await importAudio(page);
  await card(page, firstAudio.name).locator('.sound-card__header').click();
  const before = await positions(page);
  const selectedShadow = await card(page, firstAudio.name).evaluate(element => getComputedStyle(element).boxShadow);
  const stored = await state(page);
  await page.locator('#sound-search').fill('ÉCHO-click');
  await expect(card(page, firstAudio.name)).toHaveClass(/is-search-match/);
  await expect(card(page, firstAudio.name)).toHaveClass(/is-selected/);
  await expect(card(page, secondAudio.name)).toHaveClass(/is-filtered-out/);
  await expect(card(page, firstAudio.name)).not.toHaveCSS('box-shadow', 'none');
  await expect.poll(() => card(page, firstAudio.name).evaluate(element => getComputedStyle(element).boxShadow)).not.toBe(selectedShadow);
  await expect.poll(() => card(page, secondAudio.name).evaluate(element => Number(getComputedStyle(element).opacity))).toBeLessThan(0.25);
  expect(await positions(page)).toEqual(before);
  expect(await state(page)).toEqual(stored);

  await page.locator('#sound-search').fill('nothing-matches');
  await expect(page.locator('.sound-card.is-filtered-out')).toHaveCount(3);
  await expect(page.locator('.sound-card.is-search-match')).toHaveCount(0);
  await page.locator('#sound-search').fill('');
  await expect(page.locator('.sound-card.is-filtered-out')).toHaveCount(0);
  await expect(page.locator('.sound-card.is-search-match')).toHaveCount(0);
  await expect(card(page, firstAudio.name)).toHaveClass(/is-selected/);
  expect(await positions(page)).toEqual(before);
  await page.locator('#sound-search').fill('native text undo');
  await page.locator('#sound-search').press('Control+z');
  await expect(cards(page)).toHaveCount(3);
  expect(await state(page)).toEqual(stored);
});

test('favorites persist and filters combine with filename search and current assignments', async ({ page }) => {
  await open(page);
  await importAudio(page);
  const filters = page.getByRole('group', { name: 'Sound filter' });
  const all = filters.getByRole('radio', { name: 'All' });
  const favorites = filters.getByRole('radio', { name: 'Favorites' });
  const unused = filters.getByRole('radio', { name: 'Unused' });
  await expect(all).toBeChecked();
  await card(page, firstAudio.name).locator('.sound-card__favorite').click();
  await expect(card(page, firstAudio.name).locator('.sound-card__favorite')).toHaveAttribute('aria-pressed', 'true');
  await assign(page, secondAudio.name, 'ui_start_click');
  const before = await positions(page);
  await filters.getByText('Favorites', { exact: true }).click();
  await expect(favorites).toBeChecked();
  await expect(card(page, firstAudio.name)).not.toHaveClass(/is-filtered-out/);
  await expect(card(page, secondAudio.name)).toHaveClass(/is-filtered-out/);
  await page.locator('#sound-search').fill('unused');
  await expect(page.locator('.sound-card.is-filtered-out')).toHaveCount(3);
  await page.locator('#sound-search').fill('');
  await page.locator('#sound-search').press('Tab');
  await expect(favorites).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(unused).toBeFocused();
  await expect(unused).toBeChecked();
  await expect(card(page, firstAudio.name)).not.toHaveClass(/is-filtered-out/);
  await expect(card(page, secondAudio.name)).toHaveClass(/is-filtered-out/);
  await expect(card(page, thirdAudio.name)).not.toHaveClass(/is-filtered-out/);
  expect(await positions(page)).toEqual(before);
  await saved(page);
  await page.reload();
  await expect(cards(page)).toHaveCount(3);
  await expect(all).toBeChecked();
  await expect(page.locator('.sound-card.is-filtered-out')).toHaveCount(0);
  await expect(card(page, firstAudio.name).locator('.sound-card__favorite')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, secondAudio.name).locator('.sound-card__favorite')).toHaveAttribute('aria-pressed', 'false');
});

test('one undo restores a batch deletion with audio and links; a new change discards redo', async ({ page }) => {
  await open(page);
  await importAudio(page);
  await assign(page, firstAudio.name, 'ui_start_click');
  await assign(page, firstAudio.name, 'ui_start_hover');
  await assign(page, secondAudio.name, 'ui_tab_select');
  await card(page, firstAudio.name).locator('.sound-card__header').click();
  await card(page, secondAudio.name).locator('.sound-card__header').click({ modifiers: ['Control'] });
  const before = await state(page);
  await page.locator('#delete-selected').click();
  await page.locator('#delete-dialog button[value="delete"]').click();
  await expect(cards(page)).toHaveCount(1);
  await expect(page.locator('#slot-list .event-slot.is-connected')).toHaveCount(0);
  await page.locator('#undo').click();
  await expect(cards(page)).toHaveCount(3);
  expect(await state(page)).toEqual(before);
  await page.locator('#redo').click();
  await expect(cards(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(cards(page)).toHaveCount(3);
  await card(page, thirdAudio.name).locator('.sound-card__favorite').click();
  await expect(page.locator('#redo')).toBeDisabled();
  await saved(page);
  await page.reload();
  await expect(cards(page)).toHaveCount(3);
  await expect(slot(page, 'ui_start_click')).toContainText(firstAudio.name);
  await startButton(page).click();
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBe(2);
  expect((await state(page)).sounds.find(sound => sound.name === firstAudio.name).blob).toEqual([...firstAudio.buffer]);
});

test('group drag and clear each occupy one history step, and rename undo updates exported names', async ({ page }) => {
  await open(page);
  await importAudio(page);
  await assign(page, firstAudio.name, 'ui_start_click');
  await card(page, firstAudio.name).locator('.sound-card__header').click();
  await card(page, secondAudio.name).locator('.sound-card__header').click({ modifiers: ['Control'] });
  const before = await positions(page);
  const handle = await card(page, firstAudio.name).locator('.sound-card__name').boundingBox();
  await page.mouse.move(handle.x + 8, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 43, handle.y + handle.height / 2 + 30, { steps: 12 });
  await page.mouse.up();
  const moved = await positions(page);
  expect(moved).not.toEqual(before);
  const firstId = await card(page, firstAudio.name).getAttribute('data-sound-id');
  const secondId = await card(page, secondAudio.name).getAttribute('data-sound-id');
  expect(parseFloat(moved[firstId].left) - parseFloat(before[firstId].left)).toBeCloseTo(parseFloat(moved[secondId].left) - parseFloat(before[secondId].left), 5);
  expect(parseFloat(moved[firstId].top) - parseFloat(before[firstId].top)).toBeCloseTo(parseFloat(moved[secondId].top) - parseFloat(before[secondId].top), 5);
  await page.locator('#undo').click();
  expect(await positions(page)).toEqual(before);
  await page.locator('#redo').click();
  expect(await positions(page)).toEqual(moved);
  await page.locator('[data-view="export"]').click();
  const name = page.getByLabel('Filename for ui_start_click', { exact: true });
  await name.pressSequentially('renamed');
  await name.blur();
  await expect(page.locator('tr[data-event="ui_start_click"]')).toContainText('renamed.wav');
  await page.keyboard.press('Control+z');
  await expect(name).toHaveValue('');
  await expect(page.locator('tr[data-event="ui_start_click"]')).toContainText('ui_start_click.wav');
  await page.keyboard.press('Control+Shift+z');
  await expect(name).toHaveValue('renamed');
  await page.locator('[data-view="stand"]').click();
  const beforeClear = await state(page);
  await page.locator('#clear-sounds').click();
  await page.locator('#delete-dialog button[value="delete"]').click();
  await expect(cards(page)).toHaveCount(0);
  await page.locator('#undo').click();
  await expect(cards(page)).toHaveCount(3);
  expect(await state(page)).toEqual(beforeClear);
  await page.locator('#redo').click();
  await expect(cards(page)).toHaveCount(0);
});

test('explicit silence is undoable, survives reload and suppresses audio while retaining event feedback', async ({ page }) => {
  await open(page);
  await importAudio(page, [firstAudio]);
  await assign(page, firstAudio.name, 'ui_start_click');
  await slot(page, 'ui_start_click').locator('.event-slot__silence').click();
  await expect(slot(page, 'ui_start_click')).toContainText('Keep silent');
  await expect(slot(page, 'ui_start_click')).not.toHaveClass(/is-connected/);
  let stored = await state(page);
  expect(stored.silentEvents).toContain('ui_start_click');
  expect(stored.assignments.ui_start_click).toBeUndefined();
  await page.locator('#undo').click();
  await expect(slot(page, 'ui_start_click')).toContainText(firstAudio.name);
  await page.keyboard.press('Control+Shift+z');
  await expect(slot(page, 'ui_start_click')).toContainText('Keep silent');
  await saved(page);
  await page.reload();
  await expect(slot(page, 'ui_start_click')).toContainText('Keep silent');
  await startButton(page).click();
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_start_click'))).toBe(true);
  await settleAudio(page);
  expect(await page.evaluate(() => window.__group12Starts)).toEqual([]);
  await slot(page, 'ui_start_click').locator('.event-slot__silence').click();
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  stored = await state(page);
  expect(stored.silentEvents).not.toContain('ui_start_click');
  await slot(page, 'ui_start_click').locator('.event-slot__silence').click();
  await card(page, firstAudio.name).locator('.port--output').press('Enter');
  await slot(page, 'ui_start_click').locator('.port--input').press('Enter');
  expect((await state(page)).silentEvents).toContain('ui_start_click');
  await page.keyboard.press('Escape');
  await slot(page, 'ui_start_click').locator('.event-slot__silence').click();
  await assign(page, firstAudio.name, 'ui_start_click');
  expect((await state(page)).silentEvents).not.toContain('ui_start_click');
});

test('audition candidates play on the stand while saved assignments and exports remain unchanged until apply', async ({ page }) => {
  await open(page);
  await importAudio(page);
  await assign(page, firstAudio.name, 'ui_start_click');
  await page.locator('#sound-search').fill('second-hover');
  const before = await state(page);
  await slot(page, 'ui_start_click').locator('.event-slot__audition').click();
  await expect(page.locator('#audition-panel')).toBeVisible();
  await expect(page.locator('#audition-name')).toContainText('Start');
  await expect(page.locator('#audition-source')).toContainText(secondAudio.name);
  expect(await state(page)).toEqual(before);
  await startButton(page).click();
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBe(1);
  expect(await page.evaluate(() => window.__group12Starts[0].duration)).toBeCloseTo(0.24, 2);
  await page.locator('[data-view="export"]').click();
  await expect(page.locator('tr[data-event="ui_start_click"]')).toContainText(firstAudio.name);
  await expect(page.locator('tr[data-event="ui_start_click"]')).not.toContainText(secondAudio.name);
  await page.locator('[data-view="stand"]').click();
  await slot(page, 'ui_start_click').locator('.event-slot__audition').click();
  await page.locator('#audition-apply').click();
  await expect(slot(page, 'ui_start_click')).toContainText(secondAudio.name);
  await expect(page.locator('#audition-panel')).toBeHidden();
  await page.locator('#undo').click();
  await expect(slot(page, 'ui_start_click')).toContainText(firstAudio.name);
  await slot(page, 'ui_start_click').locator('.event-slot__silence').click();
  const silent = await state(page);
  await expect(slot(page, 'ui_start_click').locator('.event-slot__audition')).toBeDisabled();
  await expect(page.locator('#audition-panel')).toBeHidden();
  await expect(slot(page, 'ui_start_click')).toContainText('Keep silent');
  expect(await state(page)).toEqual(silent);
});

test('audition arrows keep working after playground clicks without moving focus or changing saved assignments', async ({ page }) => {
  await open(page);
  await importAudio(page);
  const before = await state(page);
  await slot(page, 'ui_start_click').locator('.event-slot__audition').click();
  await startButton(page).click();
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBe(1);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#audition-source')).toContainText(secondAudio.name);
  await expect(startButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBe(2);
  expect(await page.evaluate(() => window.__group12Starts.at(-1).duration)).toBeCloseTo(0.24, 2);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#audition-source')).toContainText(firstAudio.name);
  await page.locator('#game-host').getByRole('button', { name: 'Just btn', exact: true }).click();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#audition-source')).toContainText(secondAudio.name);
  await page.locator('#game-host').getByRole('button', { name: 'Open dialog', exact: true }).click();
  const close = page.getByRole('dialog', { name: 'Dialog', exact: true }).getByRole('button', { name: 'Close dialog' });
  await expect(close).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#audition-source')).toContainText(thirdAudio.name);
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#audition-source')).toContainText(secondAudio.name);
  expect(await state(page)).toEqual(before);
  await page.locator('#audition-apply').click();
  await expect(slot(page, 'ui_start_click')).toContainText(secondAudio.name);
  await expect(page.locator('#audition-panel')).toBeHidden();
});

test('audition shortcuts preserve text editing, native controls, tabs and card movement', async ({ page }) => {
  await open(page);
  await importAudio(page);
  await slot(page, 'ui_start_click').locator('.event-slot__audition').click();
  const candidate = await page.locator('#audition-source').textContent();
  const search = page.locator('#sound-search');
  await search.fill('.wav');
  await search.press('ArrowLeft');
  expect(await search.evaluate(node => node.selectionStart)).toBe(3);
  await expect(page.locator('#audition-source')).toHaveText(candidate);
  const slider = page.locator('#game-host').getByRole('slider');
  await slider.fill('50');
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('51');
  await expect(page.locator('#audition-source')).toHaveText(candidate);
  const tab = page.locator('#game-host').getByRole('tab', { name: 'Tab 1', exact: true });
  await tab.press('ArrowRight');
  await expect(page.locator('#game-host').getByRole('tab', { name: 'Tab 2', exact: true })).toBeFocused();
  await expect(page.locator('#audition-source')).toHaveText(candidate);
  await page.locator('#game-host .game-select-trigger').click();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('option', { name: 'Option 3', exact: true })).toBeFocused();
  await expect(page.locator('#audition-source')).toHaveText(candidate);
  await startButton(page).click();
  await page.keyboard.press('Control+ArrowRight');
  await expect(page.locator('#audition-source')).toHaveText(candidate);
  const heading = card(page, firstAudio.name).locator('.sound-card__header');
  const before = await positions(page);
  await heading.press('ArrowRight');
  expect(await positions(page)).not.toEqual(before);
  await expect(page.locator('#audition-source')).toHaveText(candidate);
  await startButton(page).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#audition-panel')).toBeHidden();
});

test('audition controls stay left of two compact filename rows and the event title', async ({ page }) => {
  await open(page);
  const name = 'A-long-original-sound-filename-'.repeat(8) + '.wav';
  await importAudio(page, [audio(name), secondAudio]);
  await assign(page, name, 'ui_start_click');
  await slot(page, 'ui_start_click').locator('.event-slot__audition').click();
  for (const width of [1100, 1500]) {
    await page.setViewportSize({ width, height: 1050 });
    const controls = await page.locator('.audition-actions').boundingBox();
    const details = await page.locator('.audition-details').boundingBox();
    const title = await page.locator('#audition-name').boundingBox();
    expect(controls.x).toBe(12);
    expect(controls.x + controls.width).toBeLessThan(details.x);
    expect(details.x + details.width).toBeLessThan(title.x);
    expect((await page.locator('#audition-panel').boundingBox()).height).toBeLessThan(55);
    await expect(page.locator('#audition-source')).toHaveText(`Candidate: ${name}`);
    await expect(page.locator('#audition-current')).toHaveText(`Saved: ${name}`);
    await expect(page.locator('#audition-source')).toHaveAttribute('title', `Candidate: ${name}`);
    expect(await page.locator('#audition-source').evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  }
});

test('candidate keyboard navigation excludes unreadable audio and handles empty search results', async ({ page }) => {
  await open(page);
  await importAudio(page, [firstAudio, secondAudio, { name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('not an audio file') }]);
  await slot(page, 'ui_start_click').locator('.event-slot__audition').click();
  await expect(page.locator('#audition-source')).toContainText(firstAudio.name);
  await page.locator('#audition-next').press('ArrowRight');
  await expect(page.locator('#audition-source')).toContainText(secondAudio.name);
  await page.locator('#audition-next').click();
  await expect(page.locator('#audition-source')).toContainText(firstAudio.name);
  await page.locator('#audition-prev').click();
  await expect(page.locator('#audition-source')).toContainText(secondAudio.name);
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  await page.locator('#sound-search').fill('broken');
  await expect(page.locator('#audition-source')).toContainText('No candidates available');
  await expect(page.locator('#audition-apply')).toBeDisabled();
  await expect(page.locator('#audition-next')).toBeDisabled();
  await startButton(page).click();
  await settleAudio(page);
  expect(await page.evaluate(() => window.__group12Starts)).toEqual([]);
  await page.locator('#audition-cancel').click();
  await expect(page.locator('#audition-panel')).toBeHidden();
  expect((await state(page)).assignments).toEqual({});
});

test('Save tracks portable project edits and Ctrl+S downloads the current workspace', async ({ page }) => {
  await open(page);
  const save = page.getByRole('button', { name: 'Save', exact: true, includeHidden: true });
  await expect(save).toHaveClass(/button--outline/);
  await importAudio(page, [firstAudio]);
  await expect(save).toHaveClass(/button--primary/);
  await page.getByRole('button', { name: 'Undo action' }).click();
  await expect(save).toHaveClass(/button--outline/);
  await page.getByRole('button', { name: 'Redo action' }).click();
  await expect(save).toHaveClass(/button--primary/);

  await assign(page, firstAudio.name, 'ui_start_click');
  await page.locator('[data-view="export"]').click();
  const filename = page.getByLabel('Filename for ui_start_click', { exact: true });
  await filename.fill('  custom-start  ');
  const pending = page.waitForEvent('download');
  await filename.press('Control+s');
  const project = await pending;
  expect(project.suggestedFilename()).toBe('project.sfxproj');
  expect(await project.failure()).toBeNull();
  await expect(filename).toHaveValue('custom-start');
  await expect(save).toHaveClass(/button--outline/);

  await filename.fill('another-name');
  await page.locator('[data-view="stand"]').click();
  await expect(save).toHaveClass(/button--primary/);
  await page.locator('#project-input').setInputFiles(await project.path());
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await expect(save).toHaveClass(/button--outline/);
  await page.locator('[data-view="export"]').click();
  await expect(filename).toHaveValue('custom-start');
});

test('portable project restores metadata, workspace toggles and original bytes in a clean profile', async ({ page, browser }) => {
  await open(page);
  await importAudio(page);
  await assign(page, firstAudio.name, 'ui_start_click');
  await assign(page, firstAudio.name, 'ui_start_hover');
  await slot(page, 'ui_tab_select').locator('.event-slot__silence').click();
  await card(page, firstAudio.name).locator('.sound-card__favorite').click();
  const handle = card(page, secondAudio.name).locator('.sound-card__header');
  await handle.focus();
  await handle.press('ArrowRight');
  await handle.press('ArrowDown');
  await page.getByRole('button', { name: 'Wires', exact: true }).click();
  await page.getByRole('button', { name: 'Snap cards to grid', exact: true }).click();
  await page.locator('[data-view="export"]').click();
  await page.getByLabel('Filename for ui_start_click', { exact: true }).fill('custom-start');
  await page.getByLabel('Filename for ui_start_click', { exact: true }).blur();
  const before = await state(page);
  await page.locator('[data-view="stand"]').click();
  const project = await download(page, page.locator('#save-project'), 'sfxproj');
  const clean = await browser.newContext({ viewport: { width: 1500, height: 1050 }, acceptDownloads: true });
  try {
    const restored = await clean.newPage();
    await open(restored);
    await expect(cards(restored)).toHaveCount(0);
    await restored.locator('#project-input').setInputFiles({ name: 'restored.sfxproj', mimeType: 'application/octet-stream', buffer: project });
    await expect(cards(restored)).toHaveCount(3);
    await expect(restored.getByRole('button', { name: 'Wires', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(restored.getByRole('button', { name: 'Snap cards to grid', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(restored.locator('#wires path[data-event]')).toHaveCount(0);
    const after = await state(restored);
    expect(after.assignments).toEqual(before.assignments);
    expect(after.overrides).toEqual(before.overrides);
    expect(after.silentEvents).toEqual(before.silentEvents);
    expect(after).toMatchObject({ wiresVisible: false, snapToGrid: false });
    for (const original of before.sounds) {
      const sound = after.sounds.find(candidate => candidate.id === original.id);
      expect(sound).toMatchObject({ name: original.name, position: original.position, duration: original.duration, blob: original.blob });
      expect(sound.favorite === true).toBe(original.favorite === true);
    }
    await expect(card(restored, firstAudio.name).locator('.sound-card__favorite')).toHaveAttribute('aria-pressed', 'true');
    await expect(slot(restored, 'ui_tab_select')).toContainText('Keep silent');
    await startButton(restored).click();
    await expect.poll(() => restored.evaluate(() => window.__group12Starts.length)).toBe(2);
    await restored.locator('[data-view="export"]').click();
    const exported = zipEntries(await download(restored, restored.locator('#export-zip'), 'zip'));
    expect([...exported.keys()].sort()).toEqual(['custom-start.wav', 'ui_start_hover.wav']);
    expect(exported.get('custom-start.wav')).toEqual(firstAudio.buffer);
    expect(exported.get('ui_start_hover.wav')).toEqual(firstAudio.buffer);
  } finally { await clean.close(); }
});

test('corrupt, truncated and unsupported projects cannot replace the current workspace; cancellation preserves it', async ({ page }) => {
  await open(page);
  await importAudio(page);
  await assign(page, firstAudio.name, 'ui_start_click');
  const before = await state(page);
  const project = await download(page, page.locator('#save-project'), 'sfxproj');
  const corrupt = Buffer.from(project);
  corrupt[corrupt.length - 1] ^= 0xff;
  const unsupported = Buffer.from(project);
  unsupported.writeUInt32LE(2, 8);
  for (const buffer of [Buffer.from('{broken json'), corrupt, project.subarray(0, project.length - 1), unsupported]) {
    await page.locator('#project-input').setInputFiles({ name: 'invalid.sfxproj', mimeType: 'application/octet-stream', buffer });
    await expect(page.locator('#toast')).toContainText(/project|format|version|corrupted|checksum/i);
    await expect(page.locator('#toast')).toHaveClass(/is-error/);
    await expect(page.locator('#open-project')).toBeEnabled();
    await expect(page.locator('#project-replace-dialog')).toBeHidden();
    expect(await state(page)).toEqual(before);
    await expect(cards(page)).toHaveCount(3);
  }
  await page.locator('#project-input').setInputFiles({ name: 'valid.sfxproj', mimeType: 'application/octet-stream', buffer: project });
  await expect(page.locator('#project-replace-dialog')).toBeVisible();
  await page.locator('#project-replace-dialog button[value="cancel"]').click();
  await expect(page.locator('#project-replace-dialog')).toBeHidden();
  expect(await state(page)).toEqual(before);
});

test('malformed optional metadata with valid audio and checksums preserves the current cards, history and storage', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await importAudio(page, [firstAudio]);
  await assign(page, firstAudio.name, 'ui_start_click');
  const before = await state(page);
  const geometry = await positions(page);
  const original = await download(page, page.locator('#save-project'), 'sfxproj');
  for (const field of ['colorIndex', 'error']) {
    const bytes = await page.evaluate(({ bytes, field }) => {
      const data = new Uint8Array(bytes);
      const view = new DataView(data.buffer);
      const length = view.getUint32(12, true);
      const metadata = JSON.parse(new TextDecoder().decode(data.subarray(24, 24 + length)));
      metadata.workspace.sounds[0][field] = { valueOf: null, toString: null };
      const manifest = new TextEncoder().encode(JSON.stringify(metadata));
      const header = data.slice(0, 24);
      const headerView = new DataView(header.buffer);
      headerView.setUint32(12, manifest.length, true);
      headerView.setUint32(16, SFXCore.crc32(manifest), true);
      return [...header, ...manifest, ...data.subarray(24 + length)];
    }, { bytes: [...original], field });
    await page.locator('#project-input').setInputFiles({ name: 'invalid-metadata.sfxproj', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
    await expect(page.locator('#open-project')).toBeEnabled();
    await expect(page.locator('#project-replace-dialog')).toBeHidden();
    await expect(page.locator('#toast')).toHaveClass(/is-error/);
    await expect(cards(page)).toHaveCount(1);
    expect(await positions(page)).toEqual(geometry);
    expect(await state(page)).toEqual(before);
  }
  await page.locator('#undo').click();
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  expect(errors).toEqual([]);
});

test('a rendering failure while applying a project restores the current workspace and history', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await importAudio(page, [firstAudio]);
  const original = await download(page, page.locator('#save-project'), 'sfxproj');
  await page.locator('#file-input').setInputFiles(secondAudio);
  await expect(cards(page)).toHaveCount(2);
  await saved(page);
  await assign(page, secondAudio.name, 'ui_start_click');
  const before = await state(page);
  const geometry = await positions(page);
  await page.locator('#project-input').setInputFiles({ name: 'valid.sfxproj', mimeType: 'application/octet-stream', buffer: original });
  await expect(page.locator('#project-replace-dialog')).toBeVisible();
  await page.evaluate(() => {
    const create = document.createElement;
    document.createElement = function (tag, ...args) {
      if (tag === 'article') { document.createElement = create; throw new Error('Simulated rendering failure'); }
      return create.call(this, tag, ...args);
    };
  });
  await page.locator('#project-replace-dialog button[value="open"]').click();
  await expect(page.locator('#toast')).toHaveClass(/is-error/);
  await expect(page.locator('#toast')).toContainText('Could not open project');
  await expect(cards(page)).toHaveCount(2);
  expect(await positions(page)).toEqual(geometry);
  expect(await state(page)).toEqual(before);
  await page.locator('#undo').click();
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  expect(errors).toEqual([]);
});

test('save-before-replace downloads the current project and opening a project resets session history', async ({ page, browser }) => {
  await open(page);
  await importAudio(page, [firstAudio]);
  await assign(page, firstAudio.name, 'ui_start_click');
  const firstProject = await download(page, page.locator('#save-project'), 'sfxproj');
  await page.locator('#file-input').setInputFiles(secondAudio);
  await expect(cards(page)).toHaveCount(2);
  await assign(page, secondAudio.name, 'ui_start_click');
  await page.locator('#project-input').setInputFiles({ name: 'first.sfxproj', mimeType: 'application/octet-stream', buffer: firstProject });
  await expect(page.locator('#project-replace-dialog')).toBeVisible();
  const backup = await download(page, page.locator('#project-replace-dialog button[value="save"]'), 'sfxproj');
  await expect(cards(page)).toHaveCount(1);
  await expect(slot(page, 'ui_start_click')).toContainText(firstAudio.name);
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('#redo')).toBeDisabled();
  const clean = await browser.newContext({ viewport: { width: 1500, height: 1050 } });
  try {
    const backupPage = await clean.newPage();
    await open(backupPage);
    await backupPage.locator('#project-input').setInputFiles({ name: 'backup.sfxproj', mimeType: 'application/octet-stream', buffer: backup });
    await expect(cards(backupPage)).toHaveCount(2);
    await expect(slot(backupPage, 'ui_start_click')).toContainText(secondAudio.name);
    expect((await state(backupPage)).sounds.find(sound => sound.name === secondAudio.name).blob).toEqual([...secondAudio.buffer]);
  } finally { await clean.close(); }
});

test('Export table matches Events and uses an accent check for ready rows', async ({ page }) => {
  await open(page);
  const eventIds = rows => rows.evaluateAll(elements => elements.map(element => element.dataset.event));
  const eventsOrder = await eventIds(page.locator('#slot-list .event-slot'));
  await importAudio(page, [firstAudio]);
  await assign(page, firstAudio.name, 'ui_start_click');
  await slot(page, 'ui_start_hover').locator('.event-slot__silence').click();
  await page.locator('[data-view="export"]').click();
  expect(await eventIds(page.locator('#export-rows tr'))).toEqual(eventsOrder);

  const ready = page.locator('#export-rows tr[data-event="ui_start_click"]');
  const status = ready.locator('.export-status');
  await expect(status.getByRole('img', { name: 'Ready', exact: true })).toBeVisible();
  await expect(status).toHaveCSS('color', 'rgb(180, 201, 64)');
  await expect(status).toHaveText('');
  for (const id of ['ui_start_hover', 'ui_button_click']) {
    const cells = page.locator(`#export-rows tr[data-event="${id}"] td`);
    const source = cells.nth(2);
    const output = cells.nth(4);
    await expect(source).toHaveText('—');
    await expect(output).toHaveText('—');
    await expect(output).toHaveCSS('font-family', await source.evaluate(cell => getComputedStyle(cell).fontFamily));
  }
  const background = await ready.evaluate(row => getComputedStyle(row).backgroundColor);
  await ready.hover();
  await expect(ready).not.toHaveCSS('background-color', background);
  await ready.getByRole('textbox').fill('invalid/name');
  await expect(status).toHaveText('Invalid filename');
  await expect(status.locator('svg')).toBeHidden();
});

test('bundle audio, CSV and versioned manifest describe one snapshot including explicit silence', async ({ page }) => {
  await open(page);
  await importAudio(page, [firstAudio]);
  await assign(page, firstAudio.name, 'ui_start_click');
  await assign(page, firstAudio.name, 'ui_start_hover');
  await slot(page, 'ui_tab_select').locator('.event-slot__silence').click();
  await page.locator('[data-view="export"]').click();
  await page.getByLabel('Filename for ui_start_click', { exact: true }).fill('custom-start');
  await page.getByLabel('Filename for ui_start_click', { exact: true }).blur();
  const entries = zipEntries(await download(page, page.locator('#export-bundle'), 'zip'));
  expect([...entries.keys()].sort()).toEqual(['assignments.csv', 'manifest.json', 'audio/custom-start.wav', 'audio/ui_start_hover.wav'].sort());
  expect(entries.get('audio/custom-start.wav')).toEqual(firstAudio.buffer);
  expect(entries.get('audio/ui_start_hover.wav')).toEqual(firstAudio.buffer);
  const manifest = JSON.parse(entries.get('manifest.json').toString('utf8'));
  expect(manifest.schemaVersion).toBe(1);
  expect(manifest.events).toHaveLength(29);
  expect(new Set(manifest.events.map(event => event.eventId)).size).toBe(29);
  expect(manifest.events.find(event => event.eventId === 'ui_start_click')).toMatchObject({ status: 'ready', file: 'audio/custom-start.wav' });
  expect(manifest.events.find(event => event.eventId === 'ui_tab_select')).toMatchObject({ status: 'silent', file: null });
  expect(manifest.events.find(event => event.eventId === 'ui_button_click')).toMatchObject({ status: 'unassigned', file: null });
  for (const event of manifest.events) {
    if (event.file) expect(entries.has(event.file)).toBe(true);
    else expect(['silent', 'unassigned']).toContain(event.status);
  }
  const csv = entries.get('assignments.csv').toString('utf8');
  expect(csv).toContain('"ui_start_click"');
  expect(csv).toContain('"custom-start.wav"');
  expect(csv.split(/\r?\n/).find(line => line.includes('"ui_tab_select"'))).toContain('"silent"');
  await page.getByLabel('Filename for ui_start_hover', { exact: true }).fill('CUSTOM-START');
  await page.getByLabel('Filename for ui_start_hover', { exact: true }).blur();
  const downloads = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  await page.locator('#export-bundle').click();
  await expect(page.locator('#toast')).toContainText(/matches another event/i);
  await settleAudio(page);
  expect(downloads).toEqual([]);
});

test('game settings scrolling plays the shared assigned movement and boundary sounds', async ({ page }) => {
  await open(page);
  await importAudio(page);
  await assign(page, firstAudio.name, 'ui_scroll_step');
  await assign(page, secondAudio.name, 'ui_scroll_boundary');
  await page.locator('[data-view="game"]').click();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.evaluate(() => { window.__group12Starts.length = 0; window.__sfxEvents.length = 0; });
  const panel = page.getByRole('tabpanel');
  const scrollRange = await panel.evaluate(node => node.scrollHeight - node.clientHeight);
  expect(scrollRange).toBeGreaterThan(2);
  await panel.hover();
  await page.mouse.wheel(0, Math.min(100, Math.floor(scrollRange / 2)));
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__group12Starts[0].duration)).toBeCloseTo(0.12, 2);
  await page.mouse.wheel(0, 10000);
  await expect.poll(() => page.evaluate(() => window.__sfxEvents.includes('ui_scroll_boundary'))).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__group12Starts.some(start => Math.abs(start.duration - 0.24) < 0.01))).toBe(true);
});

test('game gate actions show messages and play the assigned Info and Warning sounds', async ({ page }) => {
  await open(page);
  await importAudio(page, [firstAudio, secondAudio]);
  await assign(page, firstAudio.name, 'ui_notification_info');
  await assign(page, secondAudio.name, 'ui_notification_warning');
  await page.locator('[data-view="game"]').click();
  const game = page.locator('#play-host');
  await game.getByRole('button', { name: 'Play', exact: true }).press('Enter');
  await game.getByRole('button', { name: 'New game', exact: true }).press('Enter');
  const actions = game.getByRole('group', { name: 'Gate actions' });
  await expect(actions).toBeVisible();
  const message = game.getByRole('status');
  const readMarker = actions.getByRole('button', { name: 'Read marker', exact: true });
  const openGate = actions.getByRole('button', { name: 'Open gate', exact: true });
  const played = () => page.evaluate(() => window.__group12Starts.map(start => Math.round(start.duration * 1000)));
  expect(await played()).toEqual([]);
  await expect(message).toBeEmpty();

  await readMarker.press('Enter');
  await expect(message).toHaveText('The princess was last seen beyond the gate.');
  await expect(readMarker).toBeFocused();
  await expect.poll(played).toEqual([120]);

  await openGate.press('Space');
  await expect(message).toHaveText('Gate locked. A key is required.');
  await expect(openGate).toBeFocused();
  await expect.poll(played).toEqual([120, 240]);

  await readMarker.press('Enter');
  await expect(message).toHaveText('The princess was last seen beyond the gate.');
  await expect.poll(played).toEqual([120, 240, 120]);
  await page.keyboard.press('Escape');
  await expect(game.getByRole('complementary', { name: 'Pause' })).toBeVisible();
  await expect(message).toBeEmpty();
});

test('game supports manual menu, settings, pause and exit flow and uses live shared assignments', async ({ page }) => {
  await open(page);
  await importAudio(page);
  await assign(page, firstAudio.name, 'ui_menu_click');
  await assign(page, secondAudio.name, 'ui_button_disabled_click');
  await page.locator('[data-view="game"]').click();
  const game = page.locator('#play-host');
  await expect(page.locator('#game-view')).toBeVisible();
  await expect(page.locator('#stand-view')).toBeHidden();
  await expect(game.locator('.sound-card,.port,.game-event')).toHaveCount(0);
  expect(await page.evaluate(() => window.__group12Starts)).toEqual([]);
  await game.getByRole('button', { name: 'Play', exact: true }).press('Enter');
  const unavailable = game.getByRole('button', { name: 'Save game', exact: true });
  await expect(unavailable).toHaveAttribute('aria-disabled', 'true');
  await unavailable.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBe(1);
  expect(await page.evaluate(() => window.__group12Starts[0].duration)).toBeCloseTo(0.24, 2);
  const unavailableBounds = await unavailable.boundingBox();
  await page.mouse.click(unavailableBounds.x + unavailableBounds.width / 2, unavailableBounds.y + unavailableBounds.height / 2);
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBe(2);
  expect(await page.evaluate(() => window.__group12Starts[1].duration)).toBeCloseTo(0.24, 2);
  await expect(game.locator('.play-scene')).toHaveAttribute('data-screen', 'menu');

  await game.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(game.getByRole('slider', { name: 'UI volume', exact: true })).toHaveValue('100');
  await game.getByRole('tab', { name: 'Interface', exact: true }).click();
  await game.getByRole('checkbox', { name: 'Subtitles', exact: true }).uncheck();
  await game.getByRole('switch', { name: 'Hints', exact: true }).uncheck();
  await game.getByRole('tab', { name: 'Graphics', exact: true }).click();
  await game.getByRole('button', { name: /Graphics quality/ }).click();
  await game.getByRole('option', { name: 'Ultra', exact: true }).click();
  await game.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(game.getByRole('status')).toContainText('Settings applied');
  await game.getByRole('button', { name: 'Back', exact: true }).click();
  await game.getByRole('button', { name: 'New game', exact: true }).click();
  await expect(game.locator('.play-scene')).toHaveAttribute('data-screen', 'playing');
  await game.getByRole('button', { name: /Pause/ }).click();
  const pause = game.getByRole('complementary', { name: 'Pause', exact: true });
  await expect(pause).toBeVisible();
  await expect(game.locator('.play-content:not(.play-content--outgoing) .play-world__view')).toHaveAttribute('inert', '');
  await expect(game.locator('.play-scene')).toHaveAttribute('data-screen', 'pause');
  await pause.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(pause).toBeHidden();
  await game.getByRole('tab', { name: 'Interface', exact: true }).click();
  await expect(game.getByRole('checkbox', { name: 'Subtitles', exact: true })).not.toBeChecked();
  await expect(game.getByRole('switch', { name: 'Hints', exact: true })).not.toBeChecked();
  await game.getByRole('tab', { name: 'Graphics', exact: true }).click();
  await expect(game.getByRole('button', { name: /Graphics quality/ })).toContainText('Ultra');
  await page.keyboard.press('Escape');
  await expect(pause).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pause).toBeHidden();
  await expect(game.locator('.play-scene')).toHaveAttribute('data-screen', 'playing');
  await game.getByRole('button', { name: /Pause/ }).click();
  await pause.getByRole('button', { name: 'Main menu', exact: true }).click();
  await game.getByRole('dialog', { name: 'Return to main menu?' }).getByRole('button', { name: 'Return to menu', exact: true }).click();
  await expect(game.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
  await game.getByRole('button', { name: 'Credits', exact: true }).click();
  const credits = game.getByRole('dialog', { name: 'Credits', exact: true });
  await expect(credits).toBeVisible();
  await credits.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(credits).toBeHidden();
  await expect(game.locator('.play-scene')).toHaveAttribute('data-screen', 'menu');

  await page.locator('[data-view="stand"]').click();
  await assign(page, secondAudio.name, 'ui_menu_click');
  const before = await page.evaluate(() => window.__group12Starts.length);
  await page.locator('[data-view="game"]').click();
  await game.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBe(before + 1);
  expect(await page.evaluate(() => window.__group12Starts.at(-1).duration)).toBeCloseTo(0.24, 2);
  await game.getByRole('button', { name: 'Back', exact: true }).click();
  await page.locator('[data-view="stand"]').click();
  await slot(page, 'ui_menu_click').locator('.event-slot__silence').click();
  const silentCount = await page.evaluate(() => window.__group12Starts.length);
  await page.locator('[data-view="game"]').click();
  await game.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(game.locator('.play-scene')).toHaveAttribute('data-screen', 'settings');
  await settleAudio(page);
  expect(await page.evaluate(() => window.__group12Starts.length)).toBe(silentCount);
  await game.getByRole('button', { name: 'Back', exact: true }).click();
  await game.getByRole('button', { name: 'Exit', exact: true }).click();
  await expect(game.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(page.locator('[data-view="stand"]')).toBeVisible();
});

test('card waveform reveals quiet transients without amplifying near silence', async ({ page }) => {
  await open(page);
  const quiet = audio('quiet.wav', 0.08, 440, 1800);
  quiet.buffer.fill(0, 44 + (quiet.buffer.length - 44) / 2);
  const nearSilent = audio('near-silent.wav', 0.12, 440, 10);
  await importAudio(page, [quiet, nearSilent]);
  const lineHeights = file => card(page, file.name).locator('.sound-card__wave line')
    .evaluateAll(lines => lines.map(line => line.getBoundingClientRect().height));
  const quietHeights = await lineHeights(quiet);
  const nearSilentHeights = await lineHeights(nearSilent);
  expect(Math.max(...quietHeights)).toBeGreaterThan(20);
  expect(Math.min(...quietHeights)).toBeLessThan(1);
  expect(Math.max(...nearSilentHeights)).toBeLessThan(1);
  await expect(card(page, quiet.name).locator('.sound-card__duration')).toHaveText('0.08');
  await page.reload();
  await expect(card(page, quiet.name).locator('.sound-card__wave line')).toHaveCount(72);
  expect(await lineHeights(quiet)).toEqual(quietHeights);
});

test('compact card exposes metadata on hover and keyboard focus and plays from the button padding without dragging', async ({ page }) => {
  await open(page);
  const long = audio('Very-long-original-filename-for-testing-the-tooltip.wav', 2);
  await importAudio(page, [long]);
  const sound = card(page, long.name);
  const before = await positions(page);
  const play = sound.locator('.sound-card__play');
  const wave = sound.locator('.sound-card__wave');
  const duration = sound.locator('.sound-card__duration');
  const [playBox, waveBox, durationBox] = await Promise.all([play.boundingBox(), wave.boundingBox(), duration.boundingBox()]);
  for (const box of [waveBox, durationBox]) {
    expect(Math.abs((box.y + box.height / 2) - (playBox.y + playBox.height / 2))).toBeLessThanOrEqual(2);
  }
  await expect(play).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(play).toHaveCSS('border-top-width', '0px');
  await expect(play).toHaveCSS('width', '24px');
  const remove = sound.locator('.sound-card__delete');
  const baseDeleteBackground = await remove.evaluate(node => getComputedStyle(node).backgroundColor);
  await remove.hover();
  await expect(remove).not.toHaveCSS('background-color', baseDeleteBackground);
  await expect(sound.locator('.sound-card__format')).toHaveCount(0);
  await sound.locator('.sound-card__name').hover();
  const info = sound.getByRole('tooltip');
  await expect(info).toBeVisible();
  await expect(info).toContainText(long.name);
  await expect(info).toContainText('WAV');
  await expect(info).toContainText('KB');
  await page.keyboard.press('Escape');
  await expect(info).toBeHidden();
  await expect(sound.locator('.sound-card__info')).toHaveCount(0);
  await expect(sound.locator('[title]')).toHaveCount(0);
  await sound.locator('.sound-card__header').focus();
  await expect(info).toBeVisible();
  await page.keyboard.press('Escape');
  await play.click({ position: { x: 2, y: 2 } });
  await expect.poll(() => page.evaluate(() => window.__group12Starts.length)).toBe(1);
  await expect(play).toHaveAccessibleName(`Stop ${long.name}`);
  expect(await positions(page)).toEqual(before);
  await play.click({ position: { x: 2, y: 2 } });
  await expect(play).toHaveAccessibleName(`Preview ${long.name}`);
  expect(await positions(page)).toEqual(before);
});

for (const nativePopover of [true, false]) test(`card tooltip waits for filename interest and closes throughout dragging (${nativePopover ? 'native' : 'fallback'})`, async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-22T12:00:00Z') });
  if (!nativePopover) await page.addInitScript(() => { delete HTMLElement.prototype.popover; });
  await open(page);
  await importAudio(page, [firstAudio, secondAudio]);
  await page.clock.pauseAt(new Date('2026-11-22T12:01:00Z'));
  const sound = card(page, firstAudio.name);
  const name = sound.locator('.sound-card__name');
  const header = sound.locator('.sound-card__header');
  const info = sound.getByRole('tooltip');
  for (const selector of ['.sound-card__wave', '.sound-card__play', '.sound-card__favorite', '.sound-card__delete']) {
    await sound.locator(selector).hover();
    await page.clock.runFor(1000);
    await expect(info).toBeHidden();
  }
  await name.hover();
  await page.clock.runFor(250);
  await expect(info).toBeHidden();
  await sound.locator('.sound-card__wave').hover();
  await page.clock.runFor(1000);
  await expect(info).toBeHidden();
  await name.hover();
  await page.clock.runFor(700);
  await expect(info).toBeVisible();
  await info.hover();
  await page.clock.runFor(300);
  await expect(info).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(info).toBeHidden();

  for (const delay of [250, 700]) {
    await sound.locator('.sound-card__wave').hover();
    await name.hover();
    await page.clock.runFor(delay);
    if (delay === 700) await expect(info).toBeVisible();
    const box = await name.boundingBox();
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.down();
    await expect(info).toBeHidden();
    await page.mouse.move(box.x + 50, box.y + box.height / 2 + 70, { steps: 4 });
    await page.clock.runFor(1000);
    await expect(info).toBeHidden();
    await page.mouse.up();
  }
  await page.mouse.move(5, 5);
  await sound.locator('.sound-card__favorite').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(header).toBeFocused();
  await page.clock.runFor(250);
  await expect(info).toBeHidden();
  await page.clock.runFor(500);
  await expect(info).toBeVisible();
  await sound.locator('.sound-card__play').focus();
  await page.clock.runFor(1000);
  await expect(info).toBeHidden();
  expect(await page.evaluate(() => window.__group12Starts)).toEqual([]);
});

test('tab event labels fit the stand group heading and remain technical wiring controls', async ({ page }) => {
  await open(page);
  await importAudio(page, [firstAudio]);
  await assign(page, firstAudio.name, 'ui_tab_hover');
  await assign(page, firstAudio.name, 'ui_tab_select');
  const heading = page.locator('#game-host .game-section-heading').filter({ has: page.getByRole('heading', { name: 'Tabs', exact: true }) });
  await heading.scrollIntoViewIfNeeded();
  const title = await heading.getByRole('heading', { name: 'Tabs', exact: true }).boundingBox();
  for (const id of ['ui_tab_hover', 'ui_tab_select']) {
    const port = heading.locator(`.port[data-event="${id}"]`);
    await expect(port).toBeVisible();
    const box = await port.boundingBox();
    expect(Math.abs((box.y + box.height / 2) - (title.y + title.height / 2))).toBeLessThanOrEqual(4);
    expect(box.x).toBeGreaterThan(title.x + title.width);
    await port.press('Enter');
    await page.keyboard.press('Escape');
  }
  await settleAudio(page);
  expect(await page.evaluate(() => window.__group12Starts)).toEqual([]);
});
