/* Menus that stayed open over the grid.
 *
 * Every dropdown on the toolbar closes when something else is clicked -
 * something else meaning anywhere in the dashboard's own page. But that page
 * is a frame inside another one, which has a bar of its own above it and
 * space beside it. A click there never reaches the frame, so the menu sat
 * open over the record until something inside was clicked.
 *
 * Two ways in: the frame losing focus, which is what a click outside looks
 * like from in there, and the page around it saying so, for the case where
 * the frame never had the focus to lose.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const REPO = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(REPO, 'src', 'attendance.html'), 'utf8');
const SHELL = fs.readFileSync(path.join(REPO, 'src', 'shell.template.html'), 'utf8');
const flat = APP.replace(/\r/g, ''), shell = SHELL.replace(/\r/g, '');

const results = [];
const check = (name, ok, got) => {
  results.push(ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(got)));
};
function grab(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('not found: ' + name);
  let k = src.indexOf('{', i), depth = 0;
  for (; k < src.length; k++) {
    const c = src[k];
    if (c === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
    if (c === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') { const q = c; k++; while (src[k] !== q) { if (src[k] === '\\') k++; k++; } continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(i, k + 1);
}

/* ---- what closing means ---- */
{
  const open = [];
  const made = n => ({ classList: { remove(c) { open.push('closed:' + n); } } });
  let selxClosed = false;
  const ctx = {
    console, Array,
    document: { querySelectorAll: s => (/month-dropdown\.open/.test(s) ? [made('menu1'), made('menu2')] : []) },
    window: { __selxClose: () => { selxClosed = true; } }
  };
  ctx.window.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(grab(APP, 'closeFloatingMenus'), ctx);
  ctx.closeFloatingMenus();
  check('every menu left open is closed', open.length === 2, open);
  /* The list a custom select opens is torn down by its own closer, so its
     listeners go with it rather than being left behind on the document. */
  check('and the list a select opened is closed by its own closer',
    selxClosed === true, null);
  check('which that enhancer now hands out',
    /window\.__selxClose = closePop;/.test(flat), null);
}

/* ---- the two ways a click outside gets in ---- */
check('the frame closes its menus when it loses the focus',
  /window\.addEventListener\('blur', closeFloatingMenus\);/.test(flat), null);
check('and when the page around it says somebody clicked out there',
  /e\.data\.type === 'hw-outside-click'\) closeFloatingMenus\(\);/.test(flat), null);
check('which that page says on any click of its own',
  /document\.addEventListener\('click', function\(\)\{[\s\S]{0,320}type:'hw-outside-click'/.test(shell), null);
/* Captured, so it is heard even where something inside the bar stops the
   click getting any further. */
check('heard on the way down, so nothing can swallow it first',
  /postMessage\(\{ type:'hw-outside-click' \}, '\*'\);[\s\S]{0,120}\}, true\);/.test(shell), null);
check('and said to every frame, not only the one in front',
  /var frames = document\.querySelectorAll\('#frames iframe'\);/.test(shell), null);

/* ---- and what it must not do ---- */
const fn = grab(APP, 'closeFloatingMenus');
/* A form somebody is halfway through typing into is not a thing to shut
   because they reached for the window behind it. */
check('a form in the middle of being filled in is left alone',
  !/modal/.test(fn), fn.slice(0, 120));
check('nor is anything removed from the page by hand',
  !/\.remove\(\)/.test(fn), null);

/* ---- and a menu that is open takes its own room ---- */

/* A panel used to lie over the sheet: Order and the people filter covered the
   Date column, the running TOTAL and the first week of the month. The Legend
   never did, because #legendRow expands in the flow. These checks are that
   every other panel now does the same. */
check('the toolbar keeps room for whatever is open',
  /function dropdownRoom\(\)/.test(APP)
  && /bar\.style\.marginBottom = room;/.test(APP), null);

/* The room has to come back, or the gap outlives the menu. A panel is closed
   from six places, so this is driven off the class and not off a button. */
check('and gives it back when nothing is open',
  (() => {
    const m = /function dropdownRoom\(\)\{[\s\S]*?\n  \}/.exec(APP);
    if (!m) return false;
    const fn = m[0];
    return /var room = '';/.test(fn)
      && /querySelector\('\.month-dropdown\.open'\)/.test(fn);
  })(), null);

/* Watched on the class, because the six closers have nothing else in common. */
check('and it is watched on the class, not on each button',
  /new MutationObserver\(dropdownRoom\)/.test(APP)
  && /attributeFilter:\s*\['class'\]/.test(APP), null);

/* The grid is sized from its own top, so it has to be told. */
check('and the grid is measured again after the room changes',
  /bar\.style\.marginBottom = room;\s*\r?\n\s*sizeGridToViewport\(\);/.test(APP), null);

/* A ceiling, or a long list pushes the sheet off the bottom of the window -
   a worse way of hiding it than lying over it was. The Share menu is 937px
   tall and left the grid on its 240px floor before this. Held in place(),
   inline: a stylesheet rule loses to the height place() writes. */
check('a panel leaves the grid a band of its own',
  /var keep = Math\.min\(300, Math\.round\(window\.innerHeight \* 0\.3\)\);/.test(APP)
  && /var room = Math\.max\(120, window\.innerHeight - b\.bottom - 18 - keep\);/.test(APP), null);
/* And the ceiling is not also claimed in CSS, where it would not win. */
check('and the ceiling is not claimed twice',
  !/\.month-dropdown\{[^}]*max-height/.test(APP), null);

/* The still picture is taken from inside the Share menu, so the toolbar always
   has the gap set at that moment. */
check('the screenshot does not inherit the gap',
  /toolbarClone\.style\.marginBottom = '';/.test(APP), null);

console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nSOME FAILED');
process.exitCode = results.every(Boolean) ? 0 : 1;
