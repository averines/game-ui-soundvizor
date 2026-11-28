import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = (await readFile(path.join(root, 'src/assets/icons/icon.svg'), 'utf8')).replace(/\r\n/g, '\n');
const faviconSvg = (await readFile(path.join(root, 'src/assets/icons/favicon.svg'), 'utf8')).replace(/\r\n/g, '\n');
const iconDir = path.join(root, 'media/icons');
const browser = await chromium.launch({ channel: process.env.CI ? undefined : 'chrome' });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await mkdir(iconDir, { recursive: true });
  for (const [name, size] of [['favicon.png', 64], ['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
    const iconSvg = name === 'favicon.png' ? faviconSvg : svg;
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${iconSvg}`);
    await page.locator('svg').screenshot({ path: path.join(iconDir, name), omitBackground: true });
    console.log(`Generated media/icons/${name} (${size}x${size}).`);
  }
  const iconSourceHash = createHash('sha256').update(svg).update('\0').update(faviconSvg).digest('hex');
  await writeFile(path.join(iconDir, 'icon-source.sha256'), `${iconSourceHash}\n`);
} finally {
  await browser.close();
}
