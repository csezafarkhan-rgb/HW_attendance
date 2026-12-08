/* The desk bar measures work, not the span of the day.
 *
 * The record credits a day in the building by its span: nine hours, with the
 * lunch and the two breaks inside them, because the person is on the premises
 * for the whole of it. DeskTime measures none of that - nobody is at the
 * computer over lunch - and the bar was drawn against the span anyway. So
 * every single person came out short by the length of their own break, every
 * day, and the bar said so in colour. That is not a finding; it is an
 * arithmetic mistake with a tint on it.
 *
 * What a day asks for at a keyboard is the span less the allowance the office
 * has set: nine hours less a 45-minute lunch and two 15-minute breaks is 7:45.
 * Taken from the Options panel rather than written down here, so an office
 * that changes its lunch changes every bar with it. And a part of the day
 * taken off is a part of the day not owed.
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

const NAME = 'Rahul Mishra';
const WEEKDAY = '2026-12-07';          // a Monday
const SATURDAY = '2026-12-12';
const SUNDAY = '2026-12-13';

function world(over) {
  const ctx = Object.assign({
    todayISO_full: '2026-12-31',
    LUNCH_BREAK_MIN: 45, BREAK1_MIN: 15, BREAK2_MIN: 15, BREAK_ALLOW_MIN: 75,
    deskTime: {}, overrides: {}, halfDays: {}, officialLeaves: {}, records: {},
    getShift: () => '9:30-6:30',
    getOfficialLeave: d => ctx.officialLeaves[d] || null,
    getOverride: (e, d) => ctx.overrides[e + '|' + d] || null,
    getHalfDay: (e, d) => ctx.halfDays[e + '|' + d] || null,
    getRecord: (e, d) => ctx.records[e + '|' + d] || null,
    getSatPolicy: () => ({ mode: 'OFF', hours: 4 }),
    hdQty: k => (k === 'SHORT' ? 0.25 : (k === 'THREEQ' ? 0.75 : 0.5)),
    mondayOf: d => '2026-12-07',
    Date, Math, JSON, String, Number, isNaN, parseInt, console
  }, over || {});
  vm.createContext(ctx);
  ['pad2', 'toMin', 'parseShift', 'approvedMinutes', 'deskSeenMinutes', 'deskSeen', 'deskDayAdd', 'deskRow', 'deskStartsAtMidnight', 'deskRunsToMidnight', 'fmtMin',
   'deskOwedMinutes', 'deskShare', 'weekDeskShare'].forEach(n => {
     try { vm.runInContext(grab(APP, n), ctx); } catch (e) { /* not needed here */ }
   });
  return ctx;
}
const hhmm = m => Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2);

/* ---------------- what a day asks for ---------------- */
{
  const c = world();
  check('an ordinary day asks for the shift less the lunch and both breaks',
    c.deskOwedMinutes(NAME, WEEKDAY) === 465, hhmm(c.deskOwedMinutes(NAME, WEEKDAY) || 0));
  check('which is seven forty-five, not the nine hours the record credits',
    hhmm(c.deskOwedMinutes(NAME, WEEKDAY)) === '7:45', null);
}
{
  /* The figure follows the office rather than this file. */
  const c = world({ BREAK_ALLOW_MIN: 45 });
  check('an office that allows only a lunch asks for eight fifteen',
    hhmm(c.deskOwedMinutes(NAME, WEEKDAY)) === '8:15', c.deskOwedMinutes(NAME, WEEKDAY));
  const none = world({ BREAK_ALLOW_MIN: 0 });
  check('and one that allows no break at all asks for the whole shift',
    hhmm(none.deskOwedMinutes(NAME, WEEKDAY)) === '9:00', none.deskOwedMinutes(NAME, WEEKDAY));
}
{
  const c = world({ getShift: () => '10:00-7:00' });
  check('a different shift asks for its own length, less the same allowance',
    hhmm(c.deskOwedMinutes(NAME, WEEKDAY)) === '7:45', null);
}

/* ---------------- a part of the day taken off ---------------- */
{
  const c = world();
  c.halfDays[NAME + '|' + WEEKDAY] = { kind: 'SHORT' };
  check('a short leave takes a quarter of the work off',
    c.deskOwedMinutes(NAME, WEEKDAY) === Math.round(465 * 0.75), c.deskOwedMinutes(NAME, WEEKDAY));
  check('which is five forty-nine, not seven forty-five',
    hhmm(c.deskOwedMinutes(NAME, WEEKDAY)) === '5:49', hhmm(c.deskOwedMinutes(NAME, WEEKDAY)));
}
{
  const c = world();
  c.halfDays[NAME + '|' + WEEKDAY] = { kind: 'HALF', half: 'PM' };
  check('a half day takes half of it',
    c.deskOwedMinutes(NAME, WEEKDAY) === Math.round(465 * 0.5), c.deskOwedMinutes(NAME, WEEKDAY));
}
{
  const c = world();
  c.halfDays[NAME + '|' + WEEKDAY] = { kind: 'THREEQ' };
  check('and three quarters off leaves a quarter owed',
    c.deskOwedMinutes(NAME, WEEKDAY) === Math.round(465 * 0.25), c.deskOwedMinutes(NAME, WEEKDAY));
}

/* ---------------- days that ask for nothing ---------------- */
{
  const c = world();
  check('a Sunday asks for nothing', c.deskOwedMinutes(NAME, SUNDAY) === null, null);
  c.officialLeaves[WEEKDAY] = { name: 'Diwali' };
  check('nor does a day the office is shut', c.deskOwedMinutes(NAME, WEEKDAY) === null, null);
}
{
  const c = world();
  c.overrides[NAME + '|' + WEEKDAY] = { cat: 'LEAVE', detail: 'CL' };
  check('nor a day taken as leave', c.deskOwedMinutes(NAME, WEEKDAY) === null, null);
}
{
  const c = world();
  check('a Saturday the office is closed on asks for nothing',
    c.deskOwedMinutes(NAME, SATURDAY) === null, null);
  const open = world({ getSatPolicy: () => ({ mode: 'WFH', hours: 4 }) });
  check('and one worked from home asks for the hours that policy sets',
    open.deskOwedMinutes(NAME, SATURDAY) === 240, open.deskOwedMinutes(NAME, SATURDAY));
}

/* ---------------- hours agreed for the day ---------------- */
{
  const c = world();
  c.overrides[NAME + '|' + WEEKDAY] = { cat: 'WFH', owed: '4:00' };
  check('hours agreed for a day are the work, not a span to take a lunch out of',
    c.deskOwedMinutes(NAME, WEEKDAY) === 240, c.deskOwedMinutes(NAME, WEEKDAY));
}
{
  /* A day from home with nothing agreed is owed what every other day is. */
  const c = world();
  c.overrides[NAME + '|' + WEEKDAY] = { cat: 'WFH' };
  check('a day from home asks for the same work as a day in the building',
    c.deskOwedMinutes(NAME, WEEKDAY) === 465, c.deskOwedMinutes(NAME, WEEKDAY));
}

/* ---------------- and the share drawn from it ---------------- */
{
  const c = world();
  c.deskTime[NAME + '|' + WEEKDAY] = { d: 465 };
  check('a day fully at the computer is a full bar',
    c.deskShare(NAME, WEEKDAY).pct === 100, c.deskShare(NAME, WEEKDAY));
  c.deskTime[NAME + '|' + WEEKDAY] = { d: 399 };
  check('and six thirty-nine of it is eighty-six per cent',
    c.deskShare(NAME, WEEKDAY).pct === 86, c.deskShare(NAME, WEEKDAY));
  /* Against the nine-hour span that same reading was 74%. Nobody had done
     anything differently; the bar was being asked the wrong question. */
  check('where against the span it read as seventy-four',
    Math.round(399 / 540 * 100) === 74, null);
}
{
  const c = world();
  c.deskTime[NAME + '|' + WEEKDAY] = { d: 500 };
  check('more than the day asks for reads as more than the day asks for',
    c.deskShare(NAME, WEEKDAY).pct > 100, c.deskShare(NAME, WEEKDAY));
}
{
  const c = world();
  check('no reading is no bar, not a nought',
    c.deskShare(NAME, WEEKDAY) === null, null);
  const leave = world();
  leave.deskTime[NAME + '|' + WEEKDAY] = { d: 120 };
  leave.overrides[NAME + '|' + WEEKDAY] = { cat: 'LEAVE' };
  check('and a reading on a day that asks for nothing has nothing to be a share of',
    leave.deskShare(NAME, WEEKDAY) === null, null);
}
{
  const c = world();
  c.deskTime[NAME + '|' + WEEKDAY] = { d: 349 };
  c.halfDays[NAME + '|' + WEEKDAY] = { kind: 'SHORT' };
  check('a short leave day is measured against what was left of it',
    c.deskShare(NAME, WEEKDAY).pct === 100, c.deskShare(NAME, WEEKDAY));
}

/* ---------------- the week is the sum of those days ---------------- */
{
  const c = world();
  const week = ['2026-12-07', '2026-12-08', '2026-12-09'];
  week.forEach(d => { c.deskTime[NAME + '|' + d] = { d: 400 }; });
  const w = c.weekDeskShare(NAME, week, '2026-12-07');
  check('a week counts every day that has a reading and asks for work',
    w && w.days === 3 && w.owed === 465 * 3, w);
  check('and its share is the sum over the sum, not an average of averages',
    w.pct === Math.round(1200 / 1395 * 100), w);
}
{
  /* The day DeskTime is the whole measure of used to be left out of the week
     for want of a punch record. */
  const c = world();
  const week = ['2026-12-07', '2026-12-08'];
  c.deskTime[NAME + '|' + week[0]] = { d: 400 };
  c.deskTime[NAME + '|' + week[1]] = { d: 400 };
  c.overrides[NAME + '|' + week[1]] = { cat: 'WFH' };
  const w = c.weekDeskShare(NAME, week, '2026-12-07');
  check('a day from home is counted, having no punches and still asking for work',
    w && w.days === 2, w);
}
{
  const c = world({ todayISO_full: '2026-12-08' });
  const week = ['2026-12-07', '2026-12-08'];
  week.forEach(d => { c.deskTime[NAME + '|' + d] = { d: 400 }; });
  const w = c.weekDeskShare(NAME, week, '2026-12-07');
  check('today is left out of the week, as the day’s own bar is',
    w && w.days === 1, w);
}

/* ---------------- and it says what it measured ---------------- */
{
  const cell = grab(APP, 'deskBarCell');
  check('the bar says the figure is work, not a day marked',
    /of work/.test(cell) && !/marked/.test(cell), null);
  check('and over a hundred reads as longer than the day asks for',
    /longer than the day asks for/.test(cell), null);
  check('the allowance comes from the office, not from this file',
    /BREAK_ALLOW_MIN = LUNCH_BREAK_MIN \+ BREAK1_MIN \+ BREAK2_MIN/.test(APP)
      && /full - BREAK_ALLOW_MIN/.test(grab(APP, 'deskOwedMinutes')), null);
}

console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nSOME FAILED');
process.exitCode = results.every(Boolean) ? 0 : 1;
