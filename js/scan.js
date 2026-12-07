(function () {
  'use strict';

  var MAX_SIDE = 1800;                    // longest side after resizing (pixels)
  var MIN_SIDE_WARN = 900;                // below this, text is probably too small to read
  var MAX_FILE_BYTES = 30 * 1024 * 1024;  // 30 MB
  var state = { token: 0, busy: false, ocrCanvas: null, previewUrl: '', listeners: [] };

  function $(id) { return document.getElementById(id); }
  function on(id, evt, fn) { var el = $(id); if (el) el.addEventListener(evt, fn); }

  function setInfo(text, bad) {
    var el = $('scanInfo');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'scan-info' + (bad ? ' bad' : '');
  }

  function setBusy(b) {
    state.busy = b;
    ['takePhotoBtn', 'galleryBtn', 'scanClearBtn'].forEach(function (id) {
      var el = $(id);
      if (el) el.disabled = b;
    });
  }

  function notify() {
    state.listeners.forEach(function (fn) { try { fn(); } catch (e) {} });
  }

  // Opens the photo. The browser applies the camera's rotation where it can.
  async function decode(file) {
    if (typeof createImageBitmap === 'function') {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) {}
      try { return await createImageBitmap(file); } catch (e) {}
    }
    return await new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
      img.src = url;
    });
  }

  function sizeOf(src) {
    return { w: src.naturalWidth || src.width, h: src.naturalHeight || src.height };
  }

  // Grayscale + simple contrast stretch. No guessing and no text changes, just a clearer picture.
  function makeOcrCanvas(srcCanvas) {
    var w = srcCanvas.width, h = srcCanvas.height;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(srcCanvas, 0, 0);

    var img = ctx.getImageData(0, 0, w, h);
    var d = img.data;
    var hist = new Uint32Array(256);
    var i, g;

    for (i = 0; i < d.length; i += 4) {
      g = ((d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000) | 0;
      d[i] = g;
      hist[g]++;
    }

    var total = w * h, acc = 0, lo = 0, hi = 255;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc >= total * 0.01) { lo = i; break; } }
    acc = 0;
    for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= total * 0.01) { hi = i; break; } }
    var stretch = (hi - lo) >= 30;

    for (i = 0; i < d.length; i += 4) {
      g = d[i];
      if (stretch) {
        g = ((g - lo) * 255) / (hi - lo);
        g = g < 0 ? 0 : (g > 255 ? 255 : g);
      }
      d[i] = d[i + 1] = d[i + 2] = g;
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  function releaseCurrent() {
    if (state.previewUrl) { URL.revokeObjectURL(state.previewUrl); state.previewUrl = ''; }
    if (state.ocrCanvas) { state.ocrCanvas.width = 0; state.ocrCanvas.height = 0; state.ocrCanvas = null; }
  }

  function clearImage() {
    state.token++;                 // cancels any photo still being prepared
    releaseCurrent();
    var img = $('scanImg');
    if (img) img.removeAttribute('src');
    var box = $('scanPreview');
    if (box) box.classList.add('hidden');
    setInfo('');
    setBusy(false);
    notify();
  }

  async function handleFile(file) {
    if (!file) return;
    var token = ++state.token;

    if (file.type && file.type.indexOf('image/') !== 0) {
      setInfo('That file is not a photo. Please choose a JPG or PNG picture.', true);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setInfo('That photo is too large (over 30 MB). Please take a normal photo instead.', true);
      return;
    }

    setBusy(true);
    setInfo('Preparing photo…');

    var src = null, canvas = null;
    try {
      src = await decode(file);
      if (token !== state.token) return;

      var dims = sizeOf(src);
      if (!dims.w || !dims.h) throw new Error('empty image');
      var scale = Math.min(1, MAX_SIDE / Math.max(dims.w, dims.h));
      var w = Math.max(1, Math.round(dims.w * scale));
      var h = Math.max(1, Math.round(dims.h * scale));

      canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(src, 0, 0, w, h);
      if (src.close) src.close();
      src = null;

      var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.85); });
      if (token !== state.token) return;
      if (!blob) throw new Error('preview failed');

      var ocr = makeOcrCanvas(canvas);
      canvas.width = 0; canvas.height = 0; canvas = null;
      if (token !== state.token) { ocr.width = 0; ocr.height = 0; return; }

      releaseCurrent();
      state.ocrCanvas = ocr;
      state.previewUrl = URL.createObjectURL(blob);

      var img = $('scanImg');
      if (img) img.src = state.previewUrl;
      var box = $('scanPreview');
      if (box) box.classList.remove('hidden');

      var info = 'Photo ready (' + w + ' × ' + h + ').';
      if (Math.max(w, h) < MIN_SIDE_WARN) {
        info += ' This photo is small, so printed text may be hard to read. A closer, sharper photo works better.';
      }
      setInfo(info);
      notify();
    } catch (err) {
      if (token !== state.token) return;
      if (src && src.close) src.close();
      setInfo('This photo could not be opened. Please try a different photo or take a new one.', true);
    } finally {
      if (token === state.token) setBusy(false);
    }
  }

  function bindInput(inputId) {
    on(inputId, 'change', function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = '';           // lets the same photo be chosen again later
      handleFile(file);
    });
  }

  on('takePhotoBtn', 'click', function () { var el = $('camInput'); if (el) el.click(); });
  on('galleryBtn', 'click', function () { var el = $('galleryInput'); if (el) el.click(); });
  on('scanClearBtn', 'click', clearImage);
  bindInput('camInput');
  bindInput('galleryInput');

  // Used by the OCR step later
  window.ScanPhoto = {
    hasImage: function () { return !!state.ocrCanvas; },
    getOcrCanvas: function () { return state.ocrCanvas; },
    getPreviewUrl: function () { return state.previewUrl; },
    clear: clearImage,
    onChange: function (fn) { state.listeners.push(fn); }
  };
})();
