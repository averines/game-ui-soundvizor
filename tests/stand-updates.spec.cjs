const { test, expect } = require('@playwright/test');
const path = require('node:path');

async function mountStand(page, nativePopover = true) {
  await page.setContent('<main></main><button type="button">Outside dropdown</button>');
  if (!nativePopover) await page.evaluate(() => { delete HTMLElement.prototype.popover; });
  await page.addStyleTag({ path: path.join(__dirname, '../src/styles.css') });
  await page.addStyleTag({ path: path.join(__dirname, '../src/stand.css') });
  await page.addScriptTag({ path: path.join(__dirname, '../src/core.js') });
  await page.addScriptTag({ path: path.join(__dirname, '../src/icons.js') });
  await page.addScriptTag({ path: path.join(__dirname, '../src/stand.js') });
  await page.evaluate(() => {
    window.events = [];
    window.editing = false;
    SFXStand.mount(document.querySelector('main'), { emit: id => events.push(id), isEditing: () => editing });
  });
}

test('start transition follows the start click and renamed stand controls remain usable', async ({ page }) => {
  await mountStand(page);
  const start = page.getByRole('button', { name: 'Boot screen action', exact: true });
  await start.press('Enter');
  expect(await page.evaluate(() => events)).toEqual(['ui_start_click', 'ui_start_transition']);
  expect(await page.evaluate(() => SFXCore.EVENTS.find(event => event.id === 'ui_start_transition'))).toEqual({
    id: 'ui_start_transition', label: 'Go to main menu', group: 'Start'
  });
  await expect(page.getByRole('button', { name: 'Assign: Go to main menu', exact: true })).toBeVisible();
  await page.evaluate(() => { editing = true; events.length = 0; });
  await start.press('Enter');
  expect(await page.evaluate(() => events)).toEqual([]);
  await page.evaluate(() => { editing = false; });
  await expect(page.getByRole('tab')).toHaveText(['Tab 1', 'Tab 2', 'Tab 3']);
  await page.getByRole('tab', { name: 'Tab 2', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Tab 2', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Toggles', exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Checkbox', exact: true }).check();
  await page.getByRole('switch', { name: 'Switch', exact: true }).uncheck();
  await expect(page.getByRole('button', { name: 'Dropdown Option 3', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Menu item / })).toHaveText(['Menu item 1', 'Menu item 2', 'Menu item 3']);
  await expect(page.locator('.game-log')).toHaveText(['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5', 'Item 6', 'Item 7', 'Item 8']);
  await expect(page.locator('.game-log > *')).toHaveCount(0);
  const info = page.getByRole('button', { name: 'Info', exact: true });
  await expect(info.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  await expect(info.locator('svg')).toHaveAttribute('viewBox', '0 0 16 16');
  await page.getByRole('button', { name: 'Dropdown Option 3', exact: true }).click();
  await expect(page.getByRole('option')).toHaveText(['Option 1', 'Option 2', 'Option 3', 'Option 4']);
  await expect(page.getByRole('option', { name: 'Option 3', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('option', { name: 'Option 4', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Dropdown Option 4', exact: true })).toBeFocused();
  expect(await page.evaluate(() => events)).toEqual(expect.arrayContaining(['ui_tab_select', 'ui_checkbox_on', 'ui_toggle_off']));
  expect(await page.evaluate(() => events.filter(event => event.startsWith('ui_select_')))).toEqual(['ui_select_open', 'ui_select_change']);
});

test('stand routes avoid labels and assigning or hiding wires never shifts its layout', async ({ page }) => {
  await mountStand(page);
  const layout = () => page.locator('.game-stand').evaluate(root => [...root.querySelectorAll('.game-section, .game-section-heading, .game-event, .game-check, .game-select-trigger, .game-range')].map(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  }));
  for (const width of [350, 400]) {
    await page.locator('main').evaluate((element, width) => { element.style.inlineSize = `${width}px`; }, width);
    const baseHeight = await page.locator('.game-stand').evaluate(element => element.getBoundingClientRect().height);
    const baseLayout = await layout();
    await page.locator('.game-stand .port').evaluateAll(ports => ports.forEach(port => port.classList.add('is-connected')));
    const geometry = await page.locator('.game-stand').evaluate(root => {
      const obstacles = [...root.querySelectorAll('.game-event > span, .game-heading, .game-start-button, .game-action-grid > .game-button, .game-menu-button, .game-control-row, .game-tabs, .game-check, .game-select-trigger, .game-range, .game-scroll, .game-action-grid > div > .game-button')]
        .map(element => ({ text: element.textContent.trim(), box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.width && box.height);
      const right = root.getBoundingClientRect().right + 6;
      const collisions = [];
      let rails = 0;
      const ports = [...root.querySelectorAll('.game-events .port')].map(port => {
        const box = port.getBoundingClientRect();
        return { id: port.dataset.event, x: box.x + box.width / 2, y: box.y + box.height / 2 };
      });
      for (const port of ports) {
        const row = ports.filter(other => Math.abs(port.y - other.y) < 2).sort((a, b) => a.x - b.x);
        const index = row.indexOf(port);
        const y = port.y + 10 + (row.length - index - 1) * 3;
        rails++;
        for (const { text, box } of obstacles) {
          if (y > box.top - 1 && y < box.bottom + 1 && right > box.left && port.x + 6 < box.right) collisions.push({ id: port.id, text, railY: y, box: { x: box.x, y: box.y, width: box.width, height: box.height } });
        }
      }
      return { collisions, rails, height: root.getBoundingClientRect().height, overflow: root.scrollWidth > root.clientWidth };
    });
    expect(geometry.rails).toBe(29);
    expect(geometry.collisions).toEqual([]);
    expect(geometry.overflow).toBe(false);
    expect(geometry.height).toBe(baseHeight);
    expect(await layout()).toEqual(baseLayout);
    await page.evaluate(() => document.body.classList.add('wires-hidden'));
    await expect.poll(() => page.locator('.game-stand').evaluate(element => element.getBoundingClientRect().height)).toBe(baseHeight);
    expect(await layout()).toEqual(baseLayout);
    await page.locator('.game-stand .port').evaluateAll(ports => ports.forEach(port => port.classList.remove('is-connected')));
    await page.evaluate(() => document.body.classList.remove('wires-hidden'));
  }
});

for (const nativePopover of [true, false]) {
  test(`select and its three ports share one row at panel widths 350 and 400 (${nativePopover ? 'native popover' : 'fallback'})`, async ({ page }) => {
    await mountStand(page, nativePopover);
    const select = page.getByRole('button', { name: 'Dropdown Option 3', exact: true });
    const row = page.locator('.game-setting-select');
    for (const width of [350, 400]) {
      await page.locator('main').evaluate((element, width) => { element.style.inlineSize = `${width}px`; }, width);
      await expect(select).toBeVisible();
      const geometry = await row.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const trigger = element.querySelector('.game-select-trigger').getBoundingClientRect();
        return {
          overflow: element.scrollWidth > element.clientWidth,
          center: trigger.y + trigger.height / 2,
          triggerRight: trigger.right,
          rowRight: bounds.right,
          ports: [...element.querySelectorAll('.game-event')].map(port => {
            const rect = port.getBoundingClientRect();
            return { center: rect.y + rect.height / 2, left: rect.left, right: rect.right };
          })
        };
      });
      expect(geometry.overflow).toBe(false);
      expect(geometry.ports).toHaveLength(3);
      for (const port of geometry.ports) {
        expect(Math.abs(port.center - geometry.center)).toBeLessThanOrEqual(1);
        expect(port.left).toBeGreaterThan(geometry.triggerRight);
        expect(port.right).toBeLessThanOrEqual(geometry.rowRight);
      }
    }
    const label = await page.locator('.game-select-label').boundingBox();
    expect(label.width).toBe(1);
    expect(label.height).toBe(1);
    await select.click();
    await expect(page.getByRole('listbox', { name: 'Dropdown', exact: true })).toBeVisible();
    await page.getByRole('option', { name: 'Option 4', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Dropdown Option 4', exact: true })).toBeFocused();
    expect(await page.evaluate(() => events)).toEqual(['ui_select_open', 'ui_select_change']);
  });

  test(`select commits omit closing sound and dismissal still emits it (${nativePopover ? 'native popover' : 'fallback'})`, async ({ page }) => {
    await mountStand(page, nativePopover);
    const select = page.getByRole('button', { name: /^Dropdown / });
    const observed = () => page.evaluate(() => events.filter(event => event.startsWith('ui_select_')));
    const reset = () => page.evaluate(() => { events.length = 0; });

    await select.click();
    await page.getByRole('option', { name: 'Option 4', exact: true }).click();
    await expect(select).toHaveAttribute('aria-expanded', 'false');
    await expect(select).toBeFocused();
    expect(await observed()).toEqual(['ui_select_open', 'ui_select_change']);

    await reset();
    await select.click();
    await page.getByRole('option', { name: 'Option 4', exact: true }).press('Enter');
    await expect(select).toHaveAttribute('aria-expanded', 'false');
    expect(await observed()).toEqual(['ui_select_open']);

    for (const dismiss of ['Escape', 'Tab', 'outside', 'trigger']) {
      await reset();
      await select.click();
      await expect(select).toHaveAttribute('aria-expanded', 'true');
      if (dismiss === 'outside') await page.getByRole('button', { name: 'Outside dropdown', exact: true }).click();
      else if (dismiss === 'trigger') await select.click();
      else await page.keyboard.press(dismiss);
      await expect(select).toHaveAttribute('aria-expanded', 'false');
      expect(await observed()).toEqual(['ui_select_open', 'ui_select_close']);
    }
  });
}
