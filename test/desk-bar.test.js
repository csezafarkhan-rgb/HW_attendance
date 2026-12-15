/* The time the computer was in use, under the day it belongs to.
 *
 * The record says when somebody arrived and when they left. DeskTime says how
 * much of that the computer was actually in use - and the office had to open
 * another page to see it, which means in practice that nobody saw it beside
 * the day it was about.
 *
 * It is a bar under the day now. The things worth holding still: what it is a
 * share OF, that a day with nothing to compare draws nothing at all, that past
 * a full day is its own colour rather than just a full bar, and that the bar
 * is the same bar the DeskTime page draws.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const REPO = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(REPO, 'src', 'attendance.html'), 'utf8');
/* The same source with the carriage returns taken out, for the patterns that
   run across more than one line. */
const flat = APP.replace(/\r/g, '');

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

const DESK = {
  'Zafar Khan|2026-11-02': { i: '09:44', o: '19:00', w: 556, d: 470 },   // 85% of 9:16
  'Rahul Mishra|2026-11-02': { i: '12:41', o: '18:38', w: 357, d: 160 }, // under half
  'Himanshu|2026-11-02': { i: '10:06', o: '19:06', w: 540, d: 560 },     // past the day
  'Keshav Garg|2026-11-02': { i: '09:25', o: '18:30', w: 545, d: 350 },  // the middle
  'Habib|2026-11-02': { i: '09:00', o: '18:00', w: 540, d: 0 }           // seen, but nothing
};
/* The office whose allowance the bar is measured against: a nine-hour shift,
   less a 45-minute lunch and two breaks of 15, is 7:45 of work. */
const ctx = {
  console, Math, String, Number, Object, Array, Date, isNaN,
  deskTime: DESK,
  state: { deskBar: true },
  /* Aman has a DeskTime number on file; nobody else does, so both halves of
     the link - the person's own day and the fallback to everybody's - are
     exercised by the same run. */
  deskTimeIds: { 'Zafar Khan': '4417722' },
  shotEsc: t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
  encodeURIComponent,
  LUNCH_BREAK_MIN: 45, BREAK1_MIN: 15, BREAK2_MIN: 15, BREAK_ALLOW_MIN: 75,
  overrides: {}, halfDays: {}, officialLeaves: {},
  getShift: () => '9:30-6:30',
  getOfficialLeave: d => ctx.officialLeaves[d] || null,
  getOverride: (e, d) => ctx.overrides[e + '|' + d] || null,
  getHalfDay: (e, d) => ctx.halfDays[e + '|' + d] || null,
  getSatPolicy: () => ({ mode: 'OFF', hours: 4 }),
  hdQty: k => (k === 'SHORT' ? 0.25 : 0.5),
  fmtMin: m => Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2)
};
vm.createContext(ctx);
['pad2', 'toMin', 'parseShift', 'approvedMinutes', 'deskSeenMinutes', 'deskSeen', 'deskDayAdd', 'deskRow', 'deskStartsAtMidnight', 'deskRunsToMidnight', 'fmtMin', 'deskOwedMinutes',
 'deskShare', 'deskBand', 'dtDayHref', 'deskBarCell', 'deskBarRow']
  .forEach(n => vm.runInContext(grab(APP, n), ctx));
vm.runInContext('var DESK_TRACK = 125;', ctx);

/* ---- the figure ---- */
check('the minutes are the ones DeskTime saw at the computer',
  ctx.deskSeenMinutes('Zafar Khan', '2026-11-02') === 470, null);
check('a day it saw nothing on has no figure, not a zero',
  ctx.deskSeenMinutes('Habib', '2026-11-02') === null, null);
check('nor has a day it never saw at all',
  ctx.deskSeenMinutes('Nobody', '2026-11-02') === null, null);
/* One definition: the hours a day from home is worth and the bar under the
   day must be the same number, or the screen argues with itself. */
check('and the hours a day from home is worth ask the same question',
  /function wfhSeenMinutes\(emp, dateStr\)\{\s*return deskSeenMinutes\(emp, dateStr\);/
    .test(APP.replace(/\r/g, '')), null);

/* ---- what it is a share of ----
   The work the day asks for, not the span it was marked over. The record
   credits a day in the building by its span because the person is there for
   all of it, lunch included; DeskTime sees none of the lunch, so measuring
   one against the other made everybody short by the length of their own
   break. 470 minutes against the 556 marked read as 85%; against the 465 the
   day actually asks for it is 101%. */
const share = ctx.deskShare('Zafar Khan', '2026-11-02');
check('the share is of the work the day asks for', share && share.pct === 101, share);
check('with both figures kept, for the words on hover',
  share && share.desk === 470 && share.owed === 465, share);
check('a day that asks for no work has nothing to be a share of',
  (function(){ ctx.officialLeaves['2026-11-02'] = { name: 'Diwali' };
    const r = ctx.deskShare('Zafar Khan', '2026-11-02');
    delete ctx.officialLeaves['2026-11-02'];
    return r === null; })(), null);
check('and a day DeskTime missed has nothing to share',
  ctx.deskShare('Habib', '2026-11-02') === null, null);
/* A part of the day taken off is a part of the day not owed. */
check('a short leave is measured against what was left of the day',
  (function(){ ctx.halfDays['Zafar Khan|2026-11-02'] = { kind: 'SHORT' };
    const r = ctx.deskShare('Zafar Khan', '2026-11-02');
    delete ctx.halfDays['Zafar Khan|2026-11-02'];
    return r && r.owed === Math.round(465 * 0.75); })(), null);
/* The bar is a share of the figure in the row above it - and it is taken
   before those cells are drawn, because whether they cover one line or two
   depends on the answer. */
check('it is taken from the day itself, not from the span in the row above',
  /var share = dayStillOpen \? null : deskShare\(emp\.name, dateStr\);/.test(APP), null);
/* An hour into the morning the record credits an hour and the computer has
   been on for most of it: ninety per cent of nothing, or a thousand per cent
   where somebody punched in two minutes ago. Neither says anything about a
   day that has not happened yet. */
check('and not at all while the day is still running',
  /var share = dayStillOpen \? null :/.test(APP), null);
check('nor does the week count a day still running',
  /if\(d >= todayISO_full\) return;/.test(grab(APP, 'weekDeskShare')), null);
check('and before the day it belongs to is drawn',
  APP.indexOf('var share = deskShare(') < APP.indexOf("cells += '<td class=\"att-cell '+inCls"), null);

/* ---- the four colours, which are the DeskTime page's own ---- */
check('past a full day has a colour of its own', ctx.deskBand(101) === 'over', null);
check('three quarters and over is the good one', ctx.deskBand(75) === 'hi', null);
check('half to three quarters is the middle', ctx.deskBand(50) === 'mid', null);
check('under half is the one worth asking about', ctx.deskBand(49) === 'lo', null);
check('a day exactly matched is not "past" it', ctx.deskBand(100) === 'hi', null);
/* Same bar, same page: these are the colours the DeskTime tab already uses. */
['#2F6FD0', '#2E7D5B', '#E0A93B', '#C9594F'].forEach(c => {
  check('the colour ' + c + ' is the one that page already draws',
    (APP.match(new RegExp(c.replace('#', '#'), 'g')) || []).length >= 2, null);
});
/* The height itself is a judgement and may change; that the two agree is
   not. One bar drawn two thicknesses in two places is two bars to read, so
   both take it from the same measured value rather than each naming one. */
const varOf = (re => { const m = re.exec(APP); return m && m[1]; });
const vGrid = varOf(/\.desk-bar\{[^}]*height:\s*var\(--desk-bar-h,\s*(\d+)px\)/);
const vPage = varOf(/\.dt-use-bar\{[^}]*height:\s*var\(--desk-bar-h,\s*(\d+)px\)/);
check('and the bar is the same height as that page’s',
  !!vGrid && vGrid === vPage, vGrid + ' vs ' + vPage);
/* The fallback is what shows if the measurement never runs, so it has to be
   a sane whole number on its own. */
check('and the height it falls back on is a whole number of pixels',
  !!vGrid && String(+vGrid) === vGrid && +vGrid > 0, vGrid);

/* The measurement is the whole point, so test the arithmetic, not the text.

   A bar whose height is a whole number of DEVICE pixels snaps to the same
   weight wherever it starts, because round(y + h) - round(y) is h for every
   y when h is a whole number. One that is not snaps to one of two weights
   depending on where it falls, which is how bars of identical declared
   height came out visibly different down a column. */
check('the measured height is a whole number of device pixels at any zoom',
  [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4].every(dpr => {
    const px = Math.max(1, Math.round(3 * dpr)) / dpr;
    return Math.abs(px * dpr - Math.round(px * dpr)) < 1e-9 && px * dpr >= 1;
  }), null);
/* and the page works it out that way, so the sum above is not testing a
   formula the grid has stopped using */
check('and that is how the grid works it out',
  /var px = Math\.max\(1, Math\.round\(DESK_BAR_PX \* dpr\)\) \/ dpr;/.test(APP)
  && /setProperty\('--desk-bar-h', px \+ 'px'\)/.test(APP), null);
/* A zoom change is a resize, and the bar is wrong until it is measured again. */
check('and measures again when the zoom changes',
  /window\.addEventListener\('resize', deskBarThickness\);/.test(APP), null);

/* ---- the cell ---- */
const cell = ctx.deskBarCell(share, true);
check('the bar sits in a cell six columns wide, like the day above it',
  /colspan="6"/.test(cell), cell.slice(0, 80));
check('and carries the rule between people, so the column is not broken',
  /class="desk-cell emp-block-start"/.test(cell), null);
/* The track is the day. It ran a quarter past it once, with a mark where a
   full day reached - and every bar then read as less than it was, since a
   full day filled four fifths of the bar. */
check('the fill is the share of the day, on a track that is the day',
  /width:100\.0%/.test(cell), cell);
check('and there is no mark on it to read it short against',
  !/<u>/.test(cell) && !/\.desk-bar u\{/.test(APP), null);
check('and the figures in words for anybody who hovers',
  /title="At the computer 7:50 of 7:45 of work/.test(cell), cell.slice(0, 140));
const over = ctx.deskBarCell(ctx.deskShare('Himanshu', '2026-11-02'), false);
check('a day past the mark says so in words as well as colour',
  /longer than the day asks for/.test(over), null);
/* 104% of the day is 83% of a track that runs to 125, which is past the
   mark and short of the end - the bar says 'over' by crossing the mark, not
   by filling. */
check('and it fills the bar, which is what the colour is for',
  /width:100\.0%/.test(over), over.slice(0, 140));
check('a person with no figure gets an empty cell, not a bar of nothing',
  ctx.deskBarCell(null, true) === '<td class="desk-cell emp-block-start" colspan="6"></td>',
  ctx.deskBarCell(null, true));

/* ---- the line, and when there is none ---- */
const emps = [{ name: 'Zafar Khan' }, { name: 'Rahul Mishra' }, { name: 'Habib' }];
const by = { 'Zafar Khan': share, 'Rahul Mishra': ctx.deskShare('Rahul Mishra', '2026-11-02') };
const row = ctx.deskBarRow(emps, by);
/* Only the people with a figure are on the line. Everybody else's day covers
   both lines instead, so a day from home or a day on leave is one block of
   colour and not a block with an empty strip under it. */
check('only the people with a figure get a cell on the line',
  (row.match(/<td /g) || []).length === 2, row);
check('and the day of anybody without one covers both lines',
  /cells = cells\.split\(RS\)\.join\(deskBars \? ' rowspan="2"' : ''\);/.test(flat), null);
check('which is written as a marker, since a day with no line may span nothing',
  /var RS = '\{\{RS\}\}';/.test(flat), null);
check('a day from home spans both lines the same way',
  /class="ov-cell '\+cat\.cls\+' emp-block-start" colspan="6"'\+RS\+'/.test(flat), null);
check('and so does a day with no record at all',
  /nodata-cell emp-block-start" colspan="6"'\+RS\+'/.test(flat), null);
check('while a punched day spans only where that person has no bar',
  /var mine = share \? '' : RS;/.test(flat), null);
/* An empty line under every day would double the height of a month to say
   nothing at all. */
check('a day nobody has a figure for draws no line',
  ctx.deskBarRow(emps, {}) === '', null);
ctx.state.deskBar = false;
check('and the switch turned off draws none either',
  ctx.deskBarRow(emps, by) === '', null);
ctx.state.deskBar = true;

/* ---- the row it goes under ---- */
check('the date cell covers both lines, so nothing sits beside the bar empty',
  /'<td class="date-col"'\+\(deskBars \? ' rowspan="2"' : ''\)\+'>'\+label\+'<\/td>'/.test(flat), null);
check('the line is coloured as the day above it - a Saturday, a holiday, today',
  /<tr class="desk-row '\+rowCls\+'">/.test(flat), null);
/* The cells have to be built before the row is opened, because whether the
   date cell covers one line or two is not known until they are. */
check('the day is drawn before its row is opened',
  flat.indexOf("var cells = '', deskByEmp = {};") > -1
  && flat.indexOf("var cells = '', deskByEmp = {};") < flat.indexOf('var deskBars = deskBarRow('), null);

/* ---- and the figures arriving after the grid is drawn ----
   The month is drawn before the desk figures land. Drawn without them it has
   no bars at all, and on a quiet morning nothing else redraws it - so the
   arrival of the figures draws them, and only when they have changed, or
   every refresh would draw the month twice. */
check('figures arriving after the grid redraw it',
  /var changed = raw !== deskTimeRaw;[\s\S]{0,220}renderTable\(\)/.test(flat), null);
check('and a reading that changes nothing redraws nothing',
  /if\(changed && raw\)\{/.test(flat), null);
check('nor is anything drawn before there is a table to draw into',
  /if\(t && t\.rows\.length\)/.test(flat), null);

/* ---- and what the week came to ----
   The bars say it a day at a time; the week line is the row the office
   actually decides anything on, and it said nothing about the computer. */
{
  const wk = {
    console, Math, String, Number, Object, Array, Date, isNaN,
    deskTime: DESK,
    state: { deskBar: true },
    fmtMin: ctx.fmtMin,
    /* Far enough ahead that every fixture day counts as finished. */
    todayISO_full: '2026-12-01',
    mondayOf: d => '2026-11-02',
    LUNCH_BREAK_MIN: 45, BREAK1_MIN: 15, BREAK2_MIN: 15, BREAK_ALLOW_MIN: 75,
    overrides: {}, halfDays: {}, officialLeaves: {},
    getShift: () => '9:30-6:30',
    getOfficialLeave: () => null,
    getOverride: () => null,
    getHalfDay: () => null,
    getSatPolicy: () => ({ mode: 'OFF', hours: 4 }),
    hdQty: k => (k === 'SHORT' ? 0.25 : 0.5)
  };
  vm.createContext(wk);
  ['pad2', 'toMin', 'parseShift', 'approvedMinutes', 'deskSeenMinutes', 'deskSeen', 'deskDayAdd', 'deskRow', 'deskStartsAtMidnight', 'deskRunsToMidnight', 'fmtMin', 'deskOwedMinutes',
   'weekDeskShare', 'weekDeskSaid'].forEach(n => vm.runInContext(grab(APP, n), wk));
  const dates = ['2026-11-02', '2026-11-03'];
  /* Only Zafar has a figure on the 2nd in this fixture, so the week is one day. */
  const share = wk.weekDeskShare('Zafar Khan', dates, '2026-11-02');
  check('the week counts the days with a reading, against the work they ask for',
    share && share.days === 1 && share.desk === 470 && share.owed === 465, share);
  check('and says what share that is', share && share.pct === 101, share);
  check('a person DeskTime never saw has no week figure',
    wk.weekDeskShare('Nobody', dates, '2026-11-02') === null, null);
  const said = wk.weekDeskSaid(share);
  check('the week line says it in words, not as a bar',
    /desk 7:50 of 7:45/.test(said) && !/desk-bar/.test(said), said);
  check('with the share beside it', /101%/.test(said), said);
  check('and quietly, since that line already says something else',
    /class="wk-desk"/.test(said), said);
  wk.state.deskBar = false;
  check('the switch turns this off too - it is the same thing, a week at a time',
    wk.weekDeskSaid(share) === '', null);
}
check('the week line carries it',
  /weekDeskSaid\(weekDeskShare\(emp\.name, dates, wk\)\)/.test(flat), null);

/* ---- and one day told from the next ----
   A day the office marked is one block of colour, and stacked they run
   together: a week from home read as a single green field with the hours
   printed in it five times. The grey rule that divides every other cell
   disappears into the block; a white one does not. */
check('days that are a block of colour are divided by a white line',
  /#attTable td\.ov-cell[\s\S]{0,160}border-bottom-color:#FFFFFF/.test(flat), null);
check('and a holiday is divided the same way',
  /#attTable td\.ov-cell, #attTable td\.holiday-cell\{ border-bottom-color:#FFFFFF; \}/.test(flat), null);
/* The pale ones want the opposite: the cell is already the colour of the
   paper, so a white line between two of them is no line at all and a week of
   empty days ran together as one tall box. */
check('a day with nothing on it is divided by a light grey instead',
  /#attTable td\.nodata-cell, #attTable td\.absent-cell, #attTable td\.prejoin\{[\s\S]{0,60}border-bottom-color:#D8DEE7/.test(flat), null);

/* ---- the day and its bar are one cell ----
   The line between the times and the bar made the bar look like a row of
   its own rather than part of the day it measures. The cells that cover
   both lines keep their bottom edge: that one is the end of the day. */
check('a day with a bar under it has no line across the middle',
  /#attTable tr\.has-desk td:not\(\[rowspan\]\)\{ border-bottom-color:transparent; \}/.test(flat), null);
check('and the day says it has one, so the rule knows which days to join',
  /\(deskBars\?' has-desk':''\)/.test(flat), null);

/* ---- the switch ---- */
check('there is a switch for it, under Hide Sunday',
  /id="hideSundayToggle"[\s\S]{0,400}id="deskBarToggle"/.test(flat), null);
check('on unless somebody turns it off', /deskBar:true/.test(flat.replace(/\s/g, '')), null);
check('kept for the person who set it, like the two above it',
  /storage\.set\('deskBar', String\(e\.target\.checked\), false\)/.test(flat), null);
check('and read back the same way',
  /storage\.get\('deskBar', false\)[\s\S]{0,200}res\.value === 'false'/.test(flat), null);
check('the grid is drawn again when it is switched',
  /state\.deskBar = e\.target\.checked;[\s\S]{0,160}renderTable\(\);/.test(flat), null);
check('it travels with the backup, like every other thing this account chose',
  /'showWeekStatus','hideSunday','deskBar'/.test(flat), null);
check('and the settings sheet says whether it is on',
  /\['DeskTime bar', state\.deskBar \? 'on' : 'off'\]/.test(flat), null);

/* ---- the bar is a way into the day ----
   It carried the only account of itself in a title attribute on five pixels
   of colour. Nobody hovers a strip they have no reason to think is a control,
   which is why a blank one read as "nothing was recorded" for a fortnight. */
const barOf = (name, day) => ctx.deskBarCell(ctx.deskShare(name, day), true,
  name, day || '2026-11-02');
check('the strip is a way out to DeskTime, on that person and that day',
  /href="https:\/\/desktime\.com\/app\/employee\/4417722\/2026-11-02"/
    .test(barOf('Zafar Khan', '2026-11-02')), barOf('Zafar Khan', '2026-11-02'));
check('a person with no DeskTime number lands on everybody for that day, never a dead link',
  /href="https:\/\/desktime\.com\/app\/team-members\/2026-11-02"/
    .test(barOf('Himanshu', '2026-11-02')), barOf('Himanshu', '2026-11-02'));
check('it opens away from the record rather than over it',
  /target="_blank" rel="noopener noreferrer"/.test(barOf('Zafar Khan', '2026-11-02')), null);
/* The day that used to draw nothing is the one most worth following, and it
   is now an ordinary bar, so it is an ordinary link. */
check('a reading cut at midnight is a link like any other day',
  (function(){ ctx.deskTime['karan|2026-11-02'] = { i: '08:22', o: '23:59', w: 938, d: 510 };
    const h = ctx.deskBarCell(ctx.deskShare('karan', '2026-11-02'), true, 'karan', '2026-11-02');
    return /desk-bar/.test(h) && /desktime\.com/.test(h); })(), null);
check('the address is built in one place, so the bar and the Day button cannot drift',
  /function dtDayHref\(day, name\)\{/.test(flat)
  && /var href = dtDayHref\(day, name\);/.test(flat), null);
check('the row hands the cell the name and the date it needs to build it',
  /deskBarCell\(byEmp\[e\.name\], true, e\.name, dateStr\)/.test(flat), null);
check('and the day hands the row its date',
  /deskBarRow\(emps, deskByEmp, dateStr\)/.test(flat), null);
check('it looks like a control, so there is a reason to press it',
  /a\.desk-go\{display:block;text-decoration:none;cursor:pointer;\}/.test(flat), null);
/* The six cells above it are unchanged: the day window is still a click away,
   and it is still the only place the reading is written in words. */
check('the day window is still reached from the cells above, not from the bar',
  /document\.querySelectorAll\('td\[data-emp\]'\)/.test(flat)
  && !/desk-cell\[data-emp\]/.test(flat), null);

/* ---- and the window says what the reading was ---- */
vm.runInContext("var todayISO_full = '2026-11-20';", ctx);
vm.runInContext("function shotEsc(t){ return String(t==null?'':t)" +
  ".replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }", ctx);
['upFirst', 'deskFactHtml'].forEach(n => vm.runInContext(grab(APP, n), ctx));

const fact = n => ctx.deskFactHtml(n, '2026-11-02');
check('a day with a reading says the share, in words, in the window',
  /At the computer 7:50 of 7:45 of work . 101%/.test(fact('Zafar Khan')), fact('Zafar Khan'));
check('and the window DeskTime saw it in, so the figure can be checked',
  /DeskTime 09:44 . 19:00/.test(fact('Zafar Khan')), fact('Zafar Khan'));
check('a day past what it asks for says so rather than only showing a colour',
  /Longer than the day asks for/.test(fact('Himanshu')), fact('Himanshu'));
check('a person DeskTime has no row for gets no box at all, not an empty one',
  fact('Nobody') === '', fact('Nobody'));

/* The reason a bar is blank, which until now existed only on hover. */
ctx.deskTime['karan|2026-11-02'] = { i: '08:22', o: '23:59', w: 938, d: 510 };
ctx.deskTime['karan|2026-11-03'] = { i: '00:00', o: '17:49', w: 1070, d: 334 };
check('a night cut at midnight says that, where it can be read without hovering',
  /Stopped at midnight/.test(fact('karan')), fact('karan'));
check('and the morning after says it carries the night before',
  /carries the end of the night before/.test(ctx.deskFactHtml('karan', '2026-11-03')),
  ctx.deskFactHtml('karan', '2026-11-03'));
/* Both now claim one. The reading is what DeskTime filed under the date and
   the day is what the day asks for, so the share is a real division; what it
   cannot say is whether the night went on past it, and that is what the
   marker is for. */
check('both of them now claim a percentage, and say what the reading was',
  /110%/.test(fact('karan')) && /8:30/.test(fact('karan'))
  && /72%/.test(ctx.deskFactHtml('karan', '2026-11-03')),
  [fact('karan'), ctx.deskFactHtml('karan', '2026-11-03')]);

/* A day that asks for no work had no bar and no explanation either. */
ctx.officialLeaves['2026-11-02'] = { name: 'Diwali' };
check('a day that asks for no work says why there is no share',
  /asks for no work/.test(fact('Zafar Khan')), fact('Zafar Khan'));
delete ctx.officialLeaves['2026-11-02'];

/* And today, where the bar is withheld on purpose - the window must withhold
   it for the same reason, or the two disagree about the same day. */
ctx.deskTime['Zafar Khan|2026-11-20'] = { i: '09:40', o: '10:30', w: 50, d: 44 };
check('a day still running shows the reading but makes no share of it',
  (function(){ const h = ctx.deskFactHtml('Zafar Khan', '2026-11-20');
    return /still running/.test(h) && !/%/.test(h); })(),
  ctx.deskFactHtml('Zafar Khan', '2026-11-20'));
check('and the window withholds it by the same test the grid uses',
  /var share = \(dateStr >= todayISO_full\) \? null : deskShare\(emp, dateStr\);/.test(flat), null);


/* ---- the strip says its number ----
   A reading cut at midnight drew a texture and no figure, so a day with
   8:30 of DeskTime on it read as a day with nothing on it. The office
   asked why three times in one morning, each time with DeskTime open in
   the next tab showing the number the strip would not say. */
const partOf = (name, day) =>
  ctx.deskBarCell(ctx.deskShare(name, day), true, name, day);
const cut = partOf('karan', '2026-11-02');
/* It is the same bar as every other day - same element, same bands, same
   fill. A second kind of strip in one column is a second thing to learn to
   read, and the reading is not a second kind of reading: it is measured
   against the day like all the others. */
check('a cut reading draws the same bar as every other day, not one of its own',
  /<span class="desk-bar over"><i style="width:100\.0%;"><\/i><\/span>/.test(cut), cut);
const carried = partOf('karan', '2026-11-03');
check('and the morning after draws one too, banded by its own share',
  /<span class="desk-bar mid"><i style="width:72\.0%;"><\/i><\/span>/.test(carried), carried);
check('neither carries a label of its own on the grid',
  !/<b>/.test(cut) && !/<em>/.test(cut) && !/<b>/.test(carried), [cut, carried]);
/* The figure on the strip and the figure in the tooltip are the same
   reading: a strip that said one number while its own title said another
   would be worse than the texture it replaced. */
/* The figure and the reason are in the title, which is where every other
   day's particulars already are - so nothing was lost by taking the label
   off the bar. */
check('the figure DeskTime filed is in the title',
  /At the computer 8:30 of 7:45 of work/.test(cut) && /110%/.test(cut), cut);
check('and the title still carries the reason the reading is cut',
  /[Ss]topped at midnight/.test(cut), cut);
check('and the morning after says it carries the night before',
  /carries the end of the night before/.test(carried), carried);
check('it is still a link to DeskTime',
  /desktime\.com/.test(cut), cut);
/* Dashed rather than hatched, because the thing it has to say now is a
   number, and a number on a texture is a number nobody can read. */
check('and no strip of its own is left styled for it',
  !/desk-part/.test(flat), null);
check('and a taller strip leaves the plain bars in the middle of the line',
  /tr\.desk-row td\{padding:1px 3px 3px;border-top:0;vertical-align:middle;\}/.test(flat), null);

console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nSOME FAILED');
process.exitCode = results.every(Boolean) ? 0 : 1;
