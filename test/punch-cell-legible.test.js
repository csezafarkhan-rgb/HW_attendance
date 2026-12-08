/* A time on the record is a time you can read.
 *
 * A day with no out punch is marked: white letters on the alert red. The rule
 * was written as that pair and declared halfway up the sheet, above four tints
 * that come later and set a background of their own - a hand-entered day, a
 * late one, an excused one. Every one of them replaced the ground and left the
 * white text standing on it, so Shyam Lal's 9:57 and Munish's 9:54 were drawn
 * white on #E6ECF7 and could not be seen at all. The times were on the record
 * the whole time; the cell was empty to look at.
 *
 * A colour and the ground it was written for are one thing. This holds them
 * together: it resolves what a cell actually ends up with, the way a browser
 * does, and asks whether the result can be read.
 */
'use strict';
const fs = require('fs'), path = require('path');
const APP = fs.readFileSync(path.join(__dirname, '..', 'src', 'attendance.html'), 'utf8');

const results = [];
const check = (name, ok, got) => {
  results.push(ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(got)));
};

/* ---- the sheet, as rules ---- */
function styleText(src) {
  let out = '', i = 0;
  for (;;) {
    const a = src.indexOf('<style', i);
    if (a < 0) break;
    const open = src.indexOf('>', a), b = src.indexOf('</style>', open);
    if (open < 0 || b < 0) break;
    out += src.slice(open + 1, b) + '\n';
    i = b + 8;
  }
  return out;
}
function rulesOf(css) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const flat = [];
  let i = 0;
  while (i < css.length) {
    const brace = css.indexOf('{', i);
    if (brace < 0) break;
    const head = css.slice(i, brace).trim();
    let depth = 1, k = brace + 1;
    while (k < css.length && depth > 0) {
      if (css[k] === '{') depth++;
      else if (css[k] === '}') depth--;
      k++;
    }
    const body = css.slice(brace + 1, k - 1);
    if (head.charAt(0) === '@') {
      if (/^@media/.test(head)) rulesOf(body).forEach(r => flat.push(r));
    } else if (head) {
      head.split(',').forEach(sel => flat.push({ sel: sel.trim(), body }));
    }
    i = k;
  }
  return flat;
}
const SIMPLE = /^[a-zA-Z]*(?:[.#][A-Za-z0-9_-]+)*$/;
const parse = c => ({
  tag: (/^[a-zA-Z]+/.exec(c) || [''])[0],
  classes: (c.match(/\.[A-Za-z0-9_-]+/g) || []).map(x => x.slice(1)),
  ids: (c.match(/#[A-Za-z0-9_-]+/g) || []).map(x => x.slice(1))
});
const hits = (c, el) => (!c.tag || c.tag.toLowerCase() === el.tag)
  && !c.ids.length && c.classes.every(x => el.classes.indexOf(x) > -1);
function matches(sel, el) {
  if (/[>+~:[]/.test(sel)) return null;
  const parts = sel.split(/\s+/).filter(Boolean);
  if (!parts.every(p => SIMPLE.test(p))) return null;
  if (parts.length > 1) return false;          // the cells here carry no ancestor selector
  return hits(parse(parts[0]), el);
}
const spec = sel => (sel.match(/#[A-Za-z0-9_-]+/g) || []).length * 10000
  + (sel.match(/\.[A-Za-z0-9_-]+/g) || []).length * 100
  + (sel.replace(/[.#][A-Za-z0-9_-]+/g, '').match(/[a-zA-Z]+/g) || []).length;
function declared(body, prop) {
  const re = new RegExp('(?:^|;)\\s*' + prop + '\\s*:([^;]+)', 'g');
  let m, last = null;
  while ((m = re.exec(body))) last = m[1].trim();
  return last;
}
const RULES = rulesOf(styleText(APP));
function resolve(el, prop) {
  let best = null;
  RULES.forEach((r, order) => {
    if (matches(r.sel, el) !== true) return;
    const v = declared(r.body, prop);
    if (v === null) return;
    const bang = /!important/.test(v);
    const rank = [bang ? 1 : 0, spec(r.sel), order];
    if (!best || rank[0] > best.rank[0]
        || (rank[0] === best.rank[0] && rank[1] > best.rank[1])
        || (rank[0] === best.rank[0] && rank[1] === best.rank[1] && rank[2] > best.rank[2])) {
      best = { value: v.replace('!important', '').trim(), rank, sel: r.sel };
    }
  });
  return best;
}
/* The variables these rules point at. Both readings of each, because the
   theme further down the sheet gives some of them a second value. */
function varValues(name) {
  const re = new RegExp('--' + name + '\\s*:\\s*([^;!]+)', 'g');
  const out = [];
  let m;
  while ((m = re.exec(APP))) {
    const v = m[1].trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(v) && out.indexOf(v) < 0) out.push(v);
  }
  return out;
}
const colours = v => {
  if (!v) return [];
  const m = /var\(--([A-Za-z0-9-]+)\)/.exec(v);
  if (m) return varValues(m[1]);
  const hex = /#[0-9a-fA-F]{3,8}/.exec(v);
  return hex ? [hex[0]] : [];
};
const rgb = h => {
  let s = h.slice(1);
  if (s.length === 3) s = s.split('').map(c => c + c).join('');
  return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16));
};
const lum = h => {
  const c = rgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const cell = classes => ({ tag: 'td', classes: classes });
/* Every shape a punch cell is actually drawn in. The builder puts at most one
   of late / late-excused on a cell, and never both alert and mispunch. */
const SHAPES = [
  ['in-cell', 'alert'],
  ['in-cell', 'alert', 'manual-entry'],
  ['in-cell', 'late', 'alert'],
  ['in-cell', 'late', 'alert', 'manual-entry'],
  ['in-cell', 'late-excused', 'alert'],
  ['in-cell', 'late-excused', 'alert', 'manual-entry'],
  ['out-cell', 'alert'],
  ['out-cell', 'alert', 'manual-entry'],
  ['out-cell', 'early', 'alert', 'manual-entry'],
  ['out-cell', 'early-excused', 'alert', 'manual-entry'],
  ['in-cell', 'late'],
  ['in-cell', 'late', 'manual-entry'],
  ['in-cell', 'late-excused', 'manual-entry'],
  ['in-cell', 'manual-entry'],
  ['out-cell', 'early', 'manual-entry'],
  ['out-cell', 'manual-entry']
];

/* ---- every one of them can be read ---- */
{
  const bad = [];
  SHAPES.forEach(cls => {
    const el = cell(cls);
    const bgs = colours((resolve(el, 'background') || {}).value)
      .concat(colours((resolve(el, 'background-color') || {}).value));
    const fgRule = resolve(el, 'color');
    const fgs = fgRule ? colours(fgRule.value) : ['#1B2330'];   // the table's own ink
    if (!bgs.length || !fgs.length) return;                      // nothing claimed: the default pair
    bgs.forEach(bg => fgs.forEach(fg => {
      const ratio = contrast(bg, fg);
      if (ratio < 4.5) bad.push({ cls: cls.join('.'), bg, fg, ratio: Math.round(ratio * 100) / 100 });
    }));
  });
  check('every shape a punch cell is drawn in can be read',
    bad.length === 0, bad);
}

/* ---- and the pair that came apart stays together ---- */
{
  const el = cell(['in-cell', 'alert', 'manual-entry']);
  const bg = resolve(el, 'background');
  const fg = resolve(el, 'color');
  /* A red deep enough for white, which the shared --alert is not: white on it
     is 2.98 to 1, and 3.91 on the theme's reading. */
  check('a hand-entered day with no out punch is drawn on the alert red',
    bg && /#C0392B/i.test(bg.value), bg);
  check('and the white it was written for',
    fg && /#fff/i.test(fg.value), fg);
  check('the one rule settles both, so neither can be left behind',
    bg && fg && bg.sel === fg.sel, { bg: bg && bg.sel, fg: fg && fg.sel });
}
{
  /* An excused mark sets its ground with !important, so the alert has to
     carry the same weight to be seen through it. */
  const el = cell(['in-cell', 'late-excused', 'alert']);
  const bg = resolve(el, 'background');
  check('an excused late day with no out punch still shows the alert',
    bg && /#C0392B/i.test(bg.value), bg);
}
{
  /* Where there is no alert, the tints are left exactly as they were. */
  const el = cell(['in-cell', 'late', 'manual-entry']);
  const bg = resolve(el, 'background');
  check('a hand-entered late day is still drawn late',
    bg && /var\(--late\)/.test(bg.value), bg);
  const plain = resolve(cell(['in-cell', 'manual-entry']), 'background');
  check('and a plain hand-entered day keeps its own tint',
    plain && /#E6ECF7/i.test(plain.value), plain);
}
check('a hand-entered day is still named by its italics, whatever its ground',
  /td\.in-cell\.manual-entry, td\.out-cell\.manual-entry\{background:#E6ECF7;font-style:italic;\}/.test(APP),
  null);
check('and the alert is written last, after everything that sets a ground',
  APP.indexOf('td.out-cell.manual-entry.early-excused')
    < APP.indexOf('td.in-cell.alert, td.out-cell.alert{ background:#C0392B !important;'), null);

console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nSOME FAILED');
process.exitCode = results.every(Boolean) ? 0 : 1;
