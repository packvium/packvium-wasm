/**
 * Loads `examples/browser/index.html` in headless Chromium and checks what it renders.
 *
 * Kept out of `npm test` on purpose: `run-tests.mjs` reads only the top level of `test/`,
 * and this one needs Playwright, its Chromium and a built `src/pkg/`. Run it with:
 *
 *     PLAYWRIGHT_FROM=<a directory with playwright installed> node --test test/browser/
 *
 * Without PLAYWRIGHT_FROM, `playwright` is resolved from this package.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PACKAGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};

function loadPlaywright() {
  const anchor = process.env.PLAYWRIGHT_FROM
    ? path.join(path.resolve(process.env.PLAYWRIGHT_FROM), 'package.json')
    : import.meta.url;
  return createRequire(anchor)('playwright');
}

/** A static server rooted at the package, so the page's relative imports resolve as published. */
function serve(root) {
  const server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.join(root, pathname.endsWith('/') ? `${pathname}index.html` : pathname);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

test('the browser example packs, validates and renders its placements', async (t) => {
  const { chromium } = loadPlaywright();
  const server = await serve(PACKAGE);
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());

  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto(`http://127.0.0.1:${server.address().port}/examples/browser/`);
  await page.waitForSelector('#output[data-state="done"], #output[data-state="error"]', { timeout: 60000 });

  assert.deepEqual(errors, []);
  assert.equal(await page.getAttribute('#output', 'data-state'), 'done');
  assert.equal(await page.textContent('#status'), 'feasible');
  assert.equal(await page.textContent('#validation'), 'no issues');
  assert.equal(await page.getAttribute('#output', 'data-issues'), '0');
  assert.equal(await page.locator('table.placements').count(), 1);
  assert.equal(await page.locator('table.placements tbody tr').count(), 14);
});
