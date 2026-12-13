/**
 * Accessibility checks run in the browser tests (WCAG 2.1 AA basics):
 *   - page language and title set, ids unique
 *   - images have alt text
 *   - every control (button, link, field, tab...) has an accessible name, read from
 *     Chrome's own accessibility tree (what screen readers get)
 *   - text contrast at least 4.5:1 (3:1 for large text)
 * Returns a list of problems; empty means the page passes.
 */

const NAMED_ROLES = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'searchbox', 'menuitem', 'tab', 'switch', 'listbox', 'spinbutton', 'slider']);

const DOM_CHECKS = `(() => {
  const problems = [];
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.1; };
  const where = (el) => { let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; else if (el.classList[0]) s += '.' + el.classList[0]; const t = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40); return t ? s + ' "' + t + '"' : s; };
  if (!document.documentElement.lang) problems.push('html has no lang');
  if (!document.title.trim()) problems.push('page has no title');
  const ids = {};
  document.querySelectorAll('[id]').forEach((el) => { ids[el.id] = (ids[el.id] || 0) + 1; });
  Object.keys(ids).filter((k) => ids[k] > 1).forEach((k) => problems.push('duplicate id "' + k + '"'));
  document.querySelectorAll('img').forEach((img) => { if (!img.hasAttribute('alt') && visible(img)) problems.push('image without alt: ' + (img.getAttribute('src') || '').slice(0, 60)); });

  // Contrast
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  function background(el) {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage && s.backgroundImage !== 'none') return null; // gradients / pictures: can't judge
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) bg = blend(layers[i], bg);
    return bg;
  }
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const t = walker.currentNode;
    if (!t.nodeValue.trim()) continue;
    const el = t.parentElement;
    if (!el || seen.has(el) || !visible(el)) continue;
    seen.add(el);
    if (el.closest('[aria-hidden="true"], svg, .leaflet-container, [disabled], .visually-hidden, .sr-only')) continue;
    const s = getComputedStyle(el);
    const fg = parse(s.color);
    const bg = background(el);
    if (!fg || !bg) continue;
    const color = fg.a < 1 ? blend(fg, bg) : fg;
    const l1 = lum(color), l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    if (ratio < need - 0.05) problems.push('contrast ' + ratio.toFixed(2) + ' < ' + need + ': ' + where(el) + ' (' + s.color + ' on rgb(' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + '))');
  }
  return problems;
})()`;

export async function audit(page) {
  await page.send('DOM.enable');
  await page.send('Accessibility.enable');
  const problems = await page.eval(DOM_CHECKS);
  const { nodes } = await page.send('Accessibility.getFullAXTree');
  for (const n of nodes) {
    if (n.ignored) continue;
    const role = n.role && n.role.value;
    if (!NAMED_ROLES.has(role)) continue;
    const name = n.name && String(n.name.value || '').trim();
    if (name) continue;
    let desc = role;
    if (n.backendDOMNodeId) {
      try {
        const { node } = await page.send('DOM.describeNode', { backendNodeId: n.backendDOMNodeId });
        const attrs = node.attributes || [];
        const get = (k) => { const i = attrs.indexOf(k); return i >= 0 ? attrs[i + 1] : ''; };
        desc += ` <${node.localName}${get('id') ? '#' + get('id') : ''}${get('class') ? '.' + get('class').split(' ')[0] : ''}>`;
      } catch { /* node gone */ }
    }
    problems.push('no accessible name: ' + desc);
  }
  return [...new Set(problems)];
}
