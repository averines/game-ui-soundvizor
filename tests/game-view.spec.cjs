const { test, expect } = require('@playwright/test');
const path = require('node:path');

async function mountGame(page, { start = true, width } = {}) {
  await page.setContent('<main style="min-height: 800px"></main>');
  await page.addStyleTag({ path: path.join(__dirname, '../src/styles.css') });
  await page.addStyleTag({ path: path.join(__dirname, '../src/game.css') });
  await page.addScriptTag({ path: path.join(__dirname, '../src/core.js') });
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
    await page.getByRole('button', { name: 'Play', exact: true }).press('Enter');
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
  await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'start');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'New game', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => events)).toEqual([]);
  await page.getByRole('button', { name: 'Play', exact: true }).press('Enter');
  await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'menu');
  expect(await page.evaluate(() => events)).toEqual(['ui_start_click', 'ui_start_transition']);
  await page.evaluate(() => { events.length = 0; game.setActive(false); game.setActive(true); });
  await expect(page.locator('.play-scene')).toHaveAttribute('data-screen', 'menu');
  expect(await page.evaluate(() => events)).toEqual([]);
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
  await expect(page.getByRole('heading', { name: "World's Edge" })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: "World's Edge" })).toBeVisible();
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
  await expect(page.getByRole('button', { name: 'Play' })).toBeFocused();
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click']);
  await page.getByRole('button', { name: 'Play' }).press('Enter');
  expect(await page.evaluate(() => events)).toEqual(['ui_menu_click', 'ui_start_click', 'ui_start_transition']);
});

test('start fades through a dark frame before revealing the main menu and respects reduced motion', async ({ page }) => {
  await mountGame(page, { start: false });
  const outgoing = page.locator('.play-content--outgoing');
  const fade = await page.getByRole('button', { name: 'Play' }).evaluate(button => {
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
  expect(fade.previousScreen).toBe('SuperGamePlay');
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
  await expect(page.getByRole('button', { name: 'Play' })).toBeFocused();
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
  await expect(page.getByRole('heading', { name: "World's Edge" })).toBeFocused();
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
