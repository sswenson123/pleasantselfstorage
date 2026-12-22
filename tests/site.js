/**
 * Serves the real site files and answers storEDGE with a chosen response, so
 * the pages run in a real browser. TEST DATA ONLY: nothing here reaches storEDGE.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp' };

function serve() {
  const server = http.createServer((req, res) => {
    let file = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    // GitHub Pages serves /units from units.html and /dir/ from dir/index.html
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    else if (!path.extname(file)) file += '.html';
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** feed.reply: an object (JSON body), a number (HTTP error), a string (raw body), 'offline', 'hang'
 * (never answers) or a function that fulfils the route itself. Change it to change the next answer. */
async function openPage(browser, server, url, feed, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  const page = await context.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  page.errors = [];
  page.missing = [];
  page.feedCalls = 0;
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('response', (r) => { if (r.status() === 404) page.missing.push(r.url()); });
  await page.clock.install();
  await page.route((u) => u.origin !== origin, (route) => {
    if (!route.request().url().includes('rental-center.storedge.com/v1/')) return route.abort();
    page.feedCalls++;
    const headers = { 'access-control-allow-origin': '*' };
    if (feed.reply === 'offline') return route.abort();
    if (feed.reply === 'hang') return;
    if (typeof feed.reply === 'function') return feed.reply(route, headers);
    if (typeof feed.reply === 'number') return route.fulfill({ status: feed.reply, headers, body: 'error' });
    if (typeof feed.reply === 'string') return route.fulfill({ headers, body: feed.reply });
    return route.fulfill({ headers, json: feed.reply });
  });
  await page.goto(origin + url, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  return page;
}

async function minutesPass(page, minutes) {
  for (let i = 0; i < minutes; i++) {
    await page.clock.runFor(60 * 1000);
    await page.waitForTimeout(60);
  }
}

/** A September file that claims everything is open, answered wherever a page might look for it. */
async function plantSeptemberFile(page) {
  page.fileReads = 0;
  await page.route('**/data/availability.json*', (route) => {
    page.fileReads++;
    return route.fulfill({ json: { lastUpdated: '2026-09-07T05:09:32.964Z', units: Object.fromEntries(
      ['8x8', '10x14', '10x20', '10x26', '10x11', '11x20'].map((k) => [k, { price: '$1', available: true }])) } });
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(250);
}

module.exports = { plantSeptemberFile, chromium, serve, openPage, minutesPass, ROOT };
