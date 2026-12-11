(function () {
  'use strict';

  // Everything loads from this site's own vendor/tesseract/ folder. No CDN, no external server.
  var BASE = new URL('vendor/tesseract', document.baseURI).href.replace(/\/$/, '');
  var PSM = { auto: '3', sparse: '11', block: '6' };
  var LOW_CONF = 80;            // lines below this % are highlighted
  var ENGINE_TIMEOUT = 120000;  // 2 min to load the engine (first time only)
  var READ_TIMEOUT = 90000;     // 90 s to read one photo

  var state = { worker: null, creating: null, running: false, rerun: false, lines: [] };

  function $(id) { return document.getElementById(id); }
  function on(id, evt, fn) { var el = $(id); if (el) el.addEventListener(evt, fn); }

  function setStatus(text, bad) {
    var el = $('ocrStatus');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'ocr-status' + (bad ? ' bad' : '');
  }
  function setBar(p) {
    var fill = $('ocrBarFill');
    if (fill) fill.style.width = Math.max(0, Math.min(100, Math.round((p || 0) * 100))) + '%';
  }
  function showBox(show) {
    var box = $('ocrBox');
    if (box) box.classList.toggle('hidden', !show);
  }
  function showResult(show) {
    var r = $('ocrResult');
    if (r) r.classList.toggle('hidden', !show);
  }
  function resetUi() {
    state.lines = [];
    setStatus('');
    setBar(0);
    showResult(false);
    showBox(false);
    var l = $('ocrLines');
    if (l) l.textContent = '';
  }

  function coded(code, message) {
    var e = new Error(message || code);
    e.code = code;
    return e;
  }

  function withTimeout(promise, ms, code) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(coded(code)); }, ms);
      promise.then(
        function (v) { clearTimeout(t); resolve(v); },
        function (e) { clearTimeout(t); reject(e); }
      );
    });
  }

  function onProgress(m) {
    if (!m || !m.status) return;
    if (m.status === 'recognizing text') {
      var p = typeof m.progress === 'number' ? m.progress : 0;
      setStatus('Reading text… ' + Math.round(p * 100) + '%');
      setBar(p);
    }
  }

  async function getWorker() {
    if (state.worker) return state.worker;
    if (state.creating) return state.creating;
    if (!window.Tesseract || typeof window.Tesseract.createWorker !== 'function') {
      throw coded('NO_ENGINE');
    }
    state.creating = (async function () {
      try {
        var w = await window.Tesseract.createWorker('eng', 1, {
          workerPath: BASE + '/worker.min.js',
          corePath: BASE,
          langPath: BASE,
          logger: onProgress
        });
        state.worker = w;
        return w;
      } finally {
        state.creating = null;
      }
    })();
    return state.creating;
  }

  async function killWorker() {
    var w = state.worker;
    state.worker = null;
    if (w) { try { await w.terminate(); } catch (e) {} }
  }

  function extractLines(data) {
    var out = [];
    function add(text, conf) {
      var t = String(text || '').replace(/\s+/g, ' ').trim();
      if (t) out.push({ text: t, conf: (typeof conf === 'number' && isFinite(conf)) ? conf : null });
    }
    if (data && Array.isArray(data.lines) && data.lines.length) {
      data.lines.forEach(function (l) { add(l.text, l.confidence); });
    } else if (data && Array.isArray(data.blocks)) {
      data.blocks.forEach(function (b) {
        (b.paragraphs || []).forEach(function (p) {
          (p.lines || []).forEach(function (l) { add(l.text, l.confidence); });
        });
      });
    }
    if (!out.length && data && data.text) {
      String(data.text).split(/\r?\n/).forEach(function (t) { add(t, null); });
    }
    return out;
  }

  function renderLines(lines) {
    var box = $('ocrLines');
    if (!box) return;
    box.textContent = '';
    lines.forEach(function (ln) {
      var row = document.createElement('div');
      var low = ln.conf !== null && ln.conf < LOW_CONF;
      row.className = 'ocr-line' + (low ? ' low' : '');
      var t = document.createElement('span');
      t.className = 't';
      t.textContent = ln.text;
      var cf = document.createElement('span');
      cf.className = 'cf';
      cf.textContent = ln.conf === null ? '' : Math.round(ln.conf) + '%';
      row.appendChild(t);
      row.appendChild(cf);
      box.appendChild(row);
    });
  }

  function errorText(err) {
    var code = err && err.code;
    if (code === 'NO_ENGINE') {
      return 'The OCR engine file is missing (vendor/tesseract/tesseract.min.js). You can still type the details by hand.';
    }
    if (code === 'ENGINE_TIMEOUT') {
      return 'The OCR engine took too long to load. Check your signal, then choose the photo again.';
    }
    if (code === 'READ_TIMEOUT') {
      return 'Reading the photo took too long. Try a closer, sharper photo.';
    }
    var msg = String((err && err.message) || err || 'unknown problem').slice(0, 150);
    return 'OCR could not run (' + msg + '). Check that all 7 files are in vendor/tesseract/. You can still type the details by hand.';
  }

  async function runOnce() {
    var sp = window.ScanPhoto;
    if (!sp || !sp.hasImage()) { resetUi(); return; }
    var canvas = sp.getOcrCanvas();
    var layoutEl = $('ocrLayout');
    var mode = (layoutEl && PSM[layoutEl.value]) ? layoutEl.value : 'auto';

    showBox(true);
    showResult(false);
    setBar(0);
    setStatus('Preparing OCR engine… (the first time can take a while)');

    try {
      var worker = await withTimeout(getWorker(), ENGINE_TIMEOUT, 'ENGINE_TIMEOUT');
      if (state.rerun || sp.getOcrCanvas() !== canvas) return;

      await worker.setParameters({
        tessedit_pageseg_mode: PSM[mode],
        preserve_interword_spaces: '1',
        user_defined_dpi: '300'
      });
      setStatus('Reading text… 0%');

      var res = await withTimeout(worker.recognize(canvas), READ_TIMEOUT, 'READ_TIMEOUT');
      if (state.rerun || sp.getOcrCanvas() !== canvas) return;   // a newer photo took over

      state.lines = extractLines(res && res.data);
      setBar(1);
      if (!state.lines.length) {
        showResult(false);
        setStatus('No text could be read. Try a closer, sharper, well-lit photo, or type the details by hand.', true);
      } else {
        renderLines(state.lines);
        showResult(true);
        setStatus('Done. ' + state.lines.length + ' line(s) found.');
      }
    } catch (err) {
      if (state.rerun || (sp.getOcrCanvas && sp.getOcrCanvas() !== canvas)) return;
      if (err && (err.code === 'READ_TIMEOUT' || err.code === 'ENGINE_TIMEOUT' || err.code !== 'NO_ENGINE')) {
        await killWorker();   // start fresh next time
      }
      showResult(false);
      setBar(0);
      setStatus(errorText(err), true);
    }
  }

  // One photo at a time. If a new photo arrives mid-read, the old result is dropped.
  async function run() {
    if (state.running) { state.rerun = true; return; }
    state.running = true;
    try {
      do {
        state.rerun = false;
        await runOnce();
      } while (state.rerun);
    } finally {
      state.running = false;
    }
  }

  on('ocrLayout', 'change', function () {
    if (window.ScanPhoto && window.ScanPhoto.hasImage()) run();
  });

  on('ocrCopyBtn', 'click', async function () {
    var text = state.lines.map(function (l) { return l.text; }).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Text copied.');
    } catch (e) {
      setStatus('Could not copy automatically. Please select the text and copy it by hand.', true);
    }
  });

  if (window.ScanPhoto && typeof window.ScanPhoto.onChange === 'function') {
    window.ScanPhoto.onChange(run);   // photo taken, chosen or removed: OCR starts by itself
  }

  // For the next steps
  window.AutoOcr = {
    getLines: function () { return state.lines.slice(); },
    getText: function () { return state.lines.map(function (l) { return l.text; }).join('\n'); }
  };
})();
