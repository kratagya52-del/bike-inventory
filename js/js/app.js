(function () {
  'use strict';

  var API_URL = (window.APP_CONFIG && window.APP_CONFIG.API_URL) || '';
  var PIN_KEY = 'bikeInv.pin';
  var MAX_SHOWN = 200;
  var state = { pin: '', items: [], syncedAt: null, loading: false };

  function $(id) { return document.getElementById(id); }

  // ----- phone storage (wrapped, because it can fail or be empty) -----
  function saveLocal(key, val) {
    try { if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) {}
  }
  function readLocal(key) {
    try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
  }

  // ----- screens -----
  function showScreen(name) {
    ['loadingScreen', 'loginScreen', 'appScreen'].forEach(function (id) {
      $(id).classList.toggle('hidden', id !== name);
    });
  }
  function setLoginMsg(text, isInfo) {
    var el = $('loginMsg');
    el.textContent = text || '';
    el.className = 'msg' + (isInfo ? ' info' : '');
  }
  function setBanner(text) {
    var el = $('banner');
    el.textContent = text || '';
    el.classList.toggle('hidden', !text);
  }

  // ----- server calls (POST, text/plain, same as the tested backend) -----
  async function api(payload) {
    if (API_URL.indexOf('https://script.google.com/') !== 0 || API_URL.slice(-5) !== '/exec') {
      return { ok: false, code: 'NO_URL', message: 'The Apps Script URL is not set correctly in js/config.js.' };
    }
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 30000);
    try {
      var res = await fetch(API_URL, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload)
      });
      var raw = await res.text();
      try {
        return JSON.parse(raw);
      } catch (e) {
        return { ok: false, code: 'NOT_JSON', message: 'The server sent an unexpected reply. Check that the deployment access is set to "Anyone".' };
      }
    } catch (err) {
      return {
        ok: false, code: 'NETWORK',
        message: err.name === 'AbortError'
          ? 'The server took too long. Check your signal and try again.'
          : 'Could not reach the server. Check your internet and try again.'
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // ----- login -----
  async function unlock() {
    var pin = $('pinInput').value;
    if (!pin) { setLoginMsg('Please enter the PIN.'); return; }
    $('unlockBtn').disabled = true;
    setLoginMsg('Checking…', true);
    var r = await api({ action: 'check', pin: pin });
    $('unlockBtn').disabled = false;
    if (r.ok) {
      state.pin = pin;
      saveLocal(PIN_KEY, pin);
      $('pinInput').value = '';
      setLoginMsg('');
      enterApp();
    } else {
      setLoginMsg(r.message);
    }
  }

  function lock(message) {
    state.pin = '';
    state.items = [];
    saveLocal(PIN_KEY, null);
    $('searchInput').value = '';
    $('list').textContent = '';
    setBanner('');
    setLoginMsg(message || '', true);
    showScreen('loginScreen');
  }

  // ----- inventory -----
  function enterApp() {
    showScreen('appScreen');
    refresh();
  }

  async function refresh() {
    if (state.loading) return;
    state.loading = true;
    $('refreshBtn').disabled = true;
    setBanner('');
    $('statusLine').textContent = 'Loading inventory…';

    var r = await api({ action: 'list', pin: state.pin });

    state.loading = false;
    $('refreshBtn').disabled = false;

    if (r.ok && r.data && Array.isArray(r.data.items)) {
      state.items = r.data.items.slice().reverse();   // newest rows first
      state.syncedAt = new Date();
      render();
      return;
    }
    if (r.code === 'BAD_PIN') {
      lock('The PIN has changed or is no longer valid. Please enter the current PIN.');
      return;
    }
    setBanner(r.message + (state.items.length ? ' Showing the last loaded data.' : ''));
    render();
  }

  function normalize(s) {
    return String(s || '').toLowerCase().replace(/[\s\-_.\/]/g, '');
  }

  function cell(label, value) {
    var d = document.createElement('div');
    var l = document.createElement('div');
    l.className = 'lbl'; l.textContent = label;
    var v = document.createElement('div');
    v.className = 'val'; v.textContent = value || '—';
    d.appendChild(l); d.appendChild(v);
    return d;
  }

  function partCard(it) {
    var card = document.createElement('article');
    card.className = 'part';

    var head = document.createElement('div');
    head.className = 'part-head';
    var pn = document.createElement('div');
    pn.className = 'pn'; pn.textContent = it.partNumber;
    var qty = document.createElement('div');
    qty.className = 'qty'; qty.textContent = 'Qty ' + it.quantity;
    head.appendChild(pn); head.appendChild(qty);

    var name = document.createElement('div');
    name.className = 'name' + (it.partName ? '' : ' muted');
    name.textContent = it.partName || 'No part name';

    var meta = document.createElement('div');
    meta.className = 'meta';
    meta.appendChild(cell('MRP', isFinite(it.mrp) ? '₹' + it.mrp.toFixed(2) : ''));
    meta.appendChild(cell('MFG', it.mfg));
    meta.appendChild(cell('MFG Date', it.mfgDate));
    meta.appendChild(cell('Added', it.date));

    card.appendChild(head); card.appendChild(name); card.appendChild(meta);
    return card;
  }

  function render() {
    var q = normalize($('searchInput').value);
    var matches = state.items.filter(function (it) {
      if (!q) return true;
      return normalize(it.partNumber).indexOf(q) !== -1 ||
             normalize(it.partName).indexOf(q) !== -1 ||
             normalize(it.mfg).indexOf(q) !== -1;
    });

    var list = $('list');
    list.textContent = '';
    matches.slice(0, MAX_SHOWN).forEach(function (it) { list.appendChild(partCard(it)); });

    if (matches.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = state.items.length === 0 ? 'No parts in the inventory yet.' : 'No parts match your search.';
      list.appendChild(empty);
    }

    var status = 'Showing ' + Math.min(matches.length, MAX_SHOWN) + ' of ' + matches.length +
      (q ? ' matching' : '') + ' part rows';
    if (matches.length > MAX_SHOWN) status += ' (type more to narrow the search)';
    if (state.syncedAt) {
      status += ' · Updated ' + state.syncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    $('statusLine').textContent = status;
  }

  // ----- start -----
  $('unlockBtn').addEventListener('click', unlock);
  $('pinInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') unlock(); });
  $('lockBtn').addEventListener('click', function () { lock(''); });
  $('refreshBtn').addEventListener('click', refresh);
  $('searchInput').addEventListener('input', render);

  var savedPin = readLocal(PIN_KEY);
  if (savedPin) {
    state.pin = savedPin;
    enterApp();
  } else {
    showScreen('loginScreen');
  }
})();
