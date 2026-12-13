/**
 * Small CSV helpers.
 *
 * parse(text): RFC 4180 style (quoted fields, "" escapes, newlines inside quotes);
 * the delimiter (comma, semicolon or tab, as Excel writes them in different locales)
 * is guessed from the header line. A leading byte-order mark is dropped.
 *
 * stringify(rows, columns): for downloads. Cells that a spreadsheet would run as a
 * formula (=, +, -, @ at the start) are prefixed with an apostrophe.
 */

function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch] += 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ',';
}

/** @returns {string[][]} rows of cells; blank lines are skipped */
function parse(input) {
  const text = String(input || '').replace(/^﻿/, '');
  const delim = detectDelimiter(text);
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else inQuotes = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell.trim() === '') { cell = ''; inQuotes = true; continue; }
    if (ch === delim) { row.push(cell); cell = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = []; cell = '';
      continue;
    }
    cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

function cellText(v) {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * @param {object[]} rows
 * @param {Array<[string, string|function]>} columns [header, key or (row) => value]
 */
function stringify(rows, columns) {
  const lines = [columns.map(([h]) => cellText(h)).join(',')];
  for (const r of rows) {
    lines.push(columns.map(([, k]) => cellText(typeof k === 'function' ? k(r) : r[k])).join(','));
  }
  // BOM so Excel opens UTF-8 (Turkish letters) correctly.
  return '﻿' + lines.join('\r\n') + '\r\n';
}

module.exports = { parse, stringify, detectDelimiter };
