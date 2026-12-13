import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => readFile(path.join(root, name), 'utf8');
const iconDir = 'media/icons';
const svg = (await read('src/assets/icons/icon.svg')).replace(/\r\n/g, '\n');
const faviconSvg = (await read('src/assets/icons/favicon.svg')).replace(/\r\n/g, '\n');
const iconSourceHash = createHash('sha256').update(svg).update('\0').update(faviconSvg).digest('hex');
if ((await read(`${iconDir}/icon-source.sha256`)).trim() !== iconSourceHash) {
  throw new Error('An SVG icon changed. Run npm run icons before building.');
}
const shell = await read('src/shell.html');
const css = (await Promise.all(['src/styles.css', 'src/stand.css', 'src/panels.css', 'src/game.css'].map(read))).join('\n');
const js = (await Promise.all(['src/core.js', 'src/media.js', 'src/project.js', 'src/icons.js', 'src/game.js', 'src/stand.js', 'src/panels.js', 'src/placement.js', 'src/samples.js', 'src/app.js'].map(read))).join('\n;\n');
if (/<\/script/i.test(js)) throw new Error('Inline JavaScript contains a closing script tag');
const icon = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const faviconPng = `data:image/png;base64,${(await readFile(path.join(root, iconDir, 'favicon.png'))).toString('base64')}`;
const podium = `data:image/svg+xml;base64,${(await readFile(path.join(root, 'src/assets/podium.svg'))).toString('base64')}`;
const html = shell.replace('/* APP_STYLES */', () => css).replace('/* APP_SCRIPTS */', () => js)
  .replace('/* APP_FAVICON_PNG */', () => faviconPng)
  .replace('/* APP_ICON */', () => icon)
  .replace('/* APP_PODIUM */', () => podium);
await writeFile(path.join(root, 'index.html'), html, 'utf8');

// Publish only the public app, never the source tree or development files.
const files = new Map([
  ['index.html', Buffer.from(html)],
  ['.nojekyll', Buffer.alloc(0)],
  ['LICENSE', await readFile(path.join(root, 'LICENSE'))],
  ['manifest.webmanifest', await readFile(path.join(root, 'manifest.webmanifest'))],
  ...await Promise.all(['favicon.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'].map(async name =>
    [`${iconDir}/${name}`, await readFile(path.join(root, iconDir, name))]))
]);
for (const [name, bytes] of files) {
  const target = path.join(root, 'dist', name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
}
// Reuse the app's tested ZIP writer without adding a packaging dependency.
const context = vm.createContext({ Blob, TextEncoder });
vm.runInContext(await read('src/core.js'), context);
const zip = await context.SFXCore.makeZip([...files].filter(([name]) => name !== '.nojekyll')
  .map(([name, bytes]) => ({ name, blob: new Blob([bytes]) })), { directories: true });
await mkdir(path.join(root, 'releases'), { recursive: true });
const releasePath = 'releases/game-ui-soundvizor-itch.zip';
await writeFile(path.join(root, releasePath), Buffer.from(await zip.arrayBuffer()));
console.log(`Built index.html (${Buffer.byteLength(html)} bytes), dist/ for Pages, and ${releasePath}.`);
