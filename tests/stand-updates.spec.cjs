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
    window.stoppedEvents = [];
    window.editing = false;
    window.stand = SFXStand.mount(document.querySelector('main'), {
      emit: id => events.push(id), stop: id => stoppedEvents.push(id), isEditing: () => editing
    });
  });
}

test('playground arrows move visible menu focus and preserve button and dialog actions', async ({ page }) => {
  await mountStand(page);
  const first = page.getByRole('button', { name: 'Menu item 1' });
  const second = page.getByRole('button', { name: 'Menu item 2' });
  await first.focus();
  await page.keyboard.press('ArrowUp');
  await second.hover();
  await expect(first).toBeFocused();
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_hover']);
  await page.keyboard.press('ArrowDown');
  await expect(second).toBeFocused();
  await expect(second).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Menu item 3' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.mouse.move(0, 0);
  await page.getByRole('button', { name: 'Open dialog' }).press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect.poll(() => page.evaluate(() => events)).toEqual([
    'ui_menu_hover', 'ui_focus_move', 'ui_menu_click', 'ui_focus_move', 'ui_menu_click', 'ui_modal_open', 'ui_modal_close'
  ]);
});

async function center(locator) {
  const { x, y, width, height } = await locator.boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
}

async function emulatedTouch(page) {
  const session = await page.context().newCDPSession(page);
  return (type, point) => session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
}

test('Attention has its own row and previews only while hovered', async ({ page }) => {
  await page.clock.install();
  await mountStand(page);
  const attention = page.getByRole('button', { name: 'Attention button', exact: true });
  const back = page.getByRole('button', { name: 'Back btn', exact: true });
  const row = page.locator('.game-attention-row');
  const port = row.getByRole('button', { name: 'Assign: Attention', exact: true });
  const plays = () => page.evaluate(() => events.filter(event => event === 'ui_button_attention').length);
  const stops = () => page.evaluate(() => stoppedEvents);
  await expect(attention).toHaveCSS('background-color', await back.evaluate(button => getComputedStyle(button).backgroundColor));
  await expect(row).toHaveCSS('border-top-width', '1px');
  await expect(page.locator('.game-section-heading').getByRole('button', { name: 'Assign: Attention', exact: true })).toHaveCount(0);
  const buttonPoint = await center(attention);
  const portPoint = await center(port);
  expect(portPoint.x).toBeGreaterThan(buttonPoint.x);
  expect(portPoint.y).toBeCloseTo(buttonPoint.y, 0);
  await expect(attention).toHaveAccessibleDescription(/Hover to preview.*when a button starts flashing/);
  await attention.press('Enter');
  const touch = await emulatedTouch(page);
  await touch('touchStart', await center(attention));
  await touch('touchEnd');
  expect(await page.evaluate(() => events)).toEqual(['ui_button_click', 'ui_button_click']);
  await page.clock.runFor(3000);
  expect(await plays()).toBe(0);

  await page.mouse.move(0, 0);
  await attention.hover();
  await expect(attention).toHaveCSS('animation-name', 'game-attention-pulse');
  expect(await plays()).toBe(1);
  await attention.click();
  await page.clock.runFor(3000);
  expect(await plays()).toBe(3);
  await page.mouse.move(0, 0);
  await expect(attention).toHaveCSS('animation-name', 'none');
  await expect(attention).toHaveCSS('box-shadow', 'none');
  expect(await stops()).toEqual(['ui_button_attention']);
  await page.clock.runFor(3000);
  expect(await plays()).toBe(3);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await attention.hover();
  await expect(attention).toHaveCSS('animation-name', 'none');
  expect(await plays()).toBe(4);
  await page.evaluate(() => stand.destroy());
  await page.clock.runFor(3000);
  expect(await plays()).toBe(4);
  expect(await stops()).toEqual(['ui_button_attention', 'ui_button_attention']);
});

test('Hold follows Buttons and Drag & Drop follows Scrolling in Playground', async ({ page }) => {
  await mountStand(page);
  const sections = await page.getByRole('heading', { level: 3 }).allTextContents();
  expect(sections[sections.indexOf('Buttons') + 1]).toBe('Hold');
  expect(sections[sections.indexOf('Scrolling') + 1]).toBe('Drag & Drop');
  await expect(page.getByRole('progressbar')).toHaveCount(0);
});

test('Hold keeps its events on the heading row and its hint beside the button', async ({ page }) => {
  await mountStand(page);
  const title = page.getByRole('heading', { name: 'Hold', exact: true });
  const heading = page.locator('.game-section-heading').filter({ has: title });
  const events = heading.locator('.game-event');
  await expect(events.locator('span')).toHaveText(['Start', 'Progress', 'Complete', 'Cancel']);
  const hint = page.getByText('Hold the button, Enter, or Space until the button fills', { exact: true });
  for (const [viewportWidth, panelWidth, label, maxHintLines] of [[1500, 400, 'Hold to confirm', 1], [1280, 350, 'Hold button', 2]]) {
    await page.setViewportSize({ width: viewportWidth, height: 900 });
    await page.locator('main').evaluate((main, width) => { main.style.width = `${width}px`; }, panelWidth);
    const titleBox = await title.boundingBox();
    const eventBounds = await events.evaluateAll(items => items.map(item => {
      const { left, top, height } = item.getBoundingClientRect();
      return { left, center: top + height / 2 };
    }));
    for (const event of eventBounds) {
      expect(event.left).toBeGreaterThan(titleBox.x + titleBox.width);
      expect(event.center).toBeCloseTo(titleBox.y + titleBox.height / 2, 0);
    }
    const button = page.getByRole('button', { name: label, exact: true });
    await expect(button).toHaveAccessibleDescription(await hint.textContent());
    const buttonBox = await button.boundingBox();
    const hintBox = await hint.boundingBox();
    const rowBox = await hint.locator('..').boundingBox();
    expect(hintBox.x).toBeGreaterThan(buttonBox.x + buttonBox.width);
    expect(hintBox.y + hintBox.height / 2).toBeCloseTo(buttonBox.y + buttonBox.height / 2, 0);
    expect(hintBox.x + hintBox.width).toBeCloseTo(rowBox.x + rowBox.width, 0);
    const hintLineHeight = await hint.evaluate(el => parseFloat(getComputedStyle(el).lineHeight));
    expect(hintBox.height).toBeLessThanOrEqual(maxHintLines * hintLineHeight + 1);
  }
});

for (const input of ['keyboard', 'mouse', 'touch']) {
  test.describe(input, () => {
    test.use({ hasTouch: input === 'touch' });

    test('hold cancels before and after the threshold and completes once', async ({ page }) => {
      await mountStand(page);
      const hold = page.getByRole('button', { name: 'Hold to confirm' });
      const readProgress = () => hold.evaluate(button => parseFloat(getComputedStyle(button).getPropertyValue('--hold-progress')));
      await expect(hold).toHaveCSS('background-image', /^linear-gradient\(to right,/);
      await hold.scrollIntoViewIfNeeded();
      const point = await center(hold);
      const touch = input === 'touch' ? await emulatedTouch(page) : null;
      if (input === 'keyboard') await hold.focus();
      if (input === 'mouse') await page.mouse.move(point.x, point.y);
      const down = key => input === 'keyboard' ? page.keyboard.down(key)
        : input === 'mouse' ? page.mouse.down() : touch('touchStart', point);
      const up = key => input === 'keyboard' ? page.keyboard.up(key)
        : input === 'mouse' ? page.mouse.up() : touch('touchEnd');

      await page.clock.install();
      for (const [elapsed, key, sequence] of [
        [200, 'Space', ['ui_hold_start', 'ui_hold_cancel']],
        [700, 'Enter', ['ui_hold_start', 'ui_hold_progress', 'ui_hold_cancel']],
        [1200, 'Space', ['ui_hold_start', 'ui_hold_progress', 'ui_hold_complete']]
      ]) {
        await page.evaluate(() => { events.length = 0; });
        await down(key);
        await page.clock.runFor(elapsed);
        if (input === 'keyboard') {
          await down(key);
          await down(key);
        }
        const progress = await readProgress();
        if (elapsed === 1200) {
          expect(progress).toBe(100);
        } else {
          expect(progress).toBeGreaterThan(0);
          expect(progress).toBeLessThan(100);
        }
        await up(key);
        await page.clock.runFor(1200);
        expect(await page.evaluate(() => events)).toEqual(sequence);
        expect(await readProgress()).toBe(elapsed === 1200 ? 100 : 0);
      }
    });

    if (input === 'keyboard') return;
    test('pointer drag accepts transfers both ways, rejects a wrong slot and cancels outside', async ({ page }) => {
      await mountStand(page);
      await page.locator('main').evaluate(node => { node.style.width = '400px'; });
      const item = page.getByRole('button', { name: 'Item', exact: true });
      const start = page.locator('[data-drop="start"]');
      const valid = page.locator('[data-drop="valid"]');
      const invalid = page.locator('[data-drop="invalid"]');
      const status = page.locator('.game-drop-status');
      await item.scrollIntoViewIfNeeded();
      const touch = input === 'touch' ? await emulatedTouch(page) : null;
      async function dragTo(target) {
        const from = await center(item);
        const to = await center(target);
        if (touch) {
          await touch('touchStart', from);
          await touch('touchMove', to);
          await touch('touchEnd');
        } else {
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(to.x, to.y, { steps: 4 });
          await page.mouse.up();
        }
      }
      await dragTo(invalid);
      await expect(start.getByRole('button', { name: 'Item' })).toBeVisible();
      await dragTo(valid);
      await expect(valid.getByRole('button', { name: 'Item' })).toBeVisible();
      await dragTo(start);
      await expect(start.getByRole('button', { name: 'Item' })).toBeVisible();
      await expect(status).toHaveText('Item returned to Slot 1.');
      await dragTo(start);
      await expect(status).toHaveText('Drag canceled.');
      await dragTo(valid);
      await expect(valid.getByRole('button', { name: 'Item' })).toBeVisible();
      await dragTo(valid);
      await expect(valid.getByRole('button', { name: 'Item' })).toBeVisible();
      await expect(status).toHaveText('Drag canceled.');
      await dragTo(page.getByRole('heading', { name: 'Drag & Drop', exact: true }));
      await expect(valid.getByRole('button', { name: 'Item' })).toBeVisible();
      await expect(status).toHaveText('Drag canceled.');
      expect(await page.evaluate(() => events)).toEqual([
        'ui_drag_start', 'ui_drop_invalid',
        'ui_drag_start', 'ui_drop_valid',
        'ui_drag_start', 'ui_drop_valid',
        'ui_drag_start',
        'ui_drag_start', 'ui_drop_valid',
        'ui_drag_start',
        'ui_drag_start'
      ]);
    });
  });
}

test('keyboard drag guards Enter repeat, sounds actual slot changes and restores focus on Escape or drop', async ({ page }) => {
  await mountStand(page);
  const item = page.getByRole('button', { name: 'Item', exact: true });
  const valid = page.getByRole('button', { name: 'Slot 2', exact: true });
  const invalid = page.getByRole('button', { name: 'Wrong slot' });
  const origin = page.locator('[data-drop="start"]');
  await expect(item).toHaveText('');
  await expect(item).toHaveCSS('width', '40px');
  await expect(item).toHaveCSS('height', '40px');
  const icon = item.locator('svg');
  await expect(icon).toHaveAttribute('aria-hidden', 'true');
  await expect(icon).toHaveCSS('width', '21px');
  await expect(icon).toHaveCSS('height', '21px');
  const marker = await page.locator('[data-drop="invalid"]').evaluate(slot => {
    const slotBorder = getComputedStyle(slot).borderBlockStartColor;
    return ['::before', '::after'].map(pseudo => {
      const style = getComputedStyle(slot, pseudo);
      return [style.rotate, style.borderBlockStartWidth, style.borderBlockStartColor === slotBorder];
    });
  });
  expect(marker).toEqual([['45deg', '1px', true], ['-45deg', '1px', true]]);
  await item.focus();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(valid).toBeFocused();
  await expect(valid).toHaveCSS('color', 'rgb(244, 244, 245)');
  await expect(valid).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('ArrowRight');
  await expect(invalid).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(item).toBeFocused();
  await expect(origin.getByRole('button', { name: 'Item' })).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(origin.getByRole('button', { name: 'Item' })).toBeVisible();
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-drop="valid"]').getByRole('button', { name: 'Item' })).toBeVisible();
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(origin.getByRole('button', { name: 'Slot 1', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(origin.getByRole('button', { name: 'Item' })).toBeVisible();
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(valid).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-drop="valid"]').getByRole('button', { name: 'Item' })).toBeVisible();
  await expect(item).toBeFocused();
  expect(await page.evaluate(() => events)).toEqual([
    'ui_drag_start', 'ui_focus_move',
    'ui_drag_start', 'ui_focus_move', 'ui_drop_invalid',
    'ui_drag_start', 'ui_drop_valid',
    'ui_drag_start', 'ui_drop_valid',
    'ui_drag_start', 'ui_drop_valid'
  ]);
});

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
  const scrollingText = page.getByRole('region', { name: 'Scrolling sample text' });
  await expect(scrollingText.getByRole('paragraph')).toHaveCount(3);
  await expect(scrollingText).toContainText('This is sample text for testing scrolling.');
  await expect(scrollingText.locator('[tabindex], button, a')).toHaveCount(0);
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
      const obstacles = [...root.querySelectorAll('.game-event > span, .game-heading, .game-start-button, .game-action-grid > .game-button, .game-attention-row > .game-button, .game-attention-row > .game-hint, .game-menu-button, .game-control-row, .game-tabs, .game-check, .game-select-trigger, .game-range, .game-scroll, .game-action-grid > div > .game-button')]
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
    expect(geometry.rails).toBe(38);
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
