const { test, expect } = require('@playwright/test');
const path = require('node:path');

async function mountGame(page, { start = true, width } = {}) {
  await page.setContent('<main style="min-height: 800px"></main>');
  await page.addStyleTag({ path: path.join(__dirname, '../src/styles.css') });
  await page.addStyleTag({ path: path.join(__dirname, '../src/game.css') });
  await page.addScriptTag({ path: path.join(__dirname, '../src/core.js') });
  await page.addScriptTag({ path: path.join(__dirname, '../src/icons.js') });
  await page.addScriptTag({ path: path.join(__dirname, '../src/game.js') });
  await page.evaluate(() => {
    window.events = [];
    window.volumes = [];
    window.game = SFXGame.create(document.querySelector('main'), {
      onEvent: eventId => events.push(eventId),
      onVolume: volume => volumes.push(volume)
    });
    game.setActive(true);
  });
  if (width) await page.locator('main').evaluate((node, value) => { node.style.width = `${value}px`; }, width);
  if (start) {
    await page.getByRole('button', { name: 'Press to play', exact: true }).press('Enter');
    await page.evaluate(() => { events.length = 0; volumes.length = 0; });
  }
}

function clickThroughBlack(button) {
  button.click();
  const layer = document.querySelector('.play-content--outgoing');
  const previous = layer.firstElementChild;
  const [reveal] = layer.getAnimations();
  const [dim] = previous?.getAnimations() || [];
  if (!reveal || !dim) return null;
  for (const animation of [reveal, dim]) {
    animation.pause();
    animation.currentTime = animation.effect.getTiming().duration / 2;
  }
  const frame = [getComputedStyle(layer).backgroundColor, getComputedStyle(layer).opacity, getComputedStyle(previous).opacity];
  reveal.play();
  dim.play();
  return frame;
}

test('clicking the start button does not replay hover during the transition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mountGame(page, { start: false });
  const prompt = page.locator('[data-play-action="start"]');
  await prompt.hover();
  await prompt.click();
  await expect(page.getByRole('button', { name: 'New game', exact: true })).toBeVisible();
  await expect(page.locator('.play-content--outgoing')).toBeEmpty();
  expect(await page.evaluate(() => events)).toEqual(['ui_start_hover', 'ui_start_click', 'ui_start_transition']);
});

test('game opens with a start screen, activates its shared events once and retains the screen across view changes', async ({ page }) => {
  await mountGame(page, { start: false });
  const prompt = page.getByRole('button', { name: 'Press to play', exact: true });
  await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'start');
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(prompt).toHaveCSS('border-top-width', '0px');
  await expect(page.getByRole('button', { name: 'New game', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => events)).toEqual([]);
  await prompt.hover();
  await prompt.press('Enter');
  await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'menu');
  expect(await page.evaluate(() => events)).toEqual(['ui_start_hover', 'ui_start_click', 'ui_start_transition']);
  await page.evaluate(() => { events.length = 0; game.setActive(false); game.setActive(true); });
  await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'menu');
  expect(await page.evaluate(() => events)).toEqual([]);
});

test('main and pause menus sound only actual arrow focus moves and retain contextual actions', async ({ page }) => {
  await mountGame(page);
  const first = page.getByRole('button', { name: 'New game', exact: true });
  const unavailable = page.getByRole('button', { name: 'Save game', exact: true });
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  const ids = () => page.evaluate(() => events);
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await settings.hover();
  await expect(first).toBeFocused();
  expect(await ids()).toEqual(['ui_menu_hover']);
  await page.mouse.move(0, 0);
  await page.keyboard.press('ArrowDown');
  await expect(unavailable).toBeFocused();
  await expect(unavailable).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(settings).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(first).toBeFocused();
  expect(await ids()).toEqual(['ui_menu_hover', 'ui_focus_move', 'ui_button_disabled_click', 'ui_focus_move', 'ui_menu_click', 'ui_back_click']);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Loot cards' })).toBeVisible();
  await page.keyboard.press('Escape');
  const resume = page.getByRole('button', { name: 'Resume game' });
  await expect(resume).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(settings).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(resume).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeFocused();
  expect((await ids()).slice(6)).toEqual(['ui_menu_click', 'ui_modal_open', 'ui_focus_move', 'ui_focus_move', 'ui_modal_close']);
});

async function enterWorld(page, width) {
  const time = Date.now();
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 1000);
  await mountGame(page, { width });
  await page.getByRole('button', { name: 'New game', exact: true }).press('Enter');
  await page.clock.runFor(1800);
  await expect(page.getByRole('region', { name: 'Loot cards' })).toBeVisible();
  await page.evaluate(() => { events.length = 0; });
}

test('revealed cards survive settings and Continue and reset in a new game', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterWorld(page);
  const cards = page.getByRole('region', { name: 'Loot cards' });
  const revealed = cards.locator('[data-revealed]');
  const claim = cards.getByRole('button', { name: 'Claim reward' });
  for (const name of ['Supply card', 'Quarantine card']) {
    await cards.getByRole('group', { name }).getByRole('button', { name: 'Open' }).press('Enter');
  }
  await cards.getByRole('button', { name: 'Hold to scan' }).focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(1100);
  await page.keyboard.up('Space');
  await expect(revealed).toHaveCount(3);
  await expect(claim).toBeFocused();
  await expect(claim).toHaveCSS('animation-name', 'none');
  expect(await page.evaluate(() => events.filter(id => id === 'ui_button_attention'))).toEqual(['ui_button_attention']);
  await page.evaluate(() => { events.length = 0; });

  const resume = page.getByRole('button', { name: 'Resume game' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter');
  await page.clock.runFor(3000);
  expect(await page.evaluate(() => events.filter(id => id === 'ui_button_attention'))).toEqual([]);
  await page.getByRole('button', { name: 'Back', exact: true }).press('Enter');
  await resume.press('Enter');
  await expect(revealed).toHaveCount(3);
  await expect(claim).toBeVisible();

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Main menu', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Return to menu', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Continue', exact: true }).press('Enter');
  await expect(revealed).toHaveCount(3);
  await expect(claim).toBeVisible();
  expect(await page.evaluate(() => events.filter(id => id === 'ui_button_attention' || id.startsWith('ui_notification_'))))
    .toEqual(['ui_button_attention', 'ui_button_attention']);

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Main menu', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Return to menu', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'New game', exact: true }).press('Enter');
  await page.clock.runFor(1800);
  await expect(cards).toBeVisible();
  await expect(revealed).toHaveCount(0);
  await expect(claim).toBeHidden();
});

test('reward attention waits for gameplay, repeats until claimed and pauses with the game', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await enterWorld(page);
  const reward = page.getByRole('group', { name: 'Reward card' });
  const scan = reward.getByRole('button', { name: 'Hold to scan' });
  const claim = reward.getByRole('button', { name: 'Claim reward' });
  const pulse = page.locator('.play-cards__item--scanner [data-attention]');
  const countAttentions = () => page.evaluate(() => events.filter(id => id === 'ui_button_attention').length);
  await scan.focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(1040);
  await reward.evaluate(node => {
    window.rewardReveal = node.getAnimations({ subtree: true }).find(effect => effect.animationName === 'play-reward-reveal');
    rewardReveal.pause();
  });
  await page.keyboard.up('Space');
  await expect(claim).toBeHidden();
  await page.keyboard.press('Escape');
  await page.evaluate(() => rewardReveal.finish());
  expect(await countAttentions()).toBe(0);
  await page.getByRole('button', { name: 'Resume game' }).press('Enter');
  await expect(claim).toBeVisible();
  expect(await countAttentions()).toBe(1);
  await page.clock.runFor(4500);
  expect(await countAttentions()).toBe(4);
  await expect(claim).toHaveCSS('animation-iteration-count', 'infinite');
  await expect(claim).toHaveCSS('animation-duration', '1.5s');

  await page.keyboard.press('Escape');
  await expect(pulse).toHaveCount(0);
  await page.clock.runFor(4500);
  expect(await countAttentions()).toBe(4);
  await page.getByRole('button', { name: 'Resume game' }).press('Enter');
  await expect(claim).toHaveCSS('animation-name', 'play-claim-attention');
  expect(await countAttentions()).toBe(5);

  await page.keyboard.press('i');
  await expect(page.getByRole('dialog', { name: 'Inventory' })).toBeVisible();
  await expect(pulse).toHaveCount(0);
  await page.clock.runFor(4500);
  expect(await countAttentions()).toBe(5);
  await page.keyboard.press('Escape');
  await page.clock.runFor(32);
  await expect(claim).toHaveCSS('animation-name', 'play-claim-attention');
  expect(await countAttentions()).toBe(6);

  await claim.press('Enter');
  await expect(claim).toBeHidden();
  await expect(scan).toBeFocused();
  await expect(page.getByRole('group', { name: 'Objective' })).toContainText('Reward claimed');
  await page.clock.runFor(4500);
  expect(await countAttentions()).toBe(6);
});

test('Game notifications expire two seconds after the latest message', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enterWorld(page);
  const notification = page.locator('.play-message');
  const open = name => page.getByRole('group', { name }).getByRole('button', { name: 'Open' }).press('Enter');
  await open('Supply card');
  await expect(notification).toContainText('Cargo manifest');
  await page.clock.runFor(1500);
  await open('Quarantine card');
  await page.clock.runFor(1999);
  await expect(notification).toContainText('Quarantine alert');
  await page.clock.runFor(1);
  await expect(notification).toBeEmpty();
  await expect(notification).not.toHaveAttribute('data-kind');

  await open('Supply card');
  await page.clock.runFor(500);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter');
  await expect(notification).toBeEmpty();
  await page.getByRole('button', { name: 'Apply', exact: true }).press('Enter');
  await page.clock.runFor(1999);
  await expect(notification).toHaveText('Settings applied');
  await page.clock.runFor(1);
  await expect(notification).toBeEmpty();
});

async function center(locator) {
  const { x, y, width, height } = await locator.boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
}

for (const input of ['keyboard', 'mouse', 'touch']) {
  test.describe(input, () => {
    test.use({ hasTouch: input === 'touch' });

    test('card scan cancels early or after progress and completes once per hold', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await enterWorld(page);
      const reward = page.getByRole('group', { name: 'Reward card' });
      const scan = reward.getByRole('button', { name: 'Hold to scan' });
      const claim = reward.getByRole('button', { name: 'Claim reward' });
      const card = reward.locator('.play-cards__card');
      const faces = reward.locator('.play-cards__faces');
      await scan.scrollIntoViewIfNeeded();
      const point = await center(scan);
      const session = input === 'touch' ? await page.context().newCDPSession(page) : null;
      if (input === 'keyboard') await scan.focus();
      if (input === 'mouse') await page.mouse.move(point.x, point.y);
      const down = key => input === 'keyboard' ? page.keyboard.down(key)
        : input === 'mouse' ? page.mouse.down()
          : session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      const up = key => input === 'keyboard' ? page.keyboard.up(key)
        : input === 'mouse' ? page.mouse.up()
          : session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const sounds = () => page.evaluate(() => events.filter(id => id !== 'ui_button_hover'));
      const progress = () => scan.evaluate(node => parseFloat(node.style.getPropertyValue('--hold-progress')) || 0);
      expect(await scan.evaluate(node => getComputedStyle(node, '::after').backgroundImage)).toMatch(/^linear-gradient\(to right,/);

      for (const [elapsed, key, sequence] of [
        [200, 'Space', ['ui_hold_start', 'ui_hold_cancel']],
        [700, 'Enter', ['ui_hold_start', 'ui_hold_progress', 'ui_hold_cancel']],
        [1200, 'Space', ['ui_hold_start', 'ui_hold_progress', 'ui_hold_complete', 'ui_button_attention']],
        [1200, 'Enter', ['ui_hold_start', 'ui_hold_progress', 'ui_hold_complete', 'ui_button_attention']]
      ]) {
        await page.evaluate(() => { events.length = 0; });
        await down(key);
        await page.clock.runFor(Math.min(480, elapsed));
        expect(await sounds()).toEqual(['ui_hold_start']);
        expect(await progress()).toBeGreaterThan(0);
        await expect(card).toHaveCSS('animation-name', 'play-card-rattle');
        expect(await card.evaluate(node => Number(getComputedStyle(node).scale))).toBeGreaterThan(1);
        if (input === 'keyboard') await down(key);
        if (elapsed > 480) await page.clock.runFor(elapsed - 480);
        expect(await progress() === 100).toBe(elapsed === 1200);
        await expect(claim).toBeHidden();
        await up(key);
        await page.clock.runFor(1100);
        const complete = elapsed === 1200;
        if (complete) await expect(claim).toBeVisible();
        expect(await sounds()).toEqual(sequence);
        await expect(card).toHaveCSS('animation-name', complete ? 'play-reward-reveal' : 'none');
        await expect(card).toHaveCSS('scale', complete ? '1.14' : '1');
        expect(await reward.getAttribute('data-revealed')).toBe(complete ? '' : null);
        await expect.poll(() => faces.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).m11))
          .toBe(complete ? -1 : 1);
        if (complete) {
          await claim.press('Enter');
          await expect(scan).toBeVisible();
          expect(await sounds()).toEqual([...sequence, 'ui_button_click', 'ui_notification_success']);
        }
        expect(await progress()).toBe(0);
      }

      await page.evaluate(() => { events.length = 0; });
      await down('Enter');
      await page.clock.runFor(700);
      await page.keyboard.press('Escape');
      await up('Enter');
      await page.clock.runFor(1100);
      await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'playing');
      expect(await sounds()).toEqual(['ui_hold_start', 'ui_hold_progress', 'ui_hold_cancel']);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Resume game' })).toBeFocused();
    });

    if (input === 'keyboard') return;
    test('inventory items move without overflow and return after blocked or missing targets', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 800 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await enterWorld(page, 320);
      const open = page.getByRole('button', { name: 'Inventory' });
      await open.press('Enter');
      const inventory = page.getByRole('dialog', { name: 'Inventory' });
      const tonic = inventory.getByRole('button', { name: /^Healing tonic/ });
      const backpack = inventory.getByRole('group', { name: /^Backpack slot 1,/ });
      const belt = inventory.getByRole('group', { name: /^Quick access slot 2,/ });
      const occupied = inventory.getByRole('group', { name: /^Backpack slot 3,/ });
      const locked = inventory.getByRole('group', { name: 'Quick access slot 4, locked' });
      const heading = inventory.getByRole('heading', { name: 'Inventory' });
      const session = input === 'touch' ? await page.context().newCDPSession(page) : null;
      await expect(inventory).toBeInViewport({ ratio: 1 });
      expect(await inventory.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);

      async function transfer(target, { cancel = false, offsetY = 0, inspect } = {}) {
        const from = await center(tonic);
        const to = await center(target);
        to.y += offsetY;
        if (session) {
          await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
          await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
        } else {
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          await page.mouse.move(to.x, to.y, { steps: 4 });
        }
        await inspect?.();
        if (cancel) await page.keyboard.press('Escape');
        if (session) await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else await page.mouse.up();
      }

      await transfer(belt);
      await expect(belt.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();
      await transfer(occupied);
      await expect(belt.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();
      await transfer(locked);
      await expect(belt.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();
      await transfer(backpack);
      await expect(backpack.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();
      await transfer(heading);
      await transfer(backpack);
      const { height } = await inventory.boundingBox();
      await transfer(inventory, { offsetY: height / 2 - 2, inspect: async () => {
        expect(await inventory.evaluate(node => node.scrollHeight - node.clientHeight)).toBe(0);
      } });
      await transfer(belt, { cancel: true });
      await expect(backpack.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();
      await expect(inventory).toBeVisible();
      expect(await page.evaluate(() => events)).toEqual([
        'ui_button_click', 'ui_modal_open',
        'ui_drag_start', 'ui_drop_valid', 'ui_drag_start', 'ui_drop_invalid', 'ui_drag_start', 'ui_drop_invalid',
        'ui_drag_start', 'ui_drop_valid', 'ui_drag_start', 'ui_drag_start', 'ui_drag_start', 'ui_drag_start'
      ]);
      await page.keyboard.press('Escape');
      await expect(inventory).toBeHidden();
      await expect(open).toBeFocused();
    });
  });
}

test('inventory keyboard navigation restores focus and preserves moves across modal closes', async ({ page }) => {
  await enterWorld(page);
  await expect(page.getByRole('heading', { name: "World's Edge" })).toHaveCount(0);
  const open = page.getByRole('button', { name: 'Inventory' });
  await expect(open).toHaveAttribute('aria-keyshortcuts', 'I');
  await expect(open.getByText('I', { exact: true })).toBeVisible();
  await open.focus();
  await page.keyboard.down('i');
  await page.keyboard.down('i');
  await page.keyboard.up('i');
  const inventory = page.getByRole('dialog', { name: 'Inventory' });
  const tonic = inventory.getByRole('button', { name: /^Healing tonic/ });
  const source = inventory.getByRole('group', { name: /^Backpack slot 1,/ });
  const empty = inventory.getByRole('group', { name: /^Backpack slot 2,/ });
  const occupied = inventory.getByRole('group', { name: /^Backpack slot 3,/ });
  const locked = inventory.getByRole('group', { name: 'Quick access slot 4, locked' });
  const nextRow = inventory.getByRole('group', { name: /^Backpack slot 5,/ });
  const close = inventory.getByRole('button', { name: 'Close' });
  await expect(inventory.getByRole('region', { name: 'Backpack' }).getByRole('group')).toHaveCount(12);
  await expect(inventory.getByRole('region', { name: 'Quick access' }).getByRole('group')).toHaveCount(4);
  await expect(locked).toHaveAttribute('aria-disabled', 'true');
  await expect(close).toBeFocused();
  await expect(close).toHaveText('');
  await expect(close.locator('svg')).toBeVisible();
  const instructions = 'Use Enter to grab or drop, arrow keys to select a slot, and Escape to cancel.';
  await expect(inventory).toHaveAccessibleDescription(instructions);
  await expect(inventory.getByText(instructions)).toBeHidden();
  expect(await inventory.evaluate(node => node.matches(':modal'))).toBe(true);

  await tonic.focus();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(source).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(nextRow).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(occupied).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tonic).toBeFocused();
  await expect(source.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();

  await page.keyboard.press('Enter');
  for (const arrow of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight']) {
    await page.keyboard.press(arrow);
  }
  await expect(locked).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tonic).toBeFocused();
  await expect(source.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();

  for (const [arrow, slot] of [['ArrowRight', empty], ['ArrowLeft', source], ['ArrowRight', empty]]) {
    await page.keyboard.press('Enter');
    await page.keyboard.press(arrow);
    await expect(slot).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(tonic).toBeFocused();
    await expect(slot.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();
  }
  const moveStatus = inventory.getByText('Healing tonic moved to backpack slot 2.');
  await expect(moveStatus).toHaveCSS('clip-path', 'inset(50%)');

  await page.keyboard.press('Enter');
  await expect(empty).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tonic).toBeFocused();
  await expect(empty.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();
  await expect(inventory).toBeVisible();
  expect(await page.evaluate(() => events)).toEqual([
    'ui_button_click', 'ui_modal_open',
    'ui_drag_start', 'ui_drop_invalid', 'ui_drag_start', 'ui_drop_invalid', 'ui_drag_start', 'ui_drop_valid', 'ui_drag_start', 'ui_drop_valid',
    'ui_drag_start', 'ui_drop_valid', 'ui_drag_start'
  ]);
  await page.keyboard.press('Escape');
  await expect(inventory).toBeHidden();
  await expect(open).toBeFocused();
  await open.press('Enter');
  await expect(empty.getByRole('button', { name: /^Healing tonic/ })).toBeVisible();
  await close.press('Enter');
  await expect(open).toBeFocused();
  expect((await page.evaluate(() => events)).slice(-5)).toEqual([
    'ui_modal_close', 'ui_button_click', 'ui_modal_open', 'ui_close_click', 'ui_modal_close'
  ]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Resume game' })).toBeFocused();
  await page.keyboard.press('i');
  await expect(inventory).toBeHidden();
});

for (const width of [390, 620]) test(`settings keep the same bounds and footer at ${width}px with inactive controls excluded from focus`, async ({ page }) => {
  await mountGame(page, { width });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.locator('.play-settings');
  const footer = page.locator('.play-settings-footer');
  const before = [await settings.boundingBox(), await footer.boundingBox()];
  for (const [name, control] of [['Interface', 'checkbox'], ['Graphics', 'button'], ['Audio', 'slider']]) {
    const tab = page.getByRole('tab', { name, exact: true });
    await tab.click();
    expect([await settings.boundingBox(), await footer.boundingBox()]).toEqual(before);
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    const inactive = page.locator('.play-settings-panel[aria-hidden="true"]');
    await expect(inactive).toHaveCount(2);
    expect(await inactive.evaluateAll(nodes => nodes.every(node => node.inert))).toBe(true);
    await inactive.first().locator('input, button').first().evaluate(node => node.focus());
    await expect(tab).toBeFocused();
    await tab.press('Tab');
    await expect(page.getByRole('tabpanel').getByRole(control).first()).toBeFocused();
  }
});

test('game retains settings and returns through the pause context', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mountGame(page);
  const menuBottom = await page.getByRole('button', { name: 'Exit', exact: true })
    .evaluate(button => button.getBoundingClientRect().bottom);
  await expect(page.getByRole('button', { name: 'Save game', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Save game', exact: true }).press('Enter');
  expect(await page.evaluate(() => events)).toEqual(['ui_button_disabled_click']);
  await page.evaluate(() => { events.length = 0; });
  await page.getByRole('button', { name: 'New game', exact: true }).press('Enter');
  await expect(page.getByRole('region', { name: 'Loot cards' })).toBeVisible();
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click']);
  await expect(page.locator('.play-content--outgoing')).toBeEmpty();
  await page.locator('.play-world__view').click({ position: { x: 650, y: 410 } });
  await expect(page.locator('body')).toBeFocused();
  await page.keyboard.press('Escape');
  const pause = page.getByRole('complementary', { name: 'Pause', exact: true });
  await expect(pause).toBeVisible();
  const returnToMenu = pause.getByRole('button', { name: 'Main menu', exact: true });
  expect(await returnToMenu.evaluate(button => button.getBoundingClientRect().bottom)).toBeCloseTo(menuBottom, 1);
  await expect(page.locator('.play-content:not(.play-content--outgoing) .play-world__view')).toHaveAttribute('inert', '');
  await expect(pause.getByRole('button', { name: 'Resume game' })).toBeFocused();
  await pause.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(pause).toBeHidden();
  await page.getByRole('slider', { name: 'UI volume' }).fill('40');
  expect(await page.evaluate(() => volumes.at(-1))).toBe(.4);
  await page.getByRole('tab', { name: 'Interface', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Subtitles' }).uncheck();
  await page.getByRole('switch', { name: 'Hints' }).uncheck();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Settings applied' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pause).toBeVisible();
  await pause.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Subtitles' })).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Hints' })).not.toBeChecked();
  await page.getByRole('tab', { name: 'Audio', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'UI volume' })).toHaveValue('40');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Return to main menu?' });
  const cancel = confirmation.getByRole('button', { name: 'Cancel', exact: true });
  await returnToMenu.click();
  await expect(confirmation).toBeVisible();
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirmation).toBeHidden();
  await expect(returnToMenu).toBeFocused();
  await expect(pause).toBeVisible();
  await returnToMenu.press('Enter');
  await cancel.press('Enter');
  await expect(confirmation).toBeHidden();
  await expect(pause).toBeVisible();
  await returnToMenu.click();
  const confirm = confirmation.getByRole('button', { name: 'Return to menu', exact: true });
  expect(await confirm.evaluate(clickThroughBlack)).toEqual(['rgb(0, 0, 0)', '1', '0']);
  await expect(confirmation).toBeHidden();
  const continueGame = page.getByRole('button', { name: 'Continue', exact: true });
  await expect(continueGame).toBeEnabled();
  expect(await page.evaluate(() => events)).not.toContain('ui_start_transition');
  await page.mouse.move(0, 0);
  await page.evaluate(() => { events.length = 0; });
  expect(await continueGame.evaluate(clickThroughBlack)).toEqual(['rgb(0, 0, 0)', '1', '0']);
  await expect(page.getByRole('region', { name: 'Loot cards' })).toBeVisible();
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click']);
  const catalog = await page.evaluate(() => SFXCore.EVENTS.map(event => event.id));
  expect((await page.evaluate(() => events)).every(eventId => catalog.includes(eventId))).toBe(true);
});

test('credits opens and dismisses a modal, deactivation is silent, and Exit returns to the start screen', async ({ page }) => {
  await mountGame(page);
  const trigger = page.getByRole('button', { name: 'Credits', exact: true });
  const credits = page.getByRole('dialog', { name: 'Credits' });
  const close = credits.getByRole('button', { name: 'Close', exact: true });
  await trigger.press('Enter');
  await expect(credits.getByRole('listitem')).toHaveText([
    'Captain Click — buttons', 'Bleep McBoop — sound effects', 'Professor Whoops — unintended features'
  ]);
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(credits).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  await close.press('Enter');
  await expect(credits).toBeHidden();
  await expect.poll(() => page.evaluate(() => events.filter(id => id.startsWith('ui_modal_')))).toEqual([
    'ui_modal_open', 'ui_modal_close', 'ui_modal_open', 'ui_modal_close'
  ]);
  await trigger.press('Enter');
  await page.evaluate(() => { events.length = 0; game.setActive(false); });
  await expect(credits).toBeHidden();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  expect(await page.evaluate(() => events)).toEqual([]);
  await page.evaluate(() => game.setActive(true));
  expect(await page.evaluate(() => events)).toEqual([]);
  await page.getByRole('button', { name: 'Exit', exact: true }).press('Enter');
  await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'start');
  await expect(page.getByRole('button', { name: 'Press to play', exact: true })).toBeFocused();
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click']);
  await page.getByRole('button', { name: 'Press to play', exact: true }).press('Enter');
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click', 'ui_start_click', 'ui_start_transition']);
});

test('start fades through a dark frame before revealing the main menu and respects reduced motion', async ({ page }) => {
  await mountGame(page, { start: false });
  const outgoing = page.locator('.play-content--outgoing');
  const fade = await page.getByRole('button', { name: 'Press to play', exact: true }).evaluate(button => {
    button.click();
    const layer = document.querySelector('.play-content--outgoing');
    const previousScreen = layer.firstElementChild;
    const [revealMenu] = layer.getAnimations();
    const [dimStart] = previousScreen.getAnimations();
    const frames = [0, 0.25, 0.5, 0.75].map(progress => {
      for (const animation of [revealMenu, dimStart]) {
        animation.pause();
        animation.currentTime = animation.effect.getTiming().duration * progress;
      }
      return [Number(getComputedStyle(previousScreen).opacity), Number(getComputedStyle(layer).opacity)];
    });
    return { inert: layer.inert, previousScreen: previousScreen.textContent, frames };
  });
  expect(fade.inert).toBe(true);
  expect(fade.previousScreen).toBe('SuperGamePress to play');
  const [start, dimming, dark, revealing] = fade.frames;
  expect(start).toEqual([1, 1]);
  expect(dimming[0]).toBeGreaterThan(0);
  expect(dimming[0]).toBeLessThan(1);
  expect(dimming[1]).toBe(1);
  expect(dark).toEqual([0, 1]);
  expect(revealing[0]).toBe(0);
  expect(revealing[1]).toBeGreaterThan(0);
  expect(revealing[1]).toBeLessThan(1);
  await expect(page.getByRole('button', { name: 'New game' })).toBeVisible();
  await outgoing.evaluate(layer => layer.getAnimations()[0].finish());
  await expect(outgoing).toBeEmpty();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Exit' }).press('Enter');
  await expect(outgoing).toBeEmpty();
  await expect(page.getByRole('button', { name: 'Press to play', exact: true })).toBeFocused();
});

test('New game shows loading progress between two black transitions', async ({ page }) => {
  await page.clock.install();
  await mountGame(page);
  await page.evaluate(() => {
    window.blackouts = [];
    const layer = document.querySelector('.play-content--outgoing');
    new MutationObserver(() => {
      if (layer.firstElementChild && layer.classList.contains('play-content--blackout')) {
        blackouts.push([layer.firstElementChild.className, getComputedStyle(layer).backgroundColor]);
      }
    }).observe(layer, { childList: true });
  });
  await page.getByRole('button', { name: 'New game', exact: true }).press('Enter');
  const progress = page.getByRole('progressbar', { name: 'Loading game' });
  await expect(progress).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Loading game' })).toBeFocused();
  await page.clock.runFor(650);
  const loaded = await progress.evaluate(node => node.value);
  expect(loaded).toBeGreaterThan(0);
  expect(loaded).toBeLessThan(100);
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click']);
  await page.clock.runFor(1200);
  await expect(page.getByRole('group', { name: 'Objective' })).toBeFocused();
  expect(await page.evaluate(() => blackouts)).toEqual([
    ['play-main', 'rgb(0, 0, 0)'], ['play-loading', 'rgb(0, 0, 0)']
  ]);
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click']);
});

test('leaving Game during loading cancels the pending start', async ({ page }) => {
  await page.clock.install();
  await mountGame(page);
  await page.getByRole('button', { name: 'New game', exact: true }).press('Enter');
  await expect(page.getByRole('progressbar', { name: 'Loading game' })).toBeVisible();
  await page.evaluate(() => { game.setActive(false); game.setActive(true); });
  await page.clock.fastForward(2000);
  await expect(page.getByRole('button', { name: 'Save game' })).toBeDisabled();
  await expect(page.getByRole('progressbar')).toBeHidden();
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click']);
});

test('pause drawer slides in from the left and slides back over the same game view', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await mountGame(page);
  await page.getByRole('button', { name: 'New game', exact: true }).press('Enter');
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  const positions = await pause.evaluate(button => {
    const world = button.closest('.play-world');
    const drawer = world.querySelector('.play-pause');
    const left = world.getBoundingClientRect().left;
    const width = drawer.getBoundingClientRect().width;
    const sample = () => {
      const slide = drawer.getAnimations().find(animation => animation.transitionProperty === 'transform');
      slide.pause();
      const offsets = [0, 0.5, 1].map(progress => {
        slide.currentTime = slide.effect.getTiming().duration * progress;
        return Math.round((drawer.getBoundingClientRect().left - left) / width * 100);
      });
      slide.finish();
      return offsets;
    };

    button.click();
    const opening = sample();
    drawer.querySelector('[data-play-action="resume"]').click();
    const closing = sample();
    return { opening, closing, sameView: world.isConnected };
  });
  expect(positions).toEqual({ opening: [-100, -50, 0], closing: [0, -50, -100], sameView: true });
  await expect(pause).toBeFocused();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const view = page.locator('.play-content:not(.play-content--outgoing) .play-world__view');
  const shadeOpacity = () => view.evaluate(node => getComputedStyle(node, '::after').opacity);
  expect(await shadeOpacity()).toBe('0');
  await page.keyboard.press('Escape');
  const drawer = page.getByRole('complementary', { name: 'Pause' });
  await expect(drawer).toHaveCSS('transform', 'none');
  expect(await drawer.evaluate(node => node.getAnimations())).toEqual([]);
  expect(await shadeOpacity()).toBe('1');
  await page.keyboard.press('Escape');
  expect(await shadeOpacity()).toBe('0');
});

test('settings scroll on every tab, emit shared scroll events, and keep the footer fixed', async ({ page }) => {
  await mountGame(page, { width: 620 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const footer = page.locator('.play-settings-footer');
  const bounds = await footer.boundingBox();
  for (const name of ['Audio', 'Interface', 'Graphics']) {
    await page.getByRole('tab', { name, exact: true }).click();
    const panel = page.getByRole('tabpanel');
    expect(await panel.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
    await page.evaluate(() => { events.length = 0; });
    await panel.hover();
    await page.mouse.wheel(0, 100);
    await expect.poll(() => panel.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => events.includes('ui_scroll_step'))).toBe(true);
    await page.mouse.wheel(0, 10000);
    await expect.poll(() => panel.evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(1);
    await expect.poll(() => page.evaluate(() => events.filter(id => id === 'ui_scroll_boundary').length)).toBe(1);
    expect(await footer.boundingBox()).toEqual(bounds);
    await page.mouse.wheel(0, -10000);
    await expect.poll(() => panel.evaluate(node => node.scrollTop)).toBe(0);
    await expect.poll(() => page.evaluate(() => events.filter(id => id === 'ui_scroll_boundary').length)).toBe(2);
  }
  await page.evaluate(() => { game.setActive(false); events.length = 0; });
  await page.getByRole('tabpanel').evaluate(node => { node.scrollTop = 100; });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => events)).toEqual([]);
});

test('settings arrows select rows and adjust values while Q and E cycle tabs', async ({ page }) => {
  await mountGame(page, { width: 620 });
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter');
  const volume = page.getByRole('slider', { name: 'UI volume' });
  const music = page.getByRole('slider', { name: 'Music volume' });
  const selectedTab = page.getByRole('tab', { selected: true });
  await expect(volume).toBeFocused();
  await page.evaluate(() => { events.length = 0; });
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(music).toBeFocused();
  await expect(volume).toHaveValue('100');
  expect(await page.evaluate(() => events)).toEqual(['ui_focus_move']);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  await expect(volume).toHaveValue('99');
  expect(await page.evaluate(() => volumes)).toEqual([0.99]);

  await page.keyboard.press('e');
  await expect(selectedTab).toHaveText('Interface');
  const subtitles = page.getByRole('checkbox', { name: 'Subtitles' });
  const hints = page.getByRole('switch', { name: 'Hints' });
  await expect(subtitles).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(subtitles).not.toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(hints).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(hints).not.toBeChecked();
  await page.keyboard.press('ArrowRight');
  await expect(hints).toBeChecked();
  expect(await page.evaluate(() => events.filter(id => id.startsWith('ui_checkbox_') || id.startsWith('ui_toggle_')))).toEqual([
    'ui_checkbox_off', 'ui_toggle_off', 'ui_toggle_on'
  ]);

  for (let index = 0; index < 9; index++) await page.keyboard.press('ArrowDown');
  const cameraShake = page.getByRole('switch', { name: 'Camera shake' });
  await expect(cameraShake).toBeFocused();
  await expect(cameraShake).toBeInViewport({ ratio: 1 });
  expect(await page.getByRole('tabpanel').evaluate(panel => panel.scrollTop)).toBeGreaterThan(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => events.filter(id => id.startsWith('ui_scroll_')))).toEqual([]);

  await page.keyboard.press('e');
  await expect(selectedTab).toHaveText('Graphics');
  const quality = page.getByRole('button', { name: /^Graphics quality/ });
  await expect(quality).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(quality).toHaveText('Ultra');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect(quality).toHaveText('High');
  expect(await page.evaluate(() => events.filter(id => id.startsWith('ui_select_')))).toEqual(['ui_select_change', 'ui_select_change']);

  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('q');
  await expect(subtitles).toBeFocused();
  await expect(page.getByRole('listbox')).toBeHidden();
  await page.keyboard.press('q');
  await expect(volume).toBeFocused();
  await page.keyboard.press('q');
  await expect(selectedTab).toHaveText('Graphics');
  await expect(quality).toBeFocused();
  await page.keyboard.press('e');
  await expect(selectedTab).toHaveText('Audio');
  await expect(volume).toBeFocused();
});

test('keyboard tabs and dropdown emit one event per choice and Escape only dismisses dropdown', async ({ page }) => {
  await mountGame(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter');
  const sound = page.getByRole('tab', { name: 'Audio', exact: true });
  await sound.focus();
  await sound.press('End');
  await expect(page.getByRole('tab', { name: 'Graphics', exact: true })).toBeFocused();
  const quality = page.getByRole('button', { name: 'Graphics quality High', exact: true });
  await quality.press('Enter');
  await expect(page.getByRole('option', { name: 'High', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Graphics quality Ultra', exact: true })).toBeFocused();
  expect(await page.evaluate(() => events.filter(id => id.startsWith('ui_select_')))).toEqual(['ui_select_open', 'ui_select_change']);
  await page.getByRole('button', { name: 'Graphics quality Ultra', exact: true }).press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  expect(await page.evaluate(() => events.filter(id => id.startsWith('ui_select_')))).toEqual(['ui_select_open', 'ui_select_change', 'ui_select_open', 'ui_select_close']);
});
