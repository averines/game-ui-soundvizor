const { test, expect } = require('@playwright/test');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { description } = require('../package.json');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const publicFiles = new Set(['index.html', 'manifest.webmanifest', 'media/icons/favicon.png',
  'media/icons/apple-touch-icon.png', 'media/icons/icon-192.png', 'media/icons/icon-512.png']);
let appServer, hostServer, appOrigin, hostOrigin, faviconHref;

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return [server, `http://127.0.0.1:${server.address().port}`];
}

test.beforeAll(async () => {
  const favicon = await fs.readFile(path.join(root, 'media/icons/favicon.png'));
  faviconHref = `data:image/png;base64,${favicon.toString('base64')}`;
  [appServer, appOrigin] = await listen(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const name = pathname.replace(/^\/game-ui-soundvizor\//, '').replace(/^\//, '') || 'index.html';
    if (!publicFiles.has(name)) { res.writeHead(404).end(); return; }
    try {
      const bytes = await fs.readFile(path.join(root, 'dist', name));
      res.setHeader('Content-Type', name.endsWith('.png') ? 'image/png' :
        name.endsWith('.webmanifest') ? 'application/manifest+json' : 'text/html; charset=utf-8');
      res.end(bytes);
    } catch { res.writeHead(500).end(); }
  });
  [hostServer, hostOrigin] = await listen((_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="en"><title>Embedded build check</title><body style="margin:0">
      <iframe title="SoundVizor" src="${appOrigin}/game-ui-soundvizor/" width="1500" height="900"
      sandbox="allow-scripts allow-same-origin allow-downloads allow-forms allow-modals allow-pointer-lock"
      allow="autoplay; fullscreen" allowfullscreen></iframe></body></html>`);
  });
});

test.afterAll(async () => {
  await Promise.all([appServer, hostServer].filter(Boolean).map(server =>
    new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))));
});

for (const base of ['/', '/game-ui-soundvizor/']) {
  test(`published app works at ${base} with icons, audio, persistence and downloads`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.__audioStarts = 0;
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) { window.__audioStarts++; return start.apply(this, args); };
    });
    await page.goto(appOrigin + base);
    await expect(page.locator('body')).toHaveAttribute('data-save-state', 'ready');
    await expect(page).toHaveTitle('SoundVizor — Game UI Sound Preview');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', description);
    await expect(page.getByRole('link', { name: 'SoundVizor — playground' })).toBeVisible();
    const image = page.locator('.brand__icon');
    await expect(image).toHaveJSProperty('naturalWidth', 512);
    await expect(page.locator('link[rel="icon"][type="image/png"]')).toHaveAttribute('href', faviconHref);
    const manifestUrl = await page.locator('link[rel="manifest"]').evaluate(link => link.href);
    expect(manifestUrl).toBe(`${appOrigin}${base}manifest.webmanifest`);
    const response = await page.request.get(manifestUrl);
    expect(response.ok()).toBeTruthy();
    const manifest = await response.json();
    expect(manifest.name).toBe('SoundVizor');
    expect(manifest.short_name).toBe('SoundVizor');
    expect(manifest.description).toBe(description);
    expect(new URL(manifest.start_url, manifestUrl).pathname).toBe(base);
    const touchIcon = await page.locator('link[rel="apple-touch-icon"]')
      .evaluate(link => ({ src: link.href, sizes: link.sizes.value }));
    expect(touchIcon.src).toBe(`${appOrigin}${base}media/icons/apple-touch-icon.png`);
    expect(touchIcon.sizes).toBe('180x180');
    for (const icon of [...manifest.icons, touchIcon]) {
      const pngResponse = await page.request.get(new URL(icon.src, manifestUrl).href);
      expect(pngResponse.ok()).toBeTruthy();
      const bytes = await pngResponse.body();
      const size = Number(icon.sizes.split('x')[0]);
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
    }
    await page.getByRole('button', { name: 'Try a sample' }).click();
    await expect(page.locator('.sound-card')).toHaveCount(3);
    await expect(page.locator('body')).toHaveAttribute('data-save-state', 'saved');
    await page.locator('.sound-card__play').first().click();
    await expect.poll(() => page.evaluate(() => window.__audioStarts)).toBeGreaterThan(0);
    await page.reload();
    await expect(page.locator('.sound-card')).toHaveCount(3);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download bundle ZIP' }).click();
    const download = await pending;
    expect(await download.failure()).toBeNull();
    const bytes = await fs.readFile(await download.path());
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(bytes.includes(Buffer.from('assignments.csv'))).toBeTruthy();
    expect(errors).toEqual([]);
  });
}

test('cross-origin sandboxed iframe supports audio, project download and restore', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.__audioStarts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) { window.__audioStarts++; return start.apply(this, args); };
  });
  await page.goto(hostOrigin);
  const app = page.frameLocator('iframe[title="SoundVizor"]');
  await expect(app.locator('body')).toHaveAttribute('data-save-state', 'ready');
  await app.getByRole('button', { name: 'Try a sample' }).click();
  await expect(app.locator('.sound-card')).toHaveCount(3);
  await expect(app.locator('body')).toHaveAttribute('data-save-state', 'saved');
  await app.locator('.sound-card__play').first().click();
  await expect.poll(() => app.locator('body').evaluate(() => window.__audioStarts)).toBeGreaterThan(0);
  const pending = page.waitForEvent('download');
  await app.getByRole('button', { name: 'Save', exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('project.sfxproj');
  expect(await download.failure()).toBeNull();
  expect((await fs.stat(await download.path())).size).toBeGreaterThan(1000);
  await page.reload();
  await expect(app.locator('.sound-card')).toHaveCount(3);
  await app.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(app.getByRole('button', { name: 'Save to folder' })).toBeDisabled();
  const bundlePending = page.waitForEvent('download');
  await app.getByRole('button', { name: 'Download bundle ZIP' }).click();
  expect(await (await bundlePending).failure()).toBeNull();
  expect(errors).toEqual([]);
});

test('downloaded HTML works alone without its hosted assets', async ({ page }) => {
  await fs.mkdir(path.join(root, '.scratch'), { recursive: true });
  const directory = await fs.mkdtemp(path.join(root, '.scratch/standalone-'));
  const filename = path.join(directory, 'index.html');
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(request.url()));
  try {
    await fs.copyFile(path.join(root, 'dist/index.html'), filename);
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(filename).href);
    await expect(page.getByRole('button', { name: 'Try a sample' })).toBeEnabled();
    await expect(page.locator('.brand__icon')).toHaveJSProperty('naturalWidth', 512);
    await expect(page.locator('link[rel="icon"][type="image/png"]')).toHaveAttribute('href', faviconHref);
    await expect(page.locator('link[rel="manifest"],link[rel="apple-touch-icon"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Try a sample' }).click();
    await expect(page.locator('.sound-card')).toHaveCount(3);
    await page.getByRole('button', { name: 'Game', exact: true }).click();
    await expect(page.locator('.play-start')).toHaveCSS('background-image', 'none');
    await page.getByRole('button', { name: 'Press to play', exact: true }).click();
    const menu = page.locator('.play-main');
    await expect(menu).toHaveCSS('background-image', 'none');
    await expect(menu.locator('img, canvas')).toHaveCount(0);
    await page.getByRole('button', { name: 'New game' }).click();
    await expect(page.locator('.play-loading')).toHaveCSS('background-image', 'none');
    await expect(page.locator('.play-world__view')).toHaveCSS('background-image', 'none');
    await expect(page.locator('.play-cards__light').first()).toHaveCSS('background-image', /^url\("data:image\/svg\+xml;base64,/);
    expect(requests.filter(url => !url.startsWith('data:'))).toEqual([pathToFileURL(filename).href]);
    expect(errors).toEqual([]);
  } finally {
    await page.goto('about:blank');
    await fs.unlink(filename);
    await fs.rmdir(directory);
  }
});
