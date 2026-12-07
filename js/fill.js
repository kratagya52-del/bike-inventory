(function () {
  'use strict';

  function clean(s) { return (s || '').replace(/\s+/g, ' ').trim(); }

  // Reads the OCR text and returns only the fields it is reasonably sure about.
  function parse(raw) {
    var text = (raw || '').replace(/\r/g, '');
    var out = {};
    var m;

    // Part Number: only right after the words PART NUMBER / PART NO
    m = text.match(/PART\s*(?:N[A-Z]{0,2}MBER|NO\.?)\s*[:\-.]?\s*([A-Z0-9][A-Z0-9\-\/]{3,29})/i);
    if (m && /\d/.test(m[1])) out.partNumber = m[1].toUpperCase();

    // MRP: number right after the word MRP
    m = text.match(/MRP[^0-9\n]{0,15}([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
    if (m) {
      var v = parseFloat(m[1].replace(/,/g, ''));
      if (v > 0 && v < 1000000) out.mrp = String(v);
    }

    // Quantity: digits right after the word QUANTITY (so "1N" becomes 1)
    m = text.match(/QUANTITY[^0-9\n]{0,10}(\d{1,5})/i);
    if (m) {
      var q = parseInt(m[1], 10);
      if (q >= 1) out.quantity = String(q);
    }

    // Part Name: rest of the line after PRODUCT / DESCRIPTION
    m = text.match(/(?:PRODUCT|DESCRIPTION)\s*[:\-]\s*([^\n]+)/i);
    if (m) {
      var name = clean(m[1].replace(/[^A-Za-z0-9 ()\-\/&.,]/g, ' '));
      if (name.length >= 3) out.partName = name;
    }

    // MFG Date: month/year after MANUFACTURING / MFG / MFD
    m = text.match(/(?:MANUFACTUR\w*|MFG|MFD)[^0-9\n]{0,40}(\d{1,2})\s*[\/\-.]\s*(\d{4}|\d{2})\b/i);
    if (m) {
      var mon = parseInt(m[1], 10);
      var yr = m[2].length === 2 ? 2000 + parseInt(m[2], 10) : parseInt(m[2], 10);
      var maxYear = new Date().getFullYear() + 1;
      if (mon >= 1 && mon <= 12 && yr >= 1990 && yr <= maxYear) {
        out.mfgDate = (mon < 10 ? '0' : '') + mon + '/' + yr;
      }
    }

    // Manufacturer: only if the packet says "Manufactured by / Marketed by"
    m = text.match(/(?:MANUFACTURED|MARKETED|MFD\.?|MFG\.?)\s*BY\s*[:\-]?\s*([^\n]+)/i);
    if (m) {
      var mk = clean(m[1].replace(/[^A-Za-z0-9 ()\-\/&.,]/g, ' '));
      if (mk.length >= 2) out.manufacturer = mk;
    }

    return out;
  }

  function setVal(id, v) {
    var el = document.getElementById(id);
    if (!el) return;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // Fills only the fields that were found. Returns the names of the fields it filled.
  function run(text) {
    var p = parse(text);
    var map = [
      ['partNumber', 'fPartNumber', 'Part Number'],
      ['mrp', 'fMrp', 'MRP'],
      ['quantity', 'fQuantity', 'Quantity'],
      ['partName', 'fPartName', 'Part Name'],
      ['manufacturer', 'fMfg', 'Manufacturer'],
      ['mfgDate', 'fMfgDate', 'MFG Date']
    ];
    var filled = [];
    map.forEach(function (row) {
      if (p[row[0]]) { setVal(row[1], p[row[0]]); filled.push(row[2]); }
    });
    return filled;
  }

  window.OcrFill = { parse: parse, run: run };
})();
