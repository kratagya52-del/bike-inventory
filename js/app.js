(function () {
  'use strict';

  var API_URL = (window.APP_CONFIG && window.APP_CONFIG.API_URL) || '';
  var PIN_KEY = 'bikeInv.pin';
  var MAX_SHOWN = 200;
  var state = { pin: '', items: [], syncedAt: null, loading: false, saving: false, attempt: null };

  function $(id) { return document.getElementById(id); }
  function on(id, evt, fn) { var el = $(id); if (el) el.addEventListener(evt, fn); }

  // ----- phone storage (wrapped, because it can fail or be empty) -----
  function saveLocal(key, val) {
    try { if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) {}
  }
  function readLocal(key) {
    try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
  }

  // ----- screens -----
  var SCREENS = ['loadingScreen', 'loginScreen', 'appScreen', 'addScreen'];
  function showScreen(name) {
    SCREENS.forEach(function (id) {
      var el = $(id);
      if (el) el.classList.toggle('hidden', id !== name);
    });
    window.scrollTo(0, 0);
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
    resetForm();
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

  // =====================================================================
  // ADD PART FORM (Step 3b)
  // =====================================================================

  var FIELDS = [
    { key: 'partNumber', input: 'fPartNumber', err: 'errPartNumber' },
    { key: 'mrp',        input: 'fMrp',        err: 'errMrp' },
    { key: 'quantity',   input: 'fQuantity',   err: 'errQuantity' },
    { key: 'partName',   input: 'fPartName',   err: 'errPartName' },
    { key: 'mfg',        input: 'fMfg',        err: 'errMfg' },
    { key: 'mfgDate',    input: 'fMfgDate',    err: 'errMfgDate' }
  ];
  var UNSURE_CODES = ['NETWORK', 'NOT_JSON', 'BUSY', 'SERVER_ERROR'];   // outcome unknown: keep request ID for a safe retry

  function val(id) { var el = $(id); return el ? el.value.trim() : ''; }

  function setFieldError(inputId, errId, text) {
    var inp = $(inputId), err = $(errId);
    if (inp) inp.classList.toggle('invalid', !!text);
    if (err) err.textContent = text || '';
  }
  function clearErrors() {
    FIELDS.forEach(function (p) { setFieldError(p.input, p.err, ''); });
  }
  function setResult(kind, text) {
    var el = $('addResult');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'result' + (kind ? ' ' + kind : '');
  }
  function resetForm() {
    FIELDS.forEach(function (p) { var el = $(p.input); if (el) el.value = ''; });
    clearErrors();
    state.attempt = null;
  }

  function textProblem(s, max, label) {
    if (s.length > max) return label + ' is too long (max ' + max + ' characters).';
    if (s.charAt(0) === '=') return label + ' cannot start with "=".';
    return '';
  }

  // Same rules as the backend. The backend still checks everything again.
  function readForm() {
    var f = {
      partNumber: val('fPartNumber'), mrp: val('fMrp'), quantity: val('fQuantity'),
      partName: val('fPartName'), mfg: val('fMfg'), mfgDate: val('fMfgDate')
    };
    var errs = {};
    var qtyNum = null;

    if (f.partNumber === '') errs.partNumber = 'Part Number is required.';
    else errs.partNumber = textProblem(f.partNumber, 60, 'Part Number');

    if (f.mrp === '') {
      errs.mrp = 'MRP is required.';
    } else if (!/^\d{1,7}(\.\d{1,2})?$/.test(f.mrp)) {
      errs.mrp = 'Enter MRP as a plain number like 150 or 149.50 (no ₹ sign or commas).';
    } else if (Number(f.mrp) <= 0) {
      errs.mrp = 'MRP must be greater than 0.';
    } else if (Number(f.mrp) > 9999999) {
      errs.mrp = 'MRP is too large.';
    }

    if (f.quantity === '') {
      errs.quantity = 'Quantity is required.';
    } else {
      var m = /^(\d{1,6})\s*(?:nos?|n|numbers?|pcs?|pieces?)?\.?$/i.exec(f.quantity);
      if (!m) {
        errs.quantity = 'Quantity must be a whole number like 12.';
      } else {
        qtyNum = Number(m[1]);
        if (qtyNum < 1) { errs.quantity = 'Quantity must be at least 1.'; qtyNum = null; }
        else if (qtyNum > 100000) { errs.quantity = 'Quantity is too large (max 100000).'; qtyNum = null; }
      }
    }

    errs.partName = textProblem(f.partName, 100, 'Part Name');
    errs.mfg = textProblem(f.mfg, 100, 'Manufacturer');
    errs.mfgDate = textProblem(f.mfgDate, 30, 'MFG Date');

    clearErrors();
    var firstBad = '';
    FIELDS.forEach(function (p) {
      if (errs[p.key]) {
        setFieldError(p.input, p.err, errs[p.key]);
        if (!firstBad) firstBad = p.input;
      }
    });
    return { fields: f, qtyNum: qtyNum, firstBad: firstBad };
  }

  function exactKey(s) { return String(s).trim().replace(/\s+/g, ' ').toUpperCase(); }
  function looseKey(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); }

  // Looks only at the phone's copy of the list. It only warns, it never merges.
  function findSimilar(pn) {
    var lk = looseKey(pn), ek = exactKey(pn);
    if (!lk) return '';
    for (var i = 0; i < state.items.length; i++) {
      var other = state.items[i].partNumber;
      if (looseKey(other) === lk && exactKey(other) !== ek) return other;
    }
    return '';
  }

  function newRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  function money(n) { return (typeof n === 'number' && isFinite(n)) ? '₹' + n.toFixed(2) : ''; }

  function successMessage(r) {
    var d = r.data || {};
    var what = (d.partNumber || '') + (d.mrp !== undefined ? ' (' + money(d.mrp) + ')' : '');
    if (r.code === 'MERGED') {
      return { kind: 'good', text: 'Merged: ' + what + '. ' + r.message +
        ' The existing row\'s name, manufacturer and MFG date were kept.' };
    }
    if (r.code === 'ADDED_NEW') {
      return { kind: 'good', text: 'Saved: ' + what + '. ' + r.message };
    }
    if (r.code === 'ALREADY_SAVED') {
      return { kind: 'warn', text: r.message + (what ? ' (' + what + ', total ' + d.total + ')' : '') };
    }
    return { kind: 'good', text: r.message || 'Saved.' };
  }

  function openAdd() {
    clearErrors();
    setResult('', '');
    showScreen('addScreen');
  }

  async function saveAdd() {
    if (state.saving) return;

    var form = readForm();
    if (form.firstBad) {
      setResult('bad', 'Please fix the highlighted fields.');
      var bad = $(form.firstBad);
      if (bad) bad.focus();
      return;
    }
    setResult('', '');
    var f = form.fields;

    if (form.qtyNum > 1000 && !window.confirm('Quantity is ' + form.qtyNum + '. Is that correct?')) return;

    var similar = findSimilar(f.partNumber);
    if (similar && !window.confirm(
      'A similar part number already exists: "' + similar + '".\n' +
      'You typed: "' + f.partNumber + '".\n\n' +
      'They are treated as DIFFERENT parts. Save as a separate part number anyway?')) return;

    // Same entry + retry = same request ID, so the server never adds it twice.
    var fingerprint = JSON.stringify([
      f.partNumber, Math.round(Number(f.mrp) * 100), form.qtyNum, f.partName, f.mfg, f.mfgDate
    ]);
    if (!state.attempt || state.attempt.fingerprint !== fingerprint) {
      state.attempt = { fingerprint: fingerprint, requestId: newRequestId() };
    }

    state.saving = true;
    var btn = $('saveBtn');
    var btnText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    setResult('warn', 'Saving to Google Sheet…');

    var r;
    try {
      r = await api({
        action: 'add',
        pin: state.pin,
        requestId: state.attempt.requestId,
        partNumber: f.partNumber,
        mrp: f.mrp,
        quantity: form.qtyNum,
        partName: f.partName,
        mfg: f.mfg,
        mfgDate: f.mfgDate
      });
    } finally {
      state.saving = false;
      if (btn) { btn.disabled = false; btn.textContent = btnText; }
    }

    if (r.ok) {
      var msg = successMessage(r);
      resetForm();                 // also clears the request ID, so the next entry is a fresh save
      setResult(msg.kind, msg.text);
      window.scrollTo(0, 0);
      refresh();                   // reload the list in the background
      return;
    }

    if (r.code === 'BAD_PIN') {
      lock('The PIN has changed or is no longer valid. Please enter the current PIN.');
      return;
    }

    if (UNSURE_CODES.indexOf(r.code) !== -1) {
      // Not sure whether it saved. Keep the entry and the request ID so a retry is safe.
      setResult('bad', r.message + ' Your entry is kept. Tap Save again to retry. If it already went through, it will not be added twice.');
    } else {
      state.attempt = null;
      setResult('bad', r.message);
    }
    window.scrollTo(0, 0);
  }

    // ----- CSV Export -----
  function exportCSV() {
    var headers = ['Part Number', 'MRP', 'Quantity', 'Part Name', 'Manufacturer', 'MFG Date', 'Added'];

    var rows = state.items.map(function (it) {
      return [it.partNumber, it.mrp, it.quantity, it.partName, it.mfg, it.mfgDate, it.date];
    });

    function escapeCSV(value) {
      var s = String(value == null ? '' : value);
      return '"' + s.replace(/"/g, '""') + '"';
    }

    var csv = '\uFEFF' + [headers].concat(rows)
      .map(function (row) {
        return row.map(escapeCSV).join(',');
      }).join('\r\n');

    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'bike-inventory-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  on('exportBtn', 'click', exportCSV);
  on('unlockBtn', 'click', unlock);
  on('pinInput', 'keydown', function (e) { if (e.key === 'Enter') unlock(); });
  on('lockBtn', 'click', function () { lock(''); });
  on('refreshBtn', 'click', refresh);
  on('searchInput', 'input', render);

  on('addBtn', 'click', openAdd);
  on('backBtn', 'click', function () { showScreen('appScreen'); });
  on('saveBtn', 'click', saveAdd);
  FIELDS.forEach(function (p) {
    on(p.input, 'input', function () { setFieldError(p.input, p.err, ''); });
  });

  var savedPin = readLocal(PIN_KEY);
  if (savedPin) {
    state.pin = savedPin;
    enterApp();
  } else {
    showScreen('loginScreen');
  }
})();
