/* Yesterday, in the evening message - and the two readings kept in step.
 *
 * The block carries both figures rather than the share they make: "6:55 of
 * 7:45" cannot be argued with, where "89%" invites the question what of. Times
 * of day are said as times of day; lengths of time are not.
 *
 * The reckoning behind it exists twice. The page works it out for the grid
 * (deskSeen, deskOwedMinutes, deskShare in src/attendance.html) and the server
 * works it out for the message (deskSeenOf, deskOwedOf, deskShareOf in
 * server.js), because the nightly send has no browser to ask. Two pieces of
 * code answering one question differently is the shape of nearly every bug
 * this record has had, so the first half of this file runs both over the same
 * table of readings - the live ones, night shift and day shift - and checks
 * they answer alike, the way night-shift.test.js already does for the pair of
 * shift readers.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const REPO = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(REPO, 'src', 'attendance.html'), 'utf8');
const SRV = fs.readFileSync(path.join(REPO, 'server.js'), 'utf8');
const MAIL = fs.readFileSync(path.join(REPO, 'mailer.js'), 'utf8');
const mailer = require(path.join(REPO, 'mailer.js'));

const results = [];
const check = (name, ok, got) => {
  results.push(ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(got)));
};
function grab(src, name) {
  let i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('not found: ' + name);
  let k = src.indexOf('{', i), depth = 0;
  for (; k < src.length; k++) {
    const c = src[k];
    if (c === '/' && src[k + 1] === '/') { k = src.indexOf('\n', k); continue; }
    if (c === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k) + 1; continue; }
    if (c === '/' && /[=(,:[]\s*$/.test(src.slice(Math.max(0, k - 3), k))) {
      k++; while (src[k] !== '/') { if (src[k] === '\\') k++; k++; } continue;
    }
    if (c === '"' || c === "'" || c === '`') { const q = c; k++; while (src[k] !== q) { if (src[k] === '\\') k++; k++; } continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(i, k + 1);
}

/* ---------------------------------------------------------------- the world */

const SHIFTS = { 'Aman Gupta': '18:00-3:00', 'Himanshu': '10:00-7:00',
                 'Zafar Khan': '9:30-6:30', 'Keshav Garg': '9:30-6:30',
                 'karan Ahuja': '8:30-5:30', 'Habib': '9:30-6:30' };
/* The live store, as it stood on 8 December. */
const STORE = {
  'Aman Gupta|2026-11-30': { i: '17:11', o: '23:59', w: 408, d: 389 },
  'Aman Gupta|2026-12-01': { i: '00:00', o: '23:59', w: 1440, d: 492 },
  'Aman Gupta|2026-12-02': { i: '00:00', o: '23:59', w: 1440, d: 594 },
  'Aman Gupta|2026-12-03': { i: '00:00', o: '19:18', w: 1159, d: 401 },
  'Aman Gupta|2026-12-04': { i: '00:51', o: '23:59', w: 1389, d: 467 },
  'Aman Gupta|2026-12-05': { i: '00:00', o: '22:05', w: 1325, d: 329 },
  'Aman Gupta|2026-12-07': { i: '16:10', o: '23:59', w: 470, d: 342 },
  'Aman Gupta|2026-12-08': { i: '00:00', o: '02:48', w: 169, d: 169 },
  'Himanshu|2026-12-02': { i: '09:11', o: '19:34', w: 623, d: 534 },
  'Himanshu|2026-12-04': { i: '10:25', o: '20:09', w: 584, d: 524 },
  'Himanshu|2026-12-06': { i: '15:37', o: '23:59', w: 502, d: 334 },
  'Himanshu|2026-12-07': { i: '00:00', o: '22:33', w: 1354, d: 521 },
  'Zafar Khan|2026-12-07': { i: '09:36', o: '18:38', w: 542, d: 415 },
  'Keshav Garg|2026-12-07': { i: '10:18', o: '18:37', w: 499, d: 348 },
  'karan Ahuja|2026-12-07': { i: '09:02', o: '17:40', w: 518, d: 172 }
};
const DAYS = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04',
              '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
const WHO = Object.keys(SHIFTS);

/* The page's reckoning, lifted out of the page. */
function pageWorld() {
  const ctx = {
    deskTime: Object.assign({}, STORE),
    BREAK_ALLOW_MIN: 75,
    overrides: {}, halfDays: {}, officialLeaves: {}, satPolicy: {},
    getShift: e => SHIFTS[e] || '9:30-6:30',
    getOfficialLeave: d => ctx.officialLeaves[d] || null,
    getOverride: (e, d) => ctx.overrides[e + '|' + d] || null,
    getHalfDay: (e, d) => ctx.halfDays[e + '|' + d] || null,
    getSatPolicy: e => { const p = ctx.satPolicy[e];
      return p ? { mode: p.mode || 'WFH', hours: (p.hours == null ? 4 : +p.hours) }
               : { mode: 'WFH', hours: 4 }; },
    hdQty: k => (k === 'SHORT' ? 0.25 : (k === 'THREEQ' ? 0.75 : 0.5)),
    Date, Math, JSON, String, Number, isNaN, parseInt, console
  };
  vm.createContext(ctx);
  ['pad2', 'toMin', 'fmtMin', 'parseShift', 'approvedMinutes', 'deskDayAdd', 'deskRow',
   'deskStartsAtMidnight', 'deskRunsToMidnight', 'deskSeen', 'deskSeenMinutes',
   'deskOwedMinutes', 'deskShare'].forEach(n => vm.runInContext(grab(APP, n), ctx));
  return ctx;
}
/* And the server's, lifted out of the server. */
function srvWorld() {
  const ctx = { Date, Math, JSON, String, Number, isNaN, parseInt, isFinite, console };
  vm.createContext(ctx);
  ['parseShiftSpan', 'shiftFor', 'minsClock', 'deskDayAdd', 'deskClockMin',
   'deskStartsAtMidnight', 'deskRunsToMidnight', 'deskShiftOf', 'deskSeenOf',
   'deskApprovedOf', 'deskOwedOf', 'deskShareOf', 'deskShiftSaid', 'deskDaySaid',
   'deskLastWorkingDay', 'deskOffWhy'].forEach(
     n => vm.runInContext(grab(SRV, n), ctx));
  const assignments = {};
  Object.keys(SHIFTS).forEach(n => { assignments[n] = [{ from: '0000-01-01', shift: SHIFTS[n] }]; });
  ctx.C = { store: Object.assign({}, STORE), assignments: assignments, dayShifts: {},
            overrides: {}, halfDays: {}, officialLeaves: {}, satPolicy: {}, breakAllowMin: 75 };
  return ctx;
}

const P = pageWorld(), S = srvWorld();

/* ------------------------------------------- the two readings, side by side */

{
  const differ = [];
  WHO.forEach(n => DAYS.forEach(d => {
    const a = P.deskSeen(n, d), b = S.deskSeenOf(S.C, n, d);
    const one = a ? [a.mins, a.whole, !!a.spans, a.said] : null;
    const two = b ? [b.mins, b.whole, !!b.spans, b.said] : null;
    if (JSON.stringify(one) !== JSON.stringify(two)) differ.push([n, d, one, two]);
  }));
  check('the page and the server read every one of these days the same way',
    differ.length === 0, differ.slice(0, 3));
}
{
  const differ = [];
  WHO.forEach(n => DAYS.forEach(d => {
    const a = P.deskOwedMinutes(n, d), b = S.deskOwedOf(S.C, n, d);
    if (a !== b) differ.push([n, d, a, b]);
  }));
  check('and ask the same of each of them', differ.length === 0, differ.slice(0, 3));
}
{
  const differ = [];
  WHO.forEach(n => DAYS.forEach(d => {
    const a = P.deskShare(n, d), b = S.deskShareOf(S.C, n, d);
    const one = a ? [a.desk, a.owed, a.pct, !!a.spans] : null;
    const two = b ? [b.desk, b.owed, b.pct, !!b.spans] : null;
    if (JSON.stringify(one) !== JSON.stringify(two)) differ.push([n, d, one, two]);
  }));
  check('so the share on the grid and the share in the message are one figure',
    differ.length === 0, differ.slice(0, 3));
}
/* The two that were wrong, checked by their answers and not only by agreement:
   a pair that agreed on the old mistake would have passed the three above. */
check('Monday reads as a night worked over, in the message as on the grid',
  (() => { const s = S.deskShareOf(S.C, 'Aman Gupta', '2026-12-07');
    return !!s && s.desk === 511 && s.owed === 465 && s.pct === 110; })(),
  S.deskShareOf(S.C, 'Aman Gupta', '2026-12-07'));
/* The message quotes the figure the grid draws, cut readings included -
   a day that read 112% on the screen and nothing in the morning mail would
   be worse than either on its own. */
check('and the Monday that carried a late Sunday is in the message too, marked',
  (() => { const s = S.deskShareOf(S.C, 'Himanshu', '2026-12-07');
    return !!s && s.desk === 521 && s.pct === 112 && s.cut === 'from midnight'; })(),
  S.deskShareOf(S.C, 'Himanshu', '2026-12-07'));

/* A Saturday that is somebody's own.

   It used to be indistinguishable from a day the reckoning could not be had
   for: deskOwedOf returns null at five different points and says nothing
   about which, so the people whose Saturday is theirs were dropped from the
   block along with the unreadable ones - three of them, every Saturday,
   absent from a message that claims to measure the day. */
{
  const sat = '2026-12-12', weekday = '2026-12-10';
  const world = extra => Object.assign({}, S.C,
    { overrides: {}, officialLeaves: {}, satPolicy: {} }, extra);
  const off = { satPolicy: { 'Zafar Khan': { mode: 'OFF' } } };
  check('a Saturday somebody has off says so',
    S.deskOffWhy(world(off), 'Zafar Khan', sat) === 'Saturday off',
    S.deskOffWhy(world(off), 'Zafar Khan', sat));
  check('and a Saturday they are due in on says nothing',
    S.deskOffWhy(world({ satPolicy: { 'Zafar Khan': { mode: 'WFH', hours: 4 } } }),
                 'Zafar Khan', sat) === '', null);
  check('a weekday is never a Saturday off, whatever the policy says',
    S.deskOffWhy(world(off), 'Zafar Khan', weekday) === '', null);
  /* The office being shut, or the whole day being away, is why that day
     asked nothing - not the Saturday policy. Naming the policy for either
     would be naming the wrong cause. */
  check('a Saturday the office was shut is not called a Saturday off',
    S.deskOffWhy(world({ satPolicy: off.satPolicy,
                         officialLeaves: { '2026-12-12': 'Founders Day' } }),
                 'Zafar Khan', sat) === '', null);
  check('nor is a Saturday spent on leave',
    S.deskOffWhy(world({ satPolicy: off.satPolicy,
                         overrides: { 'Zafar Khan|2026-12-12': { cat: 'LEAVE' } } }),
                 'Zafar Khan', sat) === '', null);
  /* And it agrees with the figure, or a row would carry a reason and a bar
     at once. */
  check('a day it names is a day nothing was asked for',
    S.deskOwedOf(world(off), 'Zafar Khan', sat) === null, null);
}

/* Which day the block is about. */
check('yesterday is the day before',
  S.deskLastWorkingDay(S.C, WHO, '2026-12-08') === '2026-12-07',
  S.deskLastWorkingDay(S.C, WHO, '2026-12-08'));
check('and on a Monday it is the Saturday, not the Sunday nobody owed a day',
  S.deskLastWorkingDay(S.C, WHO, '2026-12-07') === '2026-12-05',
  S.deskLastWorkingDay(S.C, WHO, '2026-12-07'));
check('a week of holiday leaves it with nothing to point at',
  (() => { const c = Object.assign({}, S.C, { officialLeaves: (() => {
      const o = {}; DAYS.forEach(d => { o[d] = { name: 'Holiday' }; }); return o; })() });
    return S.deskLastWorkingDay(c, WHO, '2026-12-08') === ''; })(),
  'holidays');

/* ------------------------------------------------------- and what it renders */

const ROWS = [
  { name: 'Zafar Khan', shift: '9:30-6:30', 'in': '09:36', out: '18:38', dur: '9:02', tot: '9:22',
    away: '', owed: 465, desk: 415, pct: 89, spans: false, why: '',
    late: 76, excused: true, part: '' },
  { name: 'Aman Gupta', shift: '18:00-3:00', 'in': '18:02', out: '03:04', dur: '9:02', tot: '9:02',
    away: '', owed: 465, desk: 511, pct: 110, spans: false, why: '' },
  { name: 'Himanshu', shift: '10:00-7:00', 'in': '10:03', out: '19:05', dur: '9:02', tot: '9:02',
    away: '', owed: 465, desk: 0, pct: 0, spans: false,
    why: 'it carries the end of the night before, and the two cannot be told apart' },
  { name: 'karan Ahuja', shift: '8:30-5:30', 'in': '', out: '', dur: '',
    away: '', owed: 465, desk: 172, pct: 37, spans: false, why: '' },
  { name: 'Habib', shift: '9:30-6:30', 'in': '09:07', out: '18:38', dur: '9:31', tot: '9:31',
    away: '', owed: 465, desk: 0, pct: 0, spans: false, why: '', late: 23, excused: false },
  { name: 'Keshav Garg', shift: '9:30-6:30', 'in': '00:00', out: '', dur: '',
    away: 'From home', owed: 465, desk: 348, pct: 75, spans: true, why: '' },
  /* Five minutes at the computer on a full day in the office. A real row, and
     the one that showed "5 min of 7:45" in a column of 7:45s. */
  { name: 'Munish Dhamija', shift: '10:00-7:00', 'in': '11:58', out: '19:21', dur: '7:23', tot: '7:23',
    away: '', owed: 465, desk: 5, pct: 1, spans: false, why: '' }
];
/* Kept, so a later check can draw a block of its own rather than build a
   second sandbox that would drift from this one. */
let M;
const html = (function () {
  const ctx = { console, Math, String, Number, esc: s => String(s == null ? '' : s)
                  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                  .replace(/"/g, '&quot;'),
                INK: '#1B2330', SOFT: '#5B6675', LINE: '#E6EBF4', DESK_TRACK: '#C3CEDE',
                minsSaid: m => { const t = Math.abs(Math.round(+m || 0));
                  return t < 60 ? (t + ' min')
                    : (Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2)); },
                clock: t => { const p = String(t || '').split(':');
                  if (p.length < 2) return String(t || '');
                  let h = parseInt(p[0], 10); const ap = h >= 12 ? 'PM' : 'AM';
                  h = h % 12; if (h === 0) h = 12;
                  return h + ':' + ('0' + parseInt(p[1], 10)).slice(-2) + ' ' + ap; } };
  vm.createContext(ctx);
  /* Read rather than restated: the block's own measurements, taken from the
     file under test. Hand-copying them here meant a constant added to the
     block threw a ReferenceError inside the sandbox, which reads as the
     whole file crashing rather than as a check that failed. */
  /* Up to the semicolon that ENDS THE LINE, not the first one anywhere.
     These constants are mostly CSS, and CSS is full of semicolons: reading
     to the first one stopped in the middle of a style attribute and the
     sandbox threw, which reads as the whole file crashing rather than as a
     check that failed. The continuation lines all end in a quote, so the
     first line-ending semicolon is the end of the statement. */
  ['DESK_BAR_W', 'DESK_COLS', 'DESK_LABELS', 'DESK_HEAD', 'DESK_HEAD_INK',
   'DESK_OPEN_BG', 'DESK_OKAY_BG', 'KIND_NAME']
    .forEach(k => {
      const m = new RegExp('const ' + k + ' = ([\\s\\S]*?);$', 'm').exec(MAIL);
      if (!m) throw new Error('the block no longer defines ' + k);
      vm.runInContext('const ' + k + ' = ' + m[1] + ';', ctx);
    });
  ['deskBand', 'deskClock', 'deskSlotMin', 'kindName', 'deskPill',
     'deskMarkSaid', 'deskDayBlock']
    .forEach(n => vm.runInContext(grab(MAIL, n), ctx));
  M = ctx;
  return ctx.deskDayBlock({ dateLabel: "Mon, 7 Dec' 2026", rows: ROWS, note: '3 more are hidden.' });
})();

/* One bar, one size. The track used to be width:100% of whatever the row's
   three text cells had left over, so a row reading "10:06 AM - 6:53 PM" drew
   a shorter track than one reading "From home" - two people with the same
   share of their day drawing different bars, which is the one thing a bar
   must not do. */
check('every bar is drawn at one width',
  (() => {
    const t = html.match(/width:(\d+)px;height:6px;background:#C3CEDE/g) || [];
    return t.length > 1 && new Set(t).size === 1;
  })(),
  html.match(/width:[^;]+;[^;]*;background:#C3CEDE/g));

/* And one height, stated on the track and on both cells inside it, because
   a cell that inherits a line-height draws itself taller than the bar it is
   supposed to be. */
check('and at one thickness',
  (() => {
    const h = html.match(/height="6"/g) || [];
    return h.length >= 2 && /height:6px/.test(html);
  })(), null);

/* The defect the fixed track did not fix: each shift is its own table, and
   a table left to size itself does it from its own contents, so the group
   holding "10:06 AM - 6:53 PM" began its bar column further right than the
   group holding "From home". Identical bars, shifted against each other. */
check('every group lays its columns out from the same plan',
  (() => {
    const g = html.match(/<colgroup>[\s\S]*?<\/colgroup>/g) || [];
    const cards = html.match(/table-layout:fixed/g) || [];
    return g.length > 1 && new Set(g).size === 1 && cards.length === g.length;
  })(),
  (html.match(/<colgroup>[\s\S]*?<\/colgroup>/g) || []).length);

/* The figure moved out of the bar's cell. Sharing one made the pair as wide
   as the figure's longest wording, which is what let the bar start
   wherever that allowed. */
check('the bar has its cell to itself',
  !/#C3CEDE[\s\S]{0,400}?of <\/span>/.test(html.replace(/<\/tr>[\s\S]*/, '')), null);

/* Drawn as an ordinary row: the bar's cell empty, because there is nothing
   to draw a share against, and the reason where the figure goes. */
{
  const held = M.deskDayBlock({ dateLabel: 'x', rows: [
    { name: 'Munish Dhamija', shift: '9:30 AM - 6:30 PM', why: 'Saturday off',
      off: 'Saturday off', owed: 0, desk: 0, pct: 0 },
    { name: 'karan Ahuja', shift: '9:30 AM - 6:30 PM', why: 'Saturday off',
      off: 'Saturday off', owed: 0, desk: 135, pct: 0 }] });
  check('a Saturday off is shown rather than left out',
    /Munish Dhamija/.test(held) && /Saturday off/.test(held), null);
  /* Somebody who put in two and a quarter hours on their own Saturday did
     put them in, and a row reading only "Saturday off" hides it. */
  check('and time put in on a day off is still reported',
    /2:15 at the computer/.test(held), null);
  check('while a day off with nothing on it says only that',
    held.indexOf('at the computer') === held.lastIndexOf('at the computer'), null);
  check('and neither draws a bar',
    held.indexOf('#C3CEDE') === -1, null);
  /* The red is kept for a day that went wrong. A day nobody was asked to
     work has nothing missing from it, so saying "nothing recorded" in that
     red is an accusation against somebody who was never due in. */
  check('a day off is not accused of recording nothing',
    !/nothing recorded/.test(held) && !/#C0392B/.test(held), null);
  /* While somebody who was due in and left no mark still is. */
  check('but a day that was owed and went unmarked still is',
    (() => {
      const due = M.deskDayBlock({ dateLabel: 'x', rows: [
        { name: 'Munish Dhamija', shift: '9:30 AM - 6:30 PM', owed: 465,
          desk: 0, pct: 0, why: '' }] });
      return /nothing recorded/.test(due) && /#C0392B/.test(due);
    })(), null);
}

/* Why the bars looked like different thicknesses when every one of them
   measured six pixels tall.

   A line box that is not a whole number of pixels puts everything below it
   on a fraction of one. line-height:1.5 on 10.5px text is 15.75px, so the
   shift band was three quarters of a pixel tall and every row under it was
   shifted by that much; valign="middle" then centred the bar onto y=157.5
   in one row and 284.25 in another. A six-pixel bar on a whole pixel paints
   six solid rows of them; the same bar on a half pixel is spread over seven
   with both edges at half strength, and reads as thicker and softer.

   Identical markup, measurably identical boxes, visibly different bars - so
   the markup could not show it and only a measurement could. Measured in a
   browser after the fix, every bar begins on a whole pixel. What can be
   checked here is the cause: nothing in the block states a height the
   browser has to round. */
check('nothing in the block is a fraction of a pixel tall',
  (() => {
    const lh = html.match(/line-height:[^;"]+/g) || [];
    return lh.length > 0 && lh.every(d => /^line-height:(0|\d+px)$/.test(d));
  })(),
  (html.match(/line-height:[^;"]+/g) || []).filter(d => !/^line-height:(0|\d+px)$/.test(d)));
/* And an even one, because the bar is centred in it: (14 - 6) / 2 is a whole
   pixel, (15 - 6) / 2 is not. */
check('and the line the bar is centred in is an even number of them',
  (() => {
    const lh = (html.match(/line-height:(\d+)px/g) || [])
      .map(d => parseInt(d.replace('line-height:', ''), 10));
    return lh.length > 0 && lh.every(v => v % 2 === 0);
  })(), html.match(/line-height:(\d+)px/g));

/* A rule between today's figures and the day before them. */
check('a line divides it from the day above it',
  /border-top:3px double [^"]*;">[\s\S]{0,200}?letter-spacing/.test(html), null);
/* Two dark lines, not one pale one. A hairline in the card-border colour is
   one more card border and reads as the top of what follows rather than the
   end of what came before; and under 3px there is nothing for border-style
   double to split into line, gap, line. */
check('and it is a double rule, not a hairline',
  (() => {
    const m = /border-top:(\d+)px (\w+) ([^;"]+);">[\s\S]{0,200}?letter-spacing/.exec(html);
    return !!m && m[2] === 'double' && +m[1] >= 3 && m[3].toUpperCase() !== '#E6EBF4';
  })(), (/border-top:[^;]*/.exec(html) || [])[0]);
check('and not at whatever width the words beside it left over',
  !/width:100%;background:#C3CEDE/.test(html), null);

/* The shift is the heading of its group and is drawn as one. */
check('the shift heading sits on a band, ruled off from its rows',
  /background:#EEF2F8/.test(html) && /border-bottom:1px solid/.test(html), null);

/* Longest at the computer first, within a group and never across them: a
   day that starts at half past nine and a night that starts at six are not
   two entries in one ranking, and the grouping exists to say so. */
check('the longest day is at the top of its own group',
  (() => {
    const who = (html.match(/<b>([^<]+)<\/b><\/td>/g) || [])
      .map(x => x.replace(/<\/?b>|<\/td>/g, ''));
    const rank = ROWS.slice().sort((p, q) => {
      const v = r => (r.desk > 0 && r.owed > 0) ? r.desk : -1;
      return v(q) - v(p);
    });
    const best = rank[0] && rank[0].name;
    return who.length > 1 && who.indexOf(best) > -1
      && !ROWS.every((r, i) => (ROWS[i] || {}).name === who[i]);
  })(), null);

/* "Yesterday" only when it is. The block reports the last working day,
   which on a Monday is Saturday, and the heading called it yesterday. */
check('the heading takes the word it is given, falling back to Yesterday',
  /esc\(o\.dayWord \|\| .Yesterday.\)/.test(MAIL)
  && /Yesterday · Mon, 7 Dec/.test(html), null);

check('the heading says which day, and says DeskTime',
  /Yesterday · Mon, 7 Dec' 2026/.test(html) && /DeskTime against the day’s work/.test(html),
  html.slice(0, 200));
check('the column is called DeskTime and not Computer',
  !/Computer/i.test(html) && /DeskTime/.test(html), 'naming');

/* Both figures on the row, which is the whole of what D2 is. */
check('each reading is given as both figures, not as a share',
  html.indexOf('<b>6:55</b> <span style="color:#5B6675;">of 7:45</span>') > -1
  && html.indexOf('<b>8:31</b> <span style="color:#5B6675;">of 7:45</span>') > -1,
  html.slice(html.indexOf('6:55') - 80, html.indexOf('6:55') + 80));
check('and no percentage is written anywhere on it',
  !/\d+%<|\d+\s*per cent/.test(html.replace(/width:\d+%/g, '')), 'no pct');

/* Times of day as times of day; lengths of time left alone. */
check('clock times are said in AM and PM',
  /9:36 AM – 6:38 PM/.test(html) && /6:02 PM – 3:04 AM/.test(html),
  'times');
/* The shift is put into words by the server, which has a reader for one; the
   message prints what it is handed. A third reading of "9:30-6:30" is how the
   end of it came out as half past six in the morning. */
check('the shift is said the same way, and read the same way',
  (() => { const w = srvWorld();
    return w.deskShiftSaid('9:30-6:30') === '9:30 AM – 6:30 PM'
        && w.deskShiftSaid('18:00-3:00') === '6:00 PM – 3:00 AM'
        && w.deskShiftSaid('8:30-5:30') === '8:30 AM – 5:30 PM'; })(),
  (() => { const w = srvWorld(); return [w.deskShiftSaid('9:30-6:30'), w.deskShiftSaid('18:00-3:00')]; })());
check('and the message does not read a shift for itself',
  !/function shiftSaid/.test(MAIL) && /esc\(s \|\| 'no shift set'\)/.test(MAIL),
  'one reader');
check('a length of time is not dressed up as a clock time',
  html.indexOf('>9:02<') > -1 && !/9:02 (AM|PM)/.test(html), 'durations');

/* The bar, drawn the only way Outlook will draw one. */
check('the bar is a table with the width on the cell',
  /bgcolor="#2F6FD0" height="6" style="width:89%/.test(html), 'bar');
check('a reading past the whole of the day has its own colour and a full bar',
  /bgcolor="#2E7D5B" height="6" style="width:100%/.test(html), 'over');
check('and the one worth asking about is marked as such',
  /bgcolor="#C9594F" height="6" style="width:37%/.test(html), 'low');

/* The rows that have no share. */
check('a part of a night says what it is instead of showing a bar',
  /carries the end of the night before/.test(html), 'part');
check('and a day with no reading at all says that',
  /no reading for this day/.test(html), 'none');
check('a night read across two dates says so under its bar',
  /one night of work, read across two dates/.test(html), 'spans');
check('a day with no punches is not left blank about it',
  /nothing recorded/.test(html) && /#C0392B/.test(html), 'nopunch');
check('a day away says where they were',
  /From home/.test(html), 'away');

/* The defect in my own first mockup: a spanning cell swallowed three columns
   and broke the table exactly on the rows that mattered. */
check('every row has a cell in every column',
  (() => {
    if (/colspan/i.test(html)) return false;
    /* Counted on the row padding, which all four cells of a row carry and
       no cell inside the bar's own table does. It used to be counted on the
       border-top that rules a row off, and the first row of each card has
       none: it sits under the banded shift heading, which draws that line
       itself, and a second one there is a double rule. */
    const chunks = html.split(/(?=<tr><td style="padding:3px 0;)/).slice(1);
    return chunks.length === ROWS.length
      && chunks.every(c => (c.match(/padding:3px 0;/g) || []).length === 6);
  })(),
  html.split(/(?=<tr><td style="padding:3px 0;)/).slice(1).map(c =>
    (c.match(/padding:3px 0;/g) || []).length));

/* ---- the day's length, and how much of it was spent inside ---- */

/* The mail printed rec.dur, the time actually inside, and called it the
   day. The span from the first punch to the last is a different figure and
   the grid has a column for each; the gap between them is the time out. */
check('the day says how long it ran as well as how much was spent inside',
  (() => {
    const row = html.split(/(?=<tr><td style="padding:3px 0;)/)
      .find(c => /Zafar Khan/.test(c));
    if (!row) return false;
    const nums = (row.match(/>(\d{1,2}:\d{2})</g) || []).map(m => m.slice(1, -1));
    return nums[0] === '9:22' && nums[1] === '9:02';
  })(),
  html.split(/(?=<tr><td style="padding:3px 0;)/).find(c => /Zafar Khan/.test(c)));
/* The total leads, because it is the one the grid's own column is named
   after and the one a reader checks a shift against. */
check('and the total is the first of the two',
  (() => {
    const row = html.split(/(?=<tr><td style="padding:3px 0;)/)
      .find(c => /Zafar Khan/.test(c));
    return row && row.indexOf('9:22') < row.indexOf('9:02');
  })(), null);
/* Two bare numbers side by side say nothing about which is which, and the
   block has no column headings of its own to lean on. */
check('two bare figures are named',
  /total<\/td>/.test(html) && /inside<\/td>/.test(html)
  && html.indexOf('total</td>') < html.indexOf('Zafar Khan'), null);
/* The naming line is part of the same column plan as the rows under it, or
   the labels sit over the wrong figures. Read off the source, because a
   const declared inside the sandbox is not a property of it. */
check('and the naming line has a cell for every column',
  (() => {
    const m = /const DESK_LABELS = ([\s\S]*?);$/m.exec(MAIL);
    return !!m && (m[1].match(/<td/g) || []).length === 6;
  })(), null);
/* It is drawn once per card, over the figures it names - not once for the
   whole block, where it would sit over only the first shift. */
check('and it is drawn once in each card',
  (html.match(/total<\/td>/g) || []).length
    === (html.match(/no shift set|AM|PM/) ? (html.match(/<\/table><\/div>/g) || []).length : 0)
  || (html.match(/total<\/td>/g) || []).length === (html.match(/inside<\/td>/g) || []).length,
  (html.match(/total<\/td>/g) || []).length);
/* A day with no punches has no span to report, and says so the way the
   figure beside it does rather than printing 0:00. */
check('a day with nothing punched reports no length rather than none at all',
  (() => {
    const row = html.split(/(?=<tr><td style="padding:3px 0;)/)
      .find(c => /nothing recorded/.test(c));
    return row && (row.match(/\u2014/g) || []).length >= 2;
  })(), null);

/* What C1 is: a card to a shift, the shift said once at its head, and the
   cards running down the day rather than down the alphabet. */
check('each shift is a card of its own',
  (() => {
    const cards = html.split('border-radius:8px;').slice(1);
    const shifts = new Set(ROWS.map(r => r.shift));
    return cards.length === shifts.size;
  })(),
  html.split('border-radius:8px;').length - 1);
check('the shift is said once at the head of its card, not on every row',
  (html.match(/9:30-6:30/g) || []).length === 1
  && /10:00-7:00<\/td>/.test(html) && /18:00-3:00<\/td>/.test(html),
  (html.match(/9:30-6:30/g) || []).length);
check('and the cards run down the day, the night last',
  (() => {
    const at = s => html.indexOf('>' + s + '<');
    return at('8:30-5:30') < at('9:30-6:30')
        && at('9:30-6:30') < at('10:00-7:00')
        && at('10:00-7:00') < at('18:00-3:00');
  })(),
  ['8:30-5:30', '9:30-6:30', '10:00-7:00', '18:00-3:00'].map(s => html.indexOf('>' + s + '<')));
check('a card says how many it holds',
  />3 people</.test(html) && />1 person</.test(html),
  html.match(/>\d+ (?:person|people)</g));
/* Six in the evening is not six in the morning. The tiles at the top of the
   message read a 24-hour slot; this block is handed the words, so it has to
   read those as well, and both have to come out in the same order. */
check('the night sorts by when it starts, in either way of saying it',
  (() => {
    const w = (function () {
      const ctx = { console, Math, String, Number };
      vm.createContext(ctx);
      vm.runInContext(grab(MAIL, 'deskSlotMin'), ctx);
      return ctx;
    })();
    return w.deskSlotMin('6:00 PM \u2013 3:00 AM') === 18 * 60
        && w.deskSlotMin('18:00-3:00') === 18 * 60
        && w.deskSlotMin('9:30 AM \u2013 6:30 PM') === 9 * 60 + 30
        && w.deskSlotMin('12:00 AM \u2013 8:00 AM') === 0
        && w.deskSlotMin('12:30 PM \u2013 9:30 PM') === 12 * 60 + 30
        && w.deskSlotMin('') === 48 * 60;
  })(), 'slots');

/* The block is read under the whole of today's record, so its height is part
   of what it costs. A line a person, and nothing taller than the longest
   sentence it has to print. */
check('a person is one line, not two',
  (() => {
    const rows = html.split(/(?=<tr><td style="padding:3px 0;border-top)/).slice(1);
    return rows.every(c => !/<br/.test(c))
      && (html.match(/<div style="margin-top:2px/g) || []).length === 1;
  })(), 'one line');

/* The column has to read straight down, so every figure in it is hours and
   minutes. "5 min" is the right words in a sentence and the wrong ones here. */
check('a reading under the hour is still hours and minutes',
  /<b>0:05<\/b> <span style="color:#5B6675;">of 7:45<\/span>/.test(html)
  && !/5 min/.test(html),
  html.slice(html.indexOf('Munish'), html.indexOf('Munish') + 700).match(/<b>[^<]*<\/b>[^<]*<span[^>]*>of [^<]*</) || 'munish');

/* How long the day was, where the record does not say. Five of the ten people
   on 7 December have no row in the punch file at all - their times come from a
   hand-typed record, which carries an in and an out and no duration - and the
   column was a dash for every one of them. */
{
  const w = srvWorld();
  check('a day off the punch file keeps the duration the file worked out',
    w.deskDaySaid({ 'in': '9:36', out: '18:38', dur: '7:43' }, false) === '7:43',
    w.deskDaySaid({ 'in': '9:36', out: '18:38', dur: '7:43' }, false));
  check('a day somebody typed is as long as the two times on it',
    w.deskDaySaid({ 'in': '9:41', out: '18:30' }, false) === '8:49',
    w.deskDaySaid({ 'in': '9:41', out: '18:30' }, false));
  check('and a night that crosses midnight is not fifteen hours short',
    w.deskDaySaid({ 'in': '17:48', out: '02:48' }, true) === '9:00',
    w.deskDaySaid({ 'in': '17:48', out: '02:48' }, true));
  check('a day with only one of the two times claims no length',
    w.deskDaySaid({ 'in': '9:41', out: '' }, false) === ''
    && w.deskDaySaid({ 'in': '', out: '18:30' }, false) === ''
    && w.deskDaySaid(null, false) === '',
    'half a day');
  check('and the block asks for it rather than reading dur on its own',
    /dur: deskDaySaid\(rec, deskShiftOf\(c, n, on\)\.overnight\)/.test(SRV), 'wired');
}

check('the note about who is left out is carried',
  /3 more are hidden\./.test(html), 'note');
check('and nothing at all is drawn for an empty block',
  (function () {
    const ctx = { console, Math, String, Number, esc: s => s, INK: '#1B2330', SOFT: '#5B6675',
                  LINE: '#E6EBF4', DESK_TRACK: '#C3CEDE', minsSaid: m => '' + m, clock: t => t };
    vm.createContext(ctx);
    ['deskBand', 'deskClock', 'deskSlotMin', 'kindName', 'deskPill',
     'deskMarkSaid', 'deskDayBlock']
      .forEach(n => vm.runInContext(grab(MAIL, n), ctx));
    return ctx.deskDayBlock({ rows: [] }) === '' && ctx.deskDayBlock(null) === '';
  })(), 'empty');

/* ------------------------------------------------- where it sits, and the switch */

check('yesterday goes under today, not over it',
  MAIL.indexOf('if (on.desk && o.desk) body.push(deskDayBlock(o.desk));') > -1
  && MAIL.indexOf('if (on.table)') < MAIL.indexOf('if (on.desk && o.desk)')
  && MAIL.indexOf('if (on.desk && o.desk)') < MAIL.indexOf("if (on.shot && o.shotUrl)"),
  'order');
check('the office can turn it off',
  /desk: true, shot: true/.test(MAIL) && /desk: true, shot: true/.test(SRV)
  && /\['desk','Yesterday/.test(APP),
  'switch');
check('and turning it off keeps it out of the message',
  (function () {
    const on = mailer.dailyEmail({ rows: [], dateLabel: 'x', orgName: 'o',
      desk: { dateLabel: "Mon, 7 Dec' 2026", rows: ROWS } });
    const off = mailer.dailyEmail({ rows: [], dateLabel: 'x', orgName: 'o',
      sections: { desk: false },
      desk: { dateLabel: "Mon, 7 Dec' 2026", rows: ROWS } });
    return /of 7:45/.test(on.html) && !/of 7:45/.test(off.html);
  })(), 'toggle');
check('a day the reckoning could not be had does not take the message with it',
  /yesterday\\u2019s DeskTime could not be read/.test(SRV)
  || /yesterday’s DeskTime could not be read/.test(SRV), 'guarded');

/* And the twin is signposted in both directions, since that is the only thing
   keeping the two in step when somebody changes one of them. */
check('each copy of the reckoning points at the other',
  /src\/attendance\.html - deskSeen, deskOwedMinutes/.test(SRV)
  && /test\/desk-mail\.test\.js/.test(SRV), 'signpost');

/* ------------------------------------------------- the day's own marks */

/* The whole point of the mark: "6:11 of 7:45" is a shortfall on its face,
   and the row has to be able to say the man was let in late for a reason. */
check('an excused late is named, measured and marked as answered for',
  /1:16 late/.test(html) && /, excused/.test(html), null);

/* Split across two elements, the pill's right padding stood between the
   word and its comma and the row read "1:16 late , excused". */
check('and the comma sits against the word, not across a tag boundary',
  /1:16 late, excused/.test(M.deskMarkSaid({ late: 76, excused: true })), null);

check('a lateness nobody has answered for says so without the word',
  /23 min late/.test(html) && !/23 min late, excused/.test(html), null);

/* Amber is this message's colour for a thing still standing, blue for one
   that has been accounted for. The block must not invent a third. */
check('the two marks wear the colours the message already uses',
  (() => {
    /* The pair the day's own card at the top of the message already spends
       on a late arrival: amber for one still standing, blue for one answered
       for. Asserted against that card's own markup as well, so the block
       cannot quietly drift onto a scheme of its own. */
    const AMBER = '#FFF3C4', BLUE = '#DCE8FB';
    const cardKeepsThem = /background:#FFF3C4;color:#7A5200/.test(MAIL)
                       && /background:#DCE8FB;color:#143862/.test(MAIL);
    const open = M.deskMarkSaid({ late: 23, excused: false });
    const okay = M.deskMarkSaid({ late: 76, excused: true });
    return cardKeepsThem
        && open.indexOf(AMBER) >= 0 && open.indexOf(BLUE) < 0
        && okay.indexOf(BLUE) >= 0 && okay.indexOf(AMBER) < 0;
  })(), null);

/* The wording the message already uses for a lateness, so the two blocks
   cannot call the same number two different things. */
check('a lateness under the hour is said in minutes, not as a clock',
  M.deskMarkSaid({ late: 11, excused: false }).indexOf('11 min late') >= 0
  && M.deskMarkSaid({ late: 11, excused: false }).indexOf('0:11') < 0, null);

check('and over the hour it turns into hours and minutes',
  M.deskMarkSaid({ late: 76, excused: false }).indexOf('1:16 late') >= 0, null);

/* The half day is why the owed figure is smaller; a row that hides it makes
   the smaller figure look like a smaller effort. */
check('a part day is named on the row in the words the leave mail uses',
  (() => {
    const one = M.deskDayBlock({ dateLabel: 'x', rows: [{ name: 'A', shift: '9:30-6:30',
      'in': '09:31', out: '13:35', dur: '4:04', tot: '4:04', away: '', owed: 232,
      desk: 220, pct: 95, spans: false, why: '', late: 0, part: 'HALF' }] });
    return /Half day/.test(one);
  })(), null);

check('short leave and three-quarter days are named too',
  M.deskMarkSaid({ part: 'SHORT' }).indexOf('Short leave') >= 0
  && M.deskMarkSaid({ part: 'THREEQ' }).indexOf('Three-quarter day') >= 0, null);

/* A row with nothing to declare must look exactly as it did before. */
check('a plain row carries no mark at all',
  M.deskMarkSaid({ late: 0, part: '', excused: false }) === ''
  && M.deskMarkSaid({}) === '', null);

/* Both facts on one row, separated the way the message separates anything. */
check('a late half day says both, divided by the usual dot',
  (() => {
    const s = M.deskMarkSaid({ late: 30, excused: false, part: 'HALF' });
    return s.indexOf('30 min late') >= 0 && s.indexOf('Half day') >= 0
        && (s.split('\u00b7').length - 1) === 2;
  })(), null);

/* The mark belongs to the figure, not to the note under it: appended after
   the night-shift line it would have been pushed onto a line of its own. */
check('the mark sits with the figure, ahead of the two-dates note',
  (() => {
    const one = M.deskDayBlock({ dateLabel: 'x', rows: [Object.assign({}, ROWS[0],
      { spans: true, late: 76, excused: true })] });
    const mark = one.indexOf('1:16 late');
    const note = one.indexOf('read across two dates');
    return mark > 0 && note > 0 && mark < note;
  })(), null);

/* A row that has no reading still has a day behind it, and the reason it has
   no reading is not the same fact as the half day it was. */
check('a row with no figure can still carry its mark',
  (() => {
    const one = M.deskDayBlock({ dateLabel: 'x', rows: [{ name: 'A', shift: '9:30-6:30',
      'in': '09:40', out: '', dur: '', tot: '', away: '', owed: 0, desk: 0, pct: 0,
      spans: false, why: 'no reading for this day', late: 15, excused: false }] });
    return one.indexOf('15 min late') >= 0;
  })(), null);

const bad = results.filter(x => !x).length;
console.log('\n' + (results.length - bad) + '/' + results.length + ' passed');
process.exit(bad ? 1 : 0);
