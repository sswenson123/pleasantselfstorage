const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, serve, openPage, minutesPass, plantSeptemberFile, ROOT } = require('./site.js');

const FACILITY = '159d76bf-6636-4e86-87fe-82fc497dc971';
const PICKER = `https://rental-center.storedge.com/?companyId=ef2375f3-b212-4670-bbc0-be544f6614b6&facilityId=${FACILITY}#/move-in`;
const PRICES = { '12x40': 40, '8x11': 65, '10x11': 75, '11x16': 90, '11x18': 100, '10x20': 100, '10x22': 110, '11x20': 110, '10x24': 120, '11x24': 135, '11x26': 140, '11x28': 150 };
const KEYS = Object.keys(PRICES);
// Unit groups in the shipped homepage cards. Read from storEDGE on 22 Dec 2026.
const SHIPPED_GROUPS = {
  '12x40': '469f1ffc-c05f-4fd8-affe-2f7d58c400d9', '10x11': '65921b14-4b39-4549-a549-be02a57c546a',
  '10x20': 'a69cce56-b03e-4cfc-af5e-8ad69f96c9e6', '10x22': '31ea74e8-80f9-4eb1-aaab-db79eb98f6e1',
  '11x20': '925e8e8c-e9f8-45c0-bf01-3a193de6c90b', '10x24': '69ee70f4-7ead-40bf-ba30-0d2aeb195113',
};
// counts: { '10x24': 2 }; sizes not named are 0
function feedWith(counts = {}) {
  return Object.fromEntries(KEYS.map((key) => ['group-' + key, {
    id: 'group-' + key, size: key === '12x40' ? key : key + 'x8', price: PRICES[key],
    available_units_count: key in counts ? counts[key] : 0,
    unit_type: { name: key === '12x40' ? 'Outdoor Storage' : key },
  }]));
}

const readTable = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('tr[data-pl]')].map((r) => {
  const a = r.querySelector('td[data-label="Action"] a');
  const label = r.querySelector('td[data-label="Unit Size"] a');
  return [r.dataset.pl, {
    status: r.querySelector('td[data-label="Status"]').textContent.trim(),
    price: r.querySelector('.price').textContent,
    action: a.textContent, href: a.getAttribute('href'), labelHref: label && label.getAttribute('href'),
  }];
})));
const readHome = (page) => page.evaluate(() => ({
  head: document.getElementById('availHead').textContent,
  intro: document.getElementById('availIntro').textContent.replace(/\s+/g, ' ').trim(),
  cards: Object.fromEntries([...document.querySelectorAll('.ucard')].map((c) => [c.dataset.key, {
    pill: c.querySelector('.ucard-pill').textContent, cta: c.querySelector('.ucard-cta').textContent,
    href: c.querySelector('.ucard-cta').getAttribute('href'), price: c.querySelector('.ucard-price b').textContent,
  }])),
  rows: [...document.querySelectorAll('.wrow')].map((r) => r.dataset.key),
  rowText: document.getElementById('waitWrap').textContent,
  waitShown: !document.getElementById('waitWrap').hidden,
  emptyShown: !document.getElementById('availEmpty').hidden,
}));

function assertRowUnknown(row) {
  assert.equal(row.status, 'Not confirmed');
  assert.equal(row.action, 'Check Online');
  assert.equal(row.href, PICKER);
}
function assertHomeUnknown(home) {
  assert.equal(home.head, 'Units & Availability');
  assert.match(home.intro, /call \(218\) 675-5625/);
  assert.equal(Object.keys(home.cards).length + home.rows.length, 12);
  for (const [key, c] of Object.entries(home.cards)) {
    assert.equal(c.pill, 'Not confirmed');
    assert.equal(c.cta, 'Check Current Availability');
    assert.ok(c.href.endsWith(`utm_content=${key}#/move-in/${FACILITY}/${SHIPPED_GROUPS[key]}`));
  }
  assert.doesNotMatch(home.rowText, /full today|waitlist/i);
  assert.equal(home.emptyShown, false);
}

let browser, server;
test.before(async () => { browser = await chromium.launch(); server = await serve(); });
test.afterEach(() => Promise.all(browser.contexts().map((c) => c.close())));
test.after(async () => { await browser.close(); server.close(); });
const open = (url, reply, options) => {
  const feed = { reply };
  return openPage(browser, server, url, feed, options).then((page) => ({ page, feed }));
};

for (const [name, reply] of [
  ['request blocked', 'offline'],
  ['HTTP 500', 500],
  ['HTTP 503', 503],
  ['no answer', 'hang'],
  ['response is not JSON', '<html>Service Unavailable</html>'],
  ['JSON cut short', '{"a":{"size":"10x20","avail'],
  ['empty feed', {}],
]) {
  test(`failed request (${name}): no size is shown as available or full`, async () => {
    const { page } = await open('/units-prices.html', reply);
    const rows = await readTable(page);
    for (const key of KEYS) {
      assertRowUnknown(rows[key]);
      assert.equal(rows[key].price, '$' + PRICES[key]);
    }
    const { page: home } = await open('/', reply);
    assertHomeUnknown(await readHome(home));
    assert.deepEqual([...page.errors, ...home.errors], []);
  });
}

test('without JavaScript no size is shown as available or full', async () => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.goto(origin + '/units-prices.html');
  assert.equal(await page.locator('tr[data-pl] .tag', { hasText: 'Not confirmed' }).count(), 12);
  await page.goto(origin + '/');
  assert.equal(await page.locator('.ucard-pill', { hasText: 'Not confirmed' }).count(), 6);
  assert.equal(await page.getByText(/available now|full today/i).count(), 0);
});

test('missing data: only the affected sizes are unknown', async () => {
  const reply = feedWith({ '10x24': 2 });
  delete reply['group-8x11'];                              // not in the feed
  delete reply['group-10x11'].available_units_count;       // no count
  reply['group-11x20'].available_units_count = null;       // null count
  const { page } = await open('/units-prices.html', reply);
  const rows = await readTable(page);
  for (const key of ['8x11', '10x11', '11x20']) assertRowUnknown(rows[key]);
  assert.equal(rows['10x24'].status, 'Available');
  assert.equal(rows['11x16'].status, 'Waitlist');

  const { page: homePage } = await open('/', reply);
  const home = await readHome(homePage);
  assert.deepEqual(Object.keys(home.cards), ['10x24', '8x11', '10x11', '11x20']);
  for (const key of ['8x11', '10x11', '11x20']) {
    assert.equal(home.cards[key].pill, 'Not confirmed');
    assert.equal(home.cards[key].price, '$' + PRICES[key]);
  }
  assert.match(home.intro, /1 size available right now/);
  assert.equal(home.rows.length, 8);
});

for (const count of ['3', -1, 1.5, true]) {
  test(`invalid count (${JSON.stringify(count)}) is unknown, and its valid price still shows`, async () => {
    const reply = feedWith({ '10x24': 1, '10x11': count });
    reply['group-10x11'].price = 79;
    const { page } = await open('/units-prices.html', reply);
    const rows = await readTable(page);
    assertRowUnknown(rows['10x11']);
    assert.equal(rows['10x11'].price, '$79');
    assert.equal(rows['10x24'].status, 'Available');
    const { page: homePage } = await open('/', reply);
    const home = await readHome(homePage);
    assert.equal(home.cards['10x11'].pill, 'Not confirmed');
    assert.equal(home.cards['10x11'].price, '$79');
  });
}

test('every size, open: table and homepage buttons go to its own storEDGE unit group', async () => {
  const reply = feedWith(Object.fromEntries(KEYS.map((k) => [k, 1])));
  const { page } = await open('/units-prices.html', reply);
  const rows = await readTable(page);
  const { page: homePage } = await open('/', reply);
  const home = await readHome(homePage);
  for (const key of KEYS) {
    assert.equal(rows[key].status, 'Available');
    assert.equal(rows[key].action, 'Rent Now');
    assert.equal(rows[key].href, `${PICKER}/${FACILITY}/group-${key}`);
    if (rows[key].labelHref) assert.equal(rows[key].labelHref, rows[key].href);
    assert.equal(home.cards[key].pill, 'Available Now');
    assert.ok(home.cards[key].href.endsWith(`utm_content=${key}#/move-in/${FACILITY}/group-${key}`));
  }
  assert.equal(home.waitShown, false);
});

test('every size, full: table and homepage lead to the contact form', async () => {
  const { page } = await open('/units-prices.html', feedWith());
  const rows = await readTable(page);
  for (const key of KEYS) {
    assert.equal(rows[key].status, 'Waitlist');
    assert.equal(rows[key].action, 'Get Notified');
    assert.equal(rows[key].href, 'contact-us.html');
  }
  const { page: homePage } = await open('/', feedWith());
  const home = await readHome(homePage);
  assert.equal(home.emptyShown, true);
  assert.equal(home.rows.length, 12);
  for (const key of KEYS) {
    assert.equal(await homePage.locator(`.wrow[data-key="${key}"] a`).getAttribute('href'), `contact-us.html?size=${key}`);
  }
});

// One size listed more than once. Each case runs with the listings in both orders.
const listing = (id, count, price, type = '10x20', size = '10x20x8') => ({ id, size, price, available_units_count: count, unit_type: { name: type } });
for (const [name, listings, expected] of [
  ['open and full: the open one, with its own price and link', [listing('open', 1, 105), listing('full', 0, 95)], { status: 'Available', price: '$105', id: 'open' }],
  ['two open: the lower price, with its own link', [listing('dear', 2, 120), listing('cheap', 1, 100)], { status: 'Available', price: '$100', id: 'cheap' }],
  ['two open, one without a price: the priced one', [listing('blank', 2, null), listing('priced', 1, 105)], { status: 'Available', price: '$105', id: 'priced' }],
  ['open and no count: the open one', [listing('open', 1, 105), listing('odd', null, 95)], { status: 'Available', price: '$105', id: 'open' }],
  ['full and no count: not confirmed', [listing('full', 0, 100), listing('odd', null, 100)], { status: 'Not confirmed', price: '$100' }],
  ['both full: waitlist', [listing('full', 0, 100), listing('full2', 0, 110)], { status: 'Waitlist', price: '$100' }],
  ['indoor full, outdoor open: outdoor parking is not offered as the indoor unit', [listing('full', 0, 100), listing('lot', 3, 30, 'Outdoor Storage', '10x20')], { status: 'Waitlist', price: '$100' }],
  ['only an outdoor listing: the indoor size is not confirmed', [listing('lot', 3, 30, 'Outdoor Storage', '10x20')], { status: 'Not confirmed', price: '$100' }],
  ['indoor 12x40 open, outdoor full: the indoor unit is not offered as parking',
    [listing('group-12x40', 0, 40, 'Outdoor Storage', '12x40'), listing('barn', 1, 300, '12x40', '12x40x12')], { key: '12x40', status: 'Waitlist', price: '$40' }],
]) {
  test(`size listed twice, ${name}`, async () => {
    const key = expected.key || '10x20';
    for (const order of [listings, [...listings].reverse()]) {
      const reply = feedWith();
      delete reply['group-' + key];
      for (const g of order) reply[g.id] = g;
      const { page } = await open('/units-prices.html', reply);
      const row = (await readTable(page))[key];
      assert.equal(row.status, expected.status);
      assert.equal(row.price, expected.price);
      const { page: homePage } = await open('/', reply);
      const home = await readHome(homePage);
      if (expected.status === 'Waitlist') {
        assert.ok(home.rows.includes(key));
        assert.equal(await homePage.locator(`.wrow[data-key="${key}"] .wrow-price`).textContent(), expected.price + '/mo');
        continue;
      }
      const card = home.cards[key];
      assert.equal(card.price, expected.price);
      assert.equal(card.pill, expected.id ? 'Available Now' : 'Not confirmed');
      for (const href of [row.href, card.href]) {
        assert.ok(href.endsWith(expected.id ? `#/move-in/${FACILITY}/${expected.id}` : '#/move-in') || (!expected.id && href.endsWith(`#/move-in/${FACILITY}`)), href);
      }
    }
  });
}

test('mobile: every size has a visible button that fits the screen', async () => {
  const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const counts = { '12x40': 13, '10x24': 2 };
  const { page } = await open('/units-prices.html', feedWith(counts), phone);
  const { page: home } = await open('/', feedWith(counts), phone);
  for (const key of KEYS) {
    for (const cta of [page.locator(`tr[data-pl="${key}"] td[data-label="Action"] a`), home.locator(`[data-key="${key}"] a`)]) {
      assert.equal(await cta.isVisible(), true, key);
      const box = await cta.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 390, `${key} button fits the screen`);
    }
  }
});

test('stale data: an answer older than five minutes is dropped when re-reads fail', async () => {
  const { page, feed } = await open('/units-prices.html', feedWith({ '10x24': 1 }));
  const { page: home, feed: homeFeed } = await open('/', feedWith({ '10x24': 1 }));
  feed.reply = homeFeed.reply = 503;
  await minutesPass(page, 2);
  await minutesPass(home, 2);
  assert.equal((await readTable(page))['10x24'].status, 'Available');
  assert.equal((await readHome(home)).cards['10x24'].pill, 'Available Now');
  await minutesPass(page, 4);
  await minutesPass(home, 4);
  const rows = await readTable(page);
  for (const key of KEYS) assertRowUnknown(rows[key]);
  assertHomeUnknown(await readHome(home));
});

test('a unit that sells while the page is open moves to the waitlist', async () => {
  const { page, feed } = await open('/units-prices.html', feedWith({ '10x24': 1 }));
  feed.reply = feedWith();
  await minutesPass(page, 1);
  assert.equal((await readTable(page))['10x24'].status, 'Waitlist');
  assert.equal((await readTable(page))['10x24'].href, 'contact-us.html');
});

test('a slow older answer cannot replace a newer one', async () => {
  for (const [url, isWaitlisted] of [
    ['/units-prices.html', async (page) => (await readTable(page))['10x11'].status === 'Waitlist'],
    ['/', async (page) => (await readHome(page)).rows.includes('10x11')],
  ]) {
    let releaseOld;
    const { page, feed } = await open(url, (route, headers) => { releaseOld = () => route.fulfill({ headers, json: feedWith({ '10x11': 1 }) }); });
    feed.reply = feedWith({ '10x24': 1 });
    await minutesPass(page, 2);
    assert.equal(await isWaitlisted(page), true);
    await releaseOld();
    await page.waitForTimeout(150);
    assert.equal(await isWaitlisted(page), true);
  }
});

test('a September file cannot advertise units, whether the feed works or fails', async () => {
  for (const reply of [feedWith(), 503]) {
    const { page } = await open('/units-prices.html', reply);
    await plantSeptemberFile(page);
    const rows = await readTable(page);
    for (const key of KEYS) assert.equal(rows[key].status, reply === 503 ? 'Not confirmed' : 'Waitlist');
    const { page: homePage } = await open('/', reply);
    await plantSeptemberFile(homePage);
    const home = await readHome(homePage);
    if (reply === 503) assertHomeUnknown(home);
    else assert.equal(home.rows.length, 12);
    assert.equal(page.fileReads + homePage.fileReads, 0);
  }
});

test('if the scripts do not load, no size is shown as available or full', async () => {
  const { page } = await open('/units-prices.html', feedWith({ '10x11': 1 }));
  await page.route('**/js/*.js', (route) => route.abort());
  await page.reload({ waitUntil: 'load' });
  const rows = await readTable(page);
  for (const key of KEYS) assertRowUnknown(rows[key]);
  const { page: home } = await open('/', feedWith({ '10x11': 1 }));
  await home.route('**/js/*.js', (route) => route.abort());
  await home.reload({ waitUntil: 'load' });
  assertHomeUnknown(await readHome(home));
});

test('clicking an available card leaves for storEDGE at once, with no re-check first', async () => {
  const { page, feed } = await open('/', feedWith({ '10x24': 1 }));
  feed.reply = 'hang';
  const calls = page.feedCalls;
  const leaving = page.waitForRequest((r) => r.isNavigationRequest() && r.url().includes('rental-center.storedge.com'), { timeout: 2000 });
  await page.locator('.ucard[data-key="10x24"] .ucard-cta').click({ noWaitAfter: true });
  await leaving;
  assert.equal(page.feedCalls, calls);
});

// Clicks one link without leaving the page and returns the events it sent.
async function eventsFrom(page, link) {
  await page.evaluate(() => {
    window.dataLayer.length = 0;
    window.addEventListener('click', (e) => e.preventDefault());
  });
  await link.click();
  return page.evaluate(() => window.dataLayer.filter((e) => /click|outbound/.test(e.event)).map(({ event, unit_size, unit_price, link_type }) => ({ event, unit_size, unit_price, link_type })));
}

test('tracking: a storEDGE card sends one rent click, a waitlist link sends none', async () => {
  for (const reply of [feedWith({ '10x24': 1 }), 503]) {
    const { page } = await open('/', reply);
    assert.deepEqual(await eventsFrom(page, page.locator('.ucard[data-key="10x24"] .ucard-cta')), [
      { event: 'rent_unit_click', unit_size: '10x24', unit_price: 120, link_type: undefined },
      { event: 'storedge_outbound', unit_size: '10x24', unit_price: undefined, link_type: 'deep' },
    ]);
  }
  const { page } = await open('/', feedWith());
  const events = await eventsFrom(page, page.locator('.wrow[data-key="10x24"] a'));
  assert.deepEqual(events.map((e) => e.event), ['waitlist_click']);
});

test('mobile menu opens and leads to the price list', async () => {
  const { page } = await open('/', feedWith(), { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.locator('.nav-toggle').tap();
  const link = page.locator('.main-nav a[href*="units-prices"]').first();
  assert.equal(await link.isVisible(), true);
  await link.tap();
  await page.waitForURL('**/units-prices*');
});

test('no page or script uses the retired availability file', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'data/availability.json')), false);
  for (const f of ['units-prices.html', 'index.html', 'js/availability.js', 'js/rental-cards.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /availability\.json/);
  }
});
