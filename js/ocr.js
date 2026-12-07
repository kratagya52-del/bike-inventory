(function () {
  'use strict';

  var BASE = new URL('vendor/tesseract/', window.location.href).href;
  var worker = null;
  var working = false;

  function $(id) { return document.getElementById(id); }

  // ---- Build the button and text box (placed under the photo info line) ----
  var info = $('scanInfo');
  if (!info || !window.ScanPhoto) return;

  var box = document.createElement('div');
  box.className = 'hidden';
  box.style.marginTop = '12px';

  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn accent';
  btn.textContent = 'Read Text from Photo';

  var status = document.createElement('p');
  status.className = 'scan-info';
  status.setAttribute('role', 'status');

  var label = document.createElement('div');
  label.className = 'muted small';
  label.style.margin = '10px 0 4px';
  label.textContent = 'Text found in the photo (only for checking, nothing is filled in yet):';

  var out = document.createElement('textarea');
  out.readOnly = true;
  out.rows = 8;
  out.style.cssText = 'width:100%;box-sizing:border-box;background:#111;color:#ff8a1f;' +
    'border:1px solid #ff8a1f;border-radius:8px;padding:10px;font-family:monospace;font-size:14px;';

  box.appendChild(btn);
  box.appendChild(status);
  box.appendChild(label);
  box.appendChild(out);
  info.parentNode.insertBefore(box, info.nextSibling);

  function setStatus(t, bad) {
    status.textContent = t || '';
    status.className = 'scan-info' + (bad ? ' bad' : '');
  }

  // ---- Show the button only when a photo is ready ----
  function refresh() {
    if (window.ScanPhoto.hasImage()) {
      box.classList.remove('hidden');
    } else {
      box.classList.add('hidden');
      out.value = '';
      setStatus('');
    }
  }
  window.ScanPhoto.onChange(refresh);

  // ---- Start Tesseract from our own website files only ----
  async function getWorker() {
    if (worker) return worker;
    worker = await Tesseract.createWorker('eng', 1, {
      workerPath: BASE + 'worker.min.js',
      corePath: BASE,
      langPath: BASE,
      workerBlobURL: false,
      gzip: true,
      logger: function (m) {
        if (m.status === 'recognizing text') {
          setStatus('Reading text… ' + Math.round(m.progress * 100) + '%');
        }
      }
    });
    return worker;
  }

  btn.addEventListener('click', async function () {
    if (working) return;
    var canvas = window.ScanPhoto.getOcrCanvas();
    if (!canvas) { setStatus('Please take or choose a photo first.', true); return; }
    if (typeof Tesseract === 'undefined') {
      setStatus('Text reader files did not load. Please refresh the page.', true);
      return;
    }
    working = true;
    btn.disabled = true;
    out.value = '';
    setStatus('Loading text reader… (first time can take a little while)');
    try {
      var w = await getWorker();
      var result = await w.recognize(canvas);
      var text = (result && result.data && result.data.text) ? result.data.text.trim() : '';
            out.value = text;
      var filled = (text && window.OcrFill) ? window.OcrFill.run(text) : [];
      if (!text) {
        setStatus('No text could be read. Try a closer, sharper photo.', true);
      } else if (filled.length) {
        setStatus('Filled: ' + filled.join(', ') + '. Please check every field before saving.');
      } else {
        setStatus('Text was read, but no fields could be filled safely. Please type them manually.', true);
      }
    } catch (e) {
      setStatus('Could not read the text. Please try again.', true);
    } finally {
      working = false;
      btn.disabled = false;
    }
  });
})();
