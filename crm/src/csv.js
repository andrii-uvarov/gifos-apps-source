/* Nano CRM — RFC 4180 CSV parser/writer. Handles quotes, embedded newlines/commas, BOM, CRLF, and ; or tab delimiter autodetect. */
(function (NC) {
  'use strict';

  function detectDelimiter(text) {
    // Look at the first logical line (outside quotes) and count candidates.
    let inQ = false; const counts = { ',': 0, ';': 0, '\t': 0 };
    for (let i = 0; i < text.length && i < 20000; i++) {
      const ch = text[i];
      if (ch === '"') inQ = !inQ;
      else if (!inQ && (ch === '\n' || ch === '\r')) break;
      else if (!inQ && ch in counts) counts[ch]++;
    }
    let best = ','; for (const d of [';', '\t']) if (counts[d] > counts[best]) best = d;
    return best;
  }

  /** Parse CSV text into array of rows (arrays of strings). */
  function parseRows(text, delimiter) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const d = delimiter || detectDelimiter(text);
    const rows = []; let row = []; let field = ''; let inQ = false; let i = 0; const n = text.length;
    while (i < n) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } inQ = false; i++; continue; }
        field += ch; i++; continue;
      }
      if (ch === '"' && field === '') { inQ = true; i++; continue; }
      if (ch === d) { row.push(field); field = ''; i++; continue; }
      if (ch === '\r' || ch === '\n') {
        row.push(field); field = ''; rows.push(row); row = [];
        if (ch === '\r' && text[i + 1] === '\n') i++;
        i++; continue;
      }
      field += ch; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter((r) => !(r.length === 1 && r[0] === ''));
  }

  /** Parse CSV with a header row → {headers, records: [{header: value}], rows} */
  function parse(text) {
    const rows = parseRows(text);
    if (!rows.length) return { headers: [], records: [], rows: [] };
    const headers = rows[0].map((h, i) => h.trim() || 'Column ' + (i + 1));
    // de-duplicate headers
    const seen = {}; for (let i = 0; i < headers.length; i++) { const h = headers[i]; if (seen[h]) headers[i] = h + ' (' + (++seen[h]) + ')'; else seen[h] = 1; }
    const records = rows.slice(1).map((r) => { const o = {}; headers.forEach((h, i) => { o[h] = r[i] != null ? r[i] : ''; }); return o; });
    return { headers, records, rows: rows.slice(1) };
  }

  function cell(v) {
    if (v == null) return '';
    if (Array.isArray(v)) v = v.join('; ');
    let s = typeof v === 'string' ? v : String(v);
    // Neutralize spreadsheet formula injection for text that starts with = + - @ (but keep plain numbers like -5 or +1-555).
    if (/^[=@]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?[\d\s().-]+$/.test(s))) s = "'" + s;
    return /[",\r\n;]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /** Write rows (array of arrays) to CSV with CRLF line endings and a UTF-8 BOM (so Excel shows non-English text correctly). */
  function stringify(headers, rows) {
    return '\uFEFF' + [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  NC.csv = { parse, parseRows, stringify, detectDelimiter };
})(globalThis.NC = globalThis.NC || {});
