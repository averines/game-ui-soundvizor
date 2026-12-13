const { test, expect } = require('@playwright/test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { observeEvents } = require('./observe-events.cjs');
const appUrl = pathToFileURL(path.join(__dirname, '../index.html')).href;

function wav(frequency) {
  const samples = 2205;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(22050, 24); buffer.writeUInt32LE(44100, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++) buffer.writeInt16LE(Math.round(Math.sin(index * frequency * 2 * Math.PI / 22050) * 10000), 44 + index * 2);
  return buffer;
}
const card = (page, name = 'first.wav') => page.locator('.sound-card[data-sound-id]').filter({ hasText: name });
const slot = (page, id) => page.locator(`.event-slot[data-event="${id}"]`);
const standEvent = (page, id) => page.locator('.game-event').filter({ has: page.locator(`.port[data-event="${id}"]`) });
const menu = page => page.locator('.assignment-menu');
// Playwright 1.56 computes ARIA roles without native focusgroup inference.
const menuItem = (page, label) => menu(page).locator('.assignment-menu__item').filter({ hasText: label });

async function expectMenuSemantics(page, label) {
  const cdp = await page.context().newCDPSession(page);
  await expect.poll(async () => {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    return nodes.filter(node => !node.ignored && ['Assignment actions', label].includes(node.name?.value))
      .map(node => `${node.role.value}: ${node.name.value}`);
  }).toEqual(expect.arrayContaining(['menu: Assignment actions', `menuitem: ${label}`]));
  await cdp.detach();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(observeEvents);
  await page.goto(appUrl);
  await expect(page.locator('body')).not.toHaveAttribute('data-save-state', 'loading');
  await page.locator('#file-input').setInputFiles([
    { name: 'first.wav', mimeType: 'audio/wav', buffer: wav(440) },
    { name: 'second.wav', mimeType: 'audio/wav', buffer: wav(660) }
  ]);
  await expect(page.locator('.sound-card[data-sound-id]')).toHaveCount(2);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
});

async function connect(page, name, id) {
  await card(page, name).locator('.port--output').click();
  await slot(page, id).locator('.event-slot__label').click();
  await expect(slot(page, id)).toContainText(name);
}

test('wire accepts a stand label and the entire event row, highlights only the current target and persists assignments', async ({ page }) => {
  const output = card(page).locator('.port--output');
  const stand = standEvent(page, 'ui_start_click');
  const label = stand.locator('span');
  const start = await output.boundingBox();
  const end = await label.boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width - 2, end.y + end.height / 2, { steps: 10 });
  await expect(stand).toHaveClass(/is-wire-target/);
  await expect(stand.locator('.port')).toHaveClass(/is-target/);
  await expect(stand).toHaveCSS('outline-style', 'solid');
  await page.mouse.up();
  await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
  await expect(stand).not.toHaveClass(/is-wire-target/);

  await output.click();
  await standEvent(page, 'ui_start_hover').locator('span').hover();
  await expect(standEvent(page, 'ui_start_hover')).toHaveClass(/is-wire-target/);
  const row = slot(page, 'ui_start_hover');
  const rowBounds = await row.boundingBox();
  // The action buttons are now always visible; use the row's bottom padding,
  // rather than a disabled button, to exercise the full-row connection target.
  await page.mouse.move(rowBounds.x + rowBounds.width - 4, rowBounds.y + rowBounds.height - 3);
  await expect(row).toHaveClass(/is-wire-target/);
  await expect(standEvent(page, 'ui_start_hover')).not.toHaveClass(/is-wire-target/);
  await page.mouse.click(rowBounds.x + rowBounds.width - 4, rowBounds.y + rowBounds.height - 3);
  await expect(row).toContainText('first.wav');
  await expect(page.locator('.is-wire-target')).toHaveCount(0);
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
  await expect(slot(page, 'ui_start_hover')).toContainText('first.wav');
});

test('clicking an event label, filename or row padding selects its linked sound without editing history or triggering commands', async ({ page }) => {
  await connect(page, 'first.wav', 'ui_start_click');
  await connect(page, 'second.wav', 'ui_button_click');
  await connect(page, 'first.wav', 'ui_tab_select');
  await page.locator('#undo').click();
  const row = slot(page, 'ui_start_click');
  for (const target of ['.event-slot__label', '.event-slot__file', 'padding']) {
    await card(page, 'second.wav').locator('.sound-card__header').click();
    await expect(card(page, 'second.wav')).toHaveClass(/is-selected/);
    if (target === 'padding') {
      const bounds = await row.boundingBox();
      await page.mouse.click(bounds.x + bounds.width - 4, bounds.y + bounds.height - 3);
    } else await row.locator(target).click();
    await expect(card(page)).toHaveClass(/is-selected/);
    await expect(card(page, 'second.wav')).not.toHaveClass(/is-selected/);
    await expect(row).toHaveClass(/is-selected/);
    await expect(slot(page, 'ui_button_click')).not.toHaveClass(/is-selected/);
    await expect(page.locator('#redo')).toBeEnabled();
  }
  await card(page, 'second.wav').locator('.sound-card__header').click();
  await row.locator('.event-slot__silence').click();
  await expect(row).toHaveClass(/is-silent/);
  await expect(card(page, 'second.wav')).toHaveClass(/is-selected/);
  await expect(row).toContainText('Keep silent');
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
});

test('sound context menu disconnects all its events using the keyboard and preserves other sounds', async ({ page }) => {
  await connect(page, 'first.wav', 'ui_start_click');
  await connect(page, 'first.wav', 'ui_start_hover');
  await connect(page, 'second.wav', 'ui_button_click');
  const header = card(page).locator('.sound-card__header');
  await header.focus();
  await page.keyboard.press('Shift+F10');
  const disconnect = menuItem(page, 'Disconnect from all events');
  await expect(disconnect).toBeFocused();
  await expectMenuSemantics(page, 'Disconnect from all events');
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeHidden();
  await expect(header).toBeFocused();
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  await expect(slot(page, 'ui_start_hover')).toContainText('Unassigned');
  await expect(slot(page, 'ui_button_click')).toContainText('second.wav');
  await expect(page.locator('.sound-card[data-sound-id]')).toHaveCount(2);
  await card(page).click({ button: 'right' });
  await expect(disconnect).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect(header).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Tab');
  await expect(menu(page)).toBeHidden();
  await expect(header).not.toBeFocused();
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await page.reload();
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  await expect(slot(page, 'ui_button_click')).toContainText('second.wav');
});

test('stand context menu clears only that event and supports Escape, outside dismissal and disabled state without game events', async ({ page }) => {
  await connect(page, 'first.wav', 'ui_start_click');
  await connect(page, 'first.wav', 'ui_start_hover');
  const target = standEvent(page, 'ui_start_click');
  const disconnect = menuItem(page, 'Disconnect sound');
  await target.locator('span').click({ button: 'right' });
  await expect(disconnect).toBeEnabled();
  await expectMenuSemantics(page, 'Disconnect sound');
  await page.keyboard.press('Escape');
  await expect(target.locator('.port')).toBeFocused();
  await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
  await page.keyboard.press('Shift+F10');
  await expect(disconnect).toBeVisible();
  await page.locator('.game-start-button').click();
  await expect(menu(page)).toBeHidden();
  await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
  await target.locator('span').click({ button: 'right' });
  await disconnect.click();
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  await expect(slot(page, 'ui_start_hover')).toContainText('first.wav');
  await target.locator('span').click({ button: 'right' });
  await expect(disconnect).toBeDisabled();
  await page.keyboard.press('Escape');
  await target.locator('.port').focus();
  await page.keyboard.press('Shift+F10');
  await card(page).locator('.sound-card__header').focus();
  await expect(menu(page)).toBeHidden();
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
  await page.locator('.brand').hover();
  await page.locator('.game-start-button').hover();
  await expect.poll(() => page.evaluate(() => window.__sfxEvents)).toEqual(['ui_start_hover']);
});

test('Events row context menu disconnects one sound and persists intentional silence', async ({ page }) => {
  await connect(page, 'first.wav', 'ui_start_click');
  await connect(page, 'first.wav', 'ui_start_hover');
  const row = slot(page, 'ui_start_click');
  const port = row.locator('.port--input');
  const stand = standEvent(page, 'ui_start_click');
  const disconnect = menuItem(page, 'Disconnect sound');
  const silence = menu(page).getByRole('menuitemcheckbox', { name: 'Keep silent' });

  await row.locator('.event-slot__label').click({ button: 'right' });
  await expect(disconnect).toBeEnabled();
  await expect(silence).toHaveAttribute('aria-checked', 'false');
  await disconnect.click();
  await expect(menu(page)).toBeHidden();
  await expect(port).toBeFocused();
  await expect(row).toContainText('Unassigned');
  await expect(stand.locator('.port')).not.toHaveClass(/is-connected/);
  await expect(slot(page, 'ui_start_hover')).toContainText('first.wav');

  await page.keyboard.press('Shift+F10');
  await expect(disconnect).toBeDisabled();
  await expect(silence).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row).toHaveClass(/is-silent/);
  await expect(stand).toHaveClass(/is-silent/);
  await expect(port).toBeFocused();
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
  await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');

  await page.reload();
  await expect(row).toHaveClass(/is-silent/);
  await row.locator('.event-slot__file').click({ button: 'right' });
  await expect(silence).toHaveAttribute('aria-checked', 'true');
  await silence.click();
  await expect(row).toContainText('Unassigned');
  await expect(stand).not.toHaveClass(/is-silent/);
  await expect(slot(page, 'ui_start_hover')).toContainText('first.wav');
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
});

for (const fallback of [false, true]) {
  test(`Delete stays inside an open context menu (${fallback ? 'fallback' : 'native'})`, async ({ page }) => {
    if (fallback) {
      await page.addInitScript(() => {
        delete HTMLElement.prototype.popover;
        delete HTMLElement.prototype.focusGroup;
      });
      await page.reload();
      await expect(page.locator('#add-files')).toBeEnabled();
    }
    await connect(page, 'first.wav', 'ui_start_click');
    await card(page).locator('.sound-card__header').focus();
    await page.keyboard.press('Shift+F10');
    const disconnect = menuItem(page, 'Disconnect from all events');
    await expect(disconnect).toBeFocused();
    await page.keyboard.press('Delete');
    await expect(menu(page)).toBeVisible();
    await expect(page.locator('#delete-dialog')).toBeHidden();
    await expect(disconnect).toBeFocused();
    await expect(slot(page, 'ui_start_click')).toContainText('first.wav');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Delete');
    await expect(page.locator('#delete-dialog')).toBeVisible();
    await page.locator('#delete-dialog button[value="cancel"]').click();
    await expect(page.locator('.sound-card[data-sound-id]')).toHaveCount(2);
  });
}

test('context menu fallback keeps keyboard, dismissal and disconnect behavior when popover and focusgroup are unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    delete HTMLElement.prototype.popover;
    delete HTMLElement.prototype.focusGroup;
  });
  await page.reload();
  await expect(card(page)).toBeVisible();
  expect(await page.evaluate(() => 'popover' in HTMLElement.prototype || 'focusGroup' in HTMLElement.prototype)).toBe(false);
  await connect(page, 'first.wav', 'ui_start_click');
  await connect(page, 'first.wav', 'ui_start_hover');
  const header = card(page).locator('.sound-card__header');
  await header.focus();
  await page.keyboard.press('Shift+F10');
  const disconnect = page.getByRole('menuitem', { name: 'Disconnect from all events' });
  await expect(page.getByRole('menu', { name: 'Assignment actions' })).toBeVisible();
  await expect(menu(page)).not.toHaveAttribute('popover');
  await expectMenuSemantics(page, 'Disconnect from all events');
  await page.keyboard.press('ArrowDown');
  await expect(disconnect).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu(page)).toBeHidden();
  await expect(header).not.toBeFocused();
  await header.focus();
  await page.keyboard.press('Shift+F10');
  await page.locator('.game-start-button').click();
  await expect(menu(page)).toBeHidden();
  expect(await page.evaluate(() => window.__sfxEvents)).toEqual([]);
  await header.focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeHidden();
  await expect(header).toBeFocused();
  await expect(slot(page, 'ui_start_click')).toContainText('Unassigned');
  await expect(slot(page, 'ui_start_hover')).toContainText('Unassigned');
});
