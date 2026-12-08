// Injects the server-rendered app into dist/index.html after `vite build`.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlPath = path.join(root, 'dist', 'index.html');
const ssrDir = path.join(root, 'dist-ssr');

const { render } = await import(pathToFileURL(path.join(ssrDir, 'entry-server.js')).href);
const appHtml = render();

const template = await readFile(htmlPath, 'utf-8');
if (!template.includes('<!--app-html-->')) {
  throw new Error('Placeholder <!--app-html--> not found in dist/index.html');
}
await writeFile(htmlPath, template.replace('<!--app-html-->', appHtml));
await rm(ssrDir, { recursive: true, force: true });

console.log(`Prerendered ${(appHtml.length / 1024).toFixed(1)} kB of HTML into dist/index.html`);
