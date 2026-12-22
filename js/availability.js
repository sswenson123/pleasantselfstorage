/**
 * Pleasant Lake Storage — live pricing & availability for the Units & Prices table.
 *
 * Reads storEDGE's unit-groups API in the browser. Rows are matched by the
 * data-pl="KEY" attribute on each <tr>. Each size is in one of three states:
 *   available  the feed gives a count above 0  → Rent Now for that size
 *   full       the feed gives a count of 0     → Waitlist / Get Notified
 *   unknown    anything else                   → the row shipped in units-prices.html
 *
 * Unknown covers a failed request, a size missing from the feed and a count
 * that isn't a number. It is never shown as available or full.
 */
(function () {
  var FACILITY_ID = '159d76bf-6636-4e86-87fe-82fc497dc971';
  var API_URL  = 'https://rental-center.storedge.com/v1/facilities/' + FACILITY_ID + '/unit-groups';
  var RENT_URL = 'https://rental-center.storedge.com/?companyId=ef2375f3-b212-4670-bbc0-be544f6614b6&facilityId=' + FACILITY_ID + '#/move-in/' + FACILITY_ID + '/';
  var REFRESH_MS = 60 * 1000;      // re-read while the page is being looked at
  var STALE_MS = 5 * 60 * 1000;    // after this without a good read, stop trusting it
  var lastGood = 0;                // when the answer on screen was asked for

  var rows = [].map.call(document.querySelectorAll('tr[data-pl]'), function (el) {
    return { el: el, key: el.getAttribute('data-pl'), shipped: el.innerHTML };
  });

  // "10x11x8" or "12x40" → "WxL" key matching data-pl (the height is dropped)
  function normaliseKey(size) {
    var n = (String(size).match(/\d+/g) || []).map(Number);
    if (n.length < 2) return null;
    n.sort(function (a, b) { return b - a; });
    return n[1] + 'x' + n[0];
  }

  function isKnown(group) {
    return !!group && !!group.id && Number.isInteger(group.available_units_count) && group.available_units_count >= 0;
  }

  // The site sells 12x40 as outdoor parking and every other size as indoor.
  // storEDGE's unit type says "Outdoor Storage" for the parking spaces.
  function rightType(key, group) {
    var type = group.unit_type && group.unit_type.name;
    return !type || /outdoor/i.test(type) === (key === '12x40');
  }

  // When storEDGE lists a size more than once: an open listing wins, then one
  // whose count is unknown, so a size is full only when every listing is full.
  // Between equals the lower price wins. Price and link come from one listing.
  function rank(group) { return !isKnown(group) ? 1 : group.available_units_count > 0 ? 0 : 2; }
  function pick(a, b) {
    if (!a) return b;
    if (rank(a) !== rank(b)) return rank(a) < rank(b) ? a : b;
    return b.price > 0 && !(a.price <= b.price && a.price > 0) ? b : a;
  }

  function cell(row, label) { return row.el.querySelector('td[data-label="' + label + '"]'); }

  function showUnknown(row) {
    row.el.innerHTML = row.shipped;
    row.el.className = '';
  }

  function showPrice(row, price) {
    if (typeof price === 'number' && price > 0) row.el.querySelector('.price').textContent = '$' + price;
  }

  function showKnown(row, group) {
    var available = group.available_units_count > 0;
    var href = available ? RENT_URL + group.id : 'contact-us.html';
    cell(row, 'Status').innerHTML = available
      ? '<span class="tag tag-avail">Available</span>'
      : '<span class="tag tag-wait">Waitlist</span>';
    var action = cell(row, 'Action').querySelector('a');
    action.className = available ? 'btn btn-rent' : 'btn btn-wait';
    action.textContent = available ? 'Rent Now' : 'Get Notified';
    action.setAttribute('href', href);
    // The size label is a link on some rows. Keep it in step with the button.
    var label = cell(row, 'Unit Size').querySelector('a');
    if (label) label.setAttribute('href', href);
    row.el.className = available ? 'row-avail' : 'row-wait';
  }

  function apply(groups, asked) {
    if (!rows.some(function (row) { return isKnown(groups[row.key]); })) return fail();
    rows.forEach(function (row) {
      var group = groups[row.key];
      if (isKnown(group)) showKnown(row, group);
      else showUnknown(row);
      if (group) showPrice(row, group.price);
    });
    lastGood = asked;
  }

  // A single failed re-read keeps a result that is still recent.
  function fail() {
    if (Date.now() - lastGood >= STALE_MS) rows.forEach(showUnknown);
  }

  function load() {
    var asked = Date.now();
    return fetch(API_URL, { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('storEDGE returned ' + r.status);
        return r.json();
      })
      .then(function (raw) {
        var groups = {};
        Object.keys(raw || {}).forEach(function (id) {
          var key = raw[id] && normaliseKey(raw[id].size);
          if (key && rightType(key, raw[id])) groups[key] = pick(groups[key], raw[id]);
        });
        // Requests can finish out of order. Never replace a newer answer with an
        // older one, or show an answer that took too long to arrive.
        if (asked < lastGood || Date.now() - asked >= STALE_MS) return;
        apply(groups, asked);
      })
      .catch(function (err) {
        console.warn('Availability not loaded:', err.message);
        fail();
      });
  }

  function refresh() {
    if (document.hidden) return;
    if (lastGood && Date.now() - lastGood >= STALE_MS) fail();
    load();
  }

  load();
  setInterval(refresh, REFRESH_MS);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pageshow', function (e) { if (e.persisted) refresh(); });
})();
