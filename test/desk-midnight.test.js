/* The date is not the day, on a shift that crosses midnight.
 *
 * DeskTime files every reading under a calendar date and stops it at midnight.
 * A night that runs past twelve is therefore two rows: what was done before
 * midnight under one date, the rest under the next. Read as though the date
 * were the day, the first night of a run reads as half a night and the morning
 * after a late Sunday inflates the Monday.
 *
 * Both of those are on the live record as this is written:
 *
 *   Aman Gupta, 18:00-3:00
 *     2026-12-07  in 16:10  out 23:59  desk 342   <- the whole of Monday night,
 *     2026-12-08  in 00:00  out 02:48  desk 169      filed as 342 and 169
 *   The grid read Monday as 342 of 7:45 = 74%. The night was 8:31.
 *
 *   Himanshu, 10:00-7:00
 *     2026-12-06  in 15:37  out 23:59  desk 334   <- a Sunday worked late,
 *     2026-12-07  in 00:00  out 22:33  desk 521      its tail filed on Monday
 *   The grid read Monday as 521 of 7:45 = 112%, which is Sunday's work.
 *
 * So each reading is asked three things: does it begin at midnight (it carries
 * the night before), does it run to 23:59 (it lost the rest of tonight to
 * tomorrow), and what does the shift ask for. A reading that is a part of a
 * night is joined to its other half where that half can be had whole, and
 * where it cannot, nothing is claimed for it - the cell says what it has
 * rather than drawing a share of a day out of half a night.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const REPO = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(REPO, 'src', 'attendance.html'), 'utf8');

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

const NIGHT = 'Aman Gupta';          // 18:00-3:00
const DAY = 'Himanshu';              // 10:00-7:00
const SHIFTS = { [NIGHT]: '18:00-3:00', [DAY]: '10:00-7:00' };

/* The readings above, as the store holds them. */
const LIVE = {
  'Aman Gupta|2026-11-30': { i: '17:11', o: '23:59', w: 408, d: 389 },
  'Aman Gupta|2026-12-01': { i: '00:00', o: '23:59', w: 1440, d: 492 },
  'Aman Gupta|2026-12-02': { i: '00:00', o: '23:59', w: 1440, d: 594 },
  'Aman Gupta|2026-12-03': { i: '00:00', o: '19:18', w: 1159, d: 401 },
  'Aman Gupta|2026-12-04': { i: '00:51', o: '23:59', w: 1389, d: 467 },
  'Aman Gupta|2026-12-05': { i: '00:00', o: '22:05', w: 1325, d: 329 },
  'Aman Gupta|2026-12-07': { i: '16:10', o: '23:59', w: 470, d: 342 },
  'Aman Gupta|2026-12-08': { i: '00:00', o: '02:48', w: 169, d: 169 },
  'Himanshu|2026-11-25': { i: '10:02', o: '23:47', w: 825, d: 578 },
  'Himanshu|2026-11-26': { i: '00:10', o: '21:03', w: 1254, d: 584 },
  'Himanshu|2026-12-02': { i: '09:11', o: '19:34', w: 623, d: 534 },
  'Himanshu|2026-12-04': { i: '10:25', o: '20:09', w: 584, d: 524 },
  'Himanshu|2026-12-06': { i: '15:37', o: '23:59', w: 502, d: 334 },
  'Himanshu|2026-12-07': { i: '00:00', o: '22:33', w: 1354, d: 521 }
};

function world(over) {
  const ctx = Object.assign({
    todayISO_full: '2026-12-31',
    LUNCH_BREAK_MIN: 45, BREAK1_MIN: 15, BREAK2_MIN: 15, BREAK_ALLOW_MIN: 75,
    DESK_MIDNIGHT_EDGE: 20,
    deskTime: Object.assign({}, LIVE),
    overrides: {}, halfDays: {}, officialLeaves: {}, records: {},
    state: { deskBar: true },
    getShift: (e) => SHIFTS[e] || '9:30-6:30',
    getOfficialLeave: d => ctx.officialLeaves[d] || null,
    getOverride: (e, d) => ctx.overrides[e + '|' + d] || null,
    getHalfDay: (e, d) => ctx.halfDays[e + '|' + d] || null,
    getRecord: (e, d) => ctx.records[e + '|' + d] || null,
    getSatPolicy: () => ({ mode: 'WORK', hours: 4 }),
    hdQty: k => (k === 'SHORT' ? 0.25 : (k === 'THREEQ' ? 0.75 : 0.5)),
    mondayOf: d => (d >= '2026-12-07' ? '2026-12-07' : '2026-11-30'),
    deskTimeIds: {}, encodeURIComponent,
    shotEsc: t => String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;')
      .replace(/>/g,'&gt;').replace(/"/g,'&quot;'),
    Date, Math, JSON, String, Number, isNaN, parseInt, console
  }, over || {});
  vm.createContext(ctx);
  ['pad2', 'toMin', 'fmtMin', 'parseShift', 'approvedMinutes', 'deskDayAdd',
   'deskRow', 'deskStartsAtMidnight', 'deskRunsToMidnight', 'deskSeen',
   'deskSeenMinutes', 'deskOwedMinutes', 'deskShare', 'deskBand', 'dtDayHref', 'deskBarCell',
   'weekDeskShare'].forEach(n => {
     try { vm.runInContext(grab(APP, n), ctx); } catch (e) { /* reported by the checks */ }
   });
  return ctx;
}

/* ---------------- the pieces ---------------- */

const w = world();

check('the day after a date is worked out', typeof w.deskDayAdd === 'function'
  && w.deskDayAdd('2026-12-07', 1) === '2026-12-08'
  && w.deskDayAdd('2026-12-01', -1) === '2026-11-30'
  && w.deskDayAdd('2026-02-28', 1) === '2026-03-01',
  typeof w.deskDayAdd === 'function' ? w.deskDayAdd('2026-02-28', 1) : 'missing');

check('a reading that begins at midnight is recognised',
  typeof w.deskStartsAtMidnight === 'function'
  && w.deskStartsAtMidnight({ i: '00:00' }) === true
  && w.deskStartsAtMidnight({ i: '00:10' }) === true
  && w.deskStartsAtMidnight({ i: '00:51' }) === false
  && w.deskStartsAtMidnight({ i: '16:10' }) === false,
  'deskStartsAtMidnight');

check('a reading stopped by the clock is recognised',
  typeof w.deskRunsToMidnight === 'function'
  && w.deskRunsToMidnight({ o: '23:59' }) === true
  && w.deskRunsToMidnight({ o: '23:47' }) === false
  && w.deskRunsToMidnight({ o: '' }) === false,
  'deskRunsToMidnight');

/* ---------------- the night shift ---------------- */

check('Monday night is joined out of its two halves',
  (() => { const s = w.deskSeen(NIGHT, '2026-12-07'); return !!s && s.mins === 511 && s.whole === true; })(),
  w.deskSeen && w.deskSeen(NIGHT, '2026-12-07'));

check('and so reads as a night worked over, not three quarters of one',
  (() => { const s = w.deskShare(NIGHT, '2026-12-07'); return !!s && s.desk === 511 && s.owed === 465 && s.pct === 110; })(),
  w.deskShare && w.deskShare(NIGHT, '2026-12-07'));

check('the morning that was counted with it claims nothing of its own',
  w.deskSeen(NIGHT, '2026-12-08') === null && w.deskShare(NIGHT, '2026-12-08') === null,
  [w.deskSeen(NIGHT, '2026-12-08'), w.deskShare(NIGHT, '2026-12-08')]);

/* It used to claim no share: part of a night against a whole night's work
   is not a finding. But a day with six and a half hours on it reading as a
   day with nothing on it was the worse of the two errors, so the share is
   drawn and the strip says which side of the midnight it stops at. */
check('the first night of a run, with no half to join, is measured and marked',
  (() => { const s = w.deskSeen(NIGHT, '2026-11-30'), sh = w.deskShare(NIGHT, '2026-11-30');
    return !!s && s.mins === 389 && s.whole === false
      && !!sh && sh.desk === 389 && sh.owed === 465 && sh.pct === 84
      && sh.cut === 'to midnight'; })(),
  [w.deskSeen(NIGHT, '2026-11-30'), w.deskShare(NIGHT, '2026-11-30')]);

check('but it says what it has rather than nothing at all',
  (() => { const s = w.deskSeen(NIGHT, '2026-11-30');
    return !!s && typeof s.said === 'string' && /midnight/i.test(s.said); })(),
  w.deskSeen(NIGHT, '2026-11-30'));

check('a night in the middle of a run is one night across two dates',
  (() => { const s = w.deskSeen(NIGHT, '2026-12-01');
    return !!s && s.mins === 492 && s.whole === true && s.spans === true; })(),
  w.deskSeen(NIGHT, '2026-12-01'));

check('and is measured against one night of work',
  (() => { const s = w.deskShare(NIGHT, '2026-12-01');
    return !!s && s.desk === 492 && s.owed === 465 && s.pct === 106 && s.spans === true; })(),
  w.deskShare(NIGHT, '2026-12-01'));

check('a night that ended before midnight still has its own start in it',
  (() => { const s = w.deskSeen(NIGHT, '2026-12-03');     // 00:00 -> 19:18
    return !!s && s.mins === 401 && s.whole === true; })(),
  w.deskSeen(NIGHT, '2026-12-03'));

check('a reading that began after the small hours is not taken for a tail',
  (() => { const s = w.deskSeen(NIGHT, '2026-12-04');     // in 00:51, outside the edge
    return !!s && s.whole === false; })(),
  w.deskSeen(NIGHT, '2026-12-04'));

/* ---------------- the day shift ---------------- */

check('a Monday carrying a late Sunday is measured, and marked as carrying one',
  (() => { const s = w.deskSeen(DAY, '2026-12-07'), sh = w.deskShare(DAY, '2026-12-07');
    return !!s && s.mins === 521 && s.whole === false
      && !!sh && sh.desk === 521 && sh.pct === 112 && sh.cut === 'from midnight'; })(),
  [w.deskSeen(DAY, '2026-12-07'), w.deskShare(DAY, '2026-12-07')]);

check('and says that it carries one',
  (() => { const s = w.deskSeen(DAY, '2026-12-07');
    return !!s && /night before/i.test(s.said || ''); })(),
  w.deskSeen(DAY, '2026-12-07'));

check('a day cut at midnight claims no share either',
  (() => { const s = w.deskSeen(DAY, '2026-12-06');
    return !!s && s.whole === false && /next date|midnight/i.test(s.said || ''); })(),
  w.deskSeen(DAY, '2026-12-06'));

check('a plain day is untouched',
  (() => { const s = w.deskSeen(DAY, '2026-12-02');
    return !!s && s.mins === 534 && s.whole === true && !s.spans; })(),
  w.deskSeen(DAY, '2026-12-02'));

check('and still reads as it always did',
  (() => { const s = w.deskShare(DAY, '2026-12-02');
    return !!s && s.desk === 534 && s.owed === 465 && s.pct === 115; })(),
  w.deskShare(DAY, '2026-12-02'));

check('a stray minute at ten past midnight, after a day that was not cut, is nobody’s tail',
  (() => { const s = w.deskSeen(DAY, '2026-11-26');       // 25th ended 23:47, uncut
    return !!s && s.mins === 584 && s.whole === true; })(),
  w.deskSeen(DAY, '2026-11-26'));

/* ---------------- the week ---------------- */

check('the week counts only the days it can read',
  (() => { const wk = world();
    const sh = wk.weekDeskShare(NIGHT, ['2026-12-07', '2026-12-08'], '2026-12-07');
    return !!sh && sh.days === 1 && sh.desk === 511; })(),
  (() => { const wk = world(); return wk.weekDeskShare(NIGHT, ['2026-12-07', '2026-12-08'], '2026-12-07'); })());

check('a week of a night shift sums the nights, not the dates',
  (() => { const wk = world();
    const sh = wk.weekDeskShare(NIGHT, ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'], '2026-11-30');
    /* 11-30 is half a night and is left out; 12-04 begins at 00:51 and is left
       out too. The four that can be read are 492 + 594 + 401 + 329. */
    return !!sh && sh.days === 4 && sh.desk === 1816; })(),
  (() => { const wk = world(); return wk.weekDeskShare(NIGHT, ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'], '2026-11-30'); })());

check('Monday is out of the day-shift week as well',
  (() => { const wk = world();
    const sh = wk.weekDeskShare(DAY, ['2026-12-07'], '2026-12-07');
    return sh === null; })(),
  (() => { const wk = world(); return wk.weekDeskShare(DAY, ['2026-12-07'], '2026-12-07'); })());

/* ---------------- what the cell shows ---------------- */

check('a night across two dates is marked on the bar',
  (() => { const html = w.deskBarCell(w.deskShare(NIGHT, '2026-12-01'), false);
    return /desk-span|two dates/i.test(html); })(),
  w.deskBarCell && w.deskBarCell(w.deskShare(NIGHT, '2026-12-01'), false));

/* It used to draw a strip of its own and no bar. It draws the bar now, and
   says what it is in the title like every other day. */
check('a part of a night draws the same bar, and says what it is in the title',
  (() => { const html = w.deskBarCell(w.deskShare(DAY, '2026-12-07'), false, DAY, '2026-12-07');
    return /desk-bar/.test(html) && /night before/i.test(html) && !/desk-part/.test(html); })(),
  w.deskBarCell && w.deskBarCell(w.deskShare(DAY, '2026-12-07'), false, DAY, '2026-12-07'));

check('and a day with no reading at all stays empty',
  (() => { const html = w.deskBarCell(null, false, DAY, '2026-12-07');
    return !/desk-bar/.test(html); })(),
  w.deskBarCell && w.deskBarCell(null, false, DAY, '2026-12-07'));

/* ---------------- and where no mark belongs at all ----------------

   A Sunday was never going to carry a bar, so there is no gap on it to
   explain - and one hatched mark would open a second line across the whole
   width of the month to say so. Nor is a day still running explained by half
   a reading of half of it. Both are read off the source: the grid cannot be
   lifted out of the page the way the reckoning can. */

/* Both gates moved into deskShare when the part strip went. A day with no
   work owed makes no share, so it draws no bar, and there is no longer a
   second question for the grid to ask about it. */
check('a day that asks for no work draws no mark',
  /if\(!owed \|\| owed <= 0\) return null;/.test(APP), 'owed gate');

check('nor does a day still running',
  /var share = dayStillOpen \? null : deskShare\(emp\.name, dateStr\);/.test(APP),
  'open gate');

/* ---------------- the bar's own styling ---------------- */

check('the marks the cell uses are styled', /\.desk-bar\s*\{/.test(APP) && /\.desk-bar\.span|\.desk-span/.test(APP),
  'css');

const bad = results.filter(x => !x).length;
console.log('\n' + (results.length - bad) + '/' + results.length + ' passed');
process.exit(bad ? 1 : 0);
