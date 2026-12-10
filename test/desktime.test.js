// Two records of the same day, made by different instruments: the card reader
// says somebody was here, DeskTime says their computer woke and how long it
// was in use. The page sets them side by side and says how far apart they are
// - it does not make one of them the other's judge, because a day on the floor
// is not a day at a keyboard.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const REPO = path.join(__dirname, '..');
const SRV = fs.readFileSync(path.join(REPO, 'server.js'), 'utf8');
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
    if (c === '"' || c === "'") { const q = c; k++; while (src[k] !== q) { if (src[k] === '\\') k++; k++; } continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(i, k + 1);
}

/* ---- reading what DeskTime sends ---- */
{
  const ctx = { console };
  vm.createContext(ctx);
  ['dtClock', 'dtMinutes', 'dtNameOf'].forEach(n => vm.runInContext(grab(SRV, n), ctx));

  check('a stamped date and time keeps only the time',
    ctx.dtClock('2026-10-28 09:34:12') === '09:34', ctx.dtClock('2026-10-28 09:34:12'));
  check('a bare time is already the time',
    ctx.dtClock('09:34:12') === '09:34');
  check('an afternoon written the way people write it is afternoon',
    ctx.dtClock('5:37 PM') === '17:37', ctx.dtClock('5:37 PM'));
  check('and midnight written that way is not noon',
    ctx.dtClock('12:06 AM') === '00:06', ctx.dtClock('12:06 AM'));
  check('an hour before ten still reads as two digits',
    ctx.dtClock('8:34 AM') === '08:34', ctx.dtClock('8:34 AM'));
  check('nothing at all is nothing, not a guess',
    ctx.dtClock('') === '' && ctx.dtClock(null) === '' && ctx.dtClock('working') === '');

  /* Durations come as seconds. Always - which this used to guess at, keeping
     anything at or under 1440 as minutes on the reasoning that a small number
     was more likely a short span wrongly labelled. The guess multiplied every
     duration under twenty-four minutes by sixty, and this file asserted that
     it did: dtMinutes(533) === 533 was a check written around the fault. */
  check('a day at the desk in seconds becomes minutes',
    ctx.dtMinutes(29160) === 486, ctx.dtMinutes(29160));
  check('and so does a quarter of an hour, which used to become fifteen hours',
    ctx.dtMinutes(905) === 15, ctx.dtMinutes(905));
  check('a few minutes at the machine stay a few minutes',
    ctx.dtMinutes(264) === 4 && ctx.dtMinutes(425) === 7 && ctx.dtMinutes(298) === 5,
    [ctx.dtMinutes(264), ctx.dtMinutes(425), ctx.dtMinutes(298)]);
  /* The boundary the old guess turned on, from either side. A day with no
     arrival recorded comes back as a full 86400 at work, and 1440 minutes is
     what that should read as - the same number the fault produced from 1440
     seconds, which is why no rule about the size of the number could have
     separated the two. */
  check('a whole day at work is a whole day, not twenty-four minutes',
    ctx.dtMinutes(86400) === 1440, ctx.dtMinutes(86400));
  check('and twenty-four minutes is twenty-four minutes',
    ctx.dtMinutes(1440) === 24 && ctx.dtMinutes(1441) === 24,
    [ctx.dtMinutes(1440), ctx.dtMinutes(1441)]);
  check('nothing, or less than nothing, is no time at all',
    ctx.dtMinutes(0) === 0 && ctx.dtMinutes(-5) === 0 && ctx.dtMinutes('x') === 0);
  /* Half a minute is not nothing, but it rounds to nothing, and nothing is
     what the page should say rather than a minute that was not worked. */
  check('under half a minute rounds away rather than up',
    ctx.dtMinutes(29) === 0 && ctx.dtMinutes(31) === 1,
    [ctx.dtMinutes(29), ctx.dtMinutes(31)]);
  check('no guess about the size of the number is left in',
    !/1440/.test(grab(SRV, 'dtMinutes')), grab(SRV, 'dtMinutes'));

  /* DeskTime's roll of names is not the record's roll. */
  const map = { 'Karan': 'karan Ahuja', 'rahul': 'Rahul Mishra' };
  check('a name the office has mapped comes back as the record knows it',
    ctx.dtNameOf(map, 'Karan') === 'karan Ahuja');
  check('and the mapping is not case-bound',
    ctx.dtNameOf(map, 'rahul') === 'Rahul Mishra');
  check('a name nobody has mapped stands as DeskTime wrote it, rather than vanishing',
    ctx.dtNameOf(map, 'Keshav Garg') === 'Keshav Garg');
  check('an empty name is not a person',
    ctx.dtNameOf(map, '  ') === '');
}

/* ---- the pull itself ---- */
{
  check('the key is read from the environment before anywhere else',
    /deskTimeKeyOf[\s\S]{0,200}process\.env\.DESKTIME_API_KEY[\s\S]{0,200}sharedKeys\(orgId, \['deskTimeKey'\]\)/.test(SRV));
  check('with no key anywhere, nothing is pulled and nothing breaks',
    /if \(!key\) return \{ ok: false, error: 'no_key' \}/.test(SRV));
  check('a day that is not a day is refused before any call is made',
    SRV.indexOf("if (!DAY_RE.test(String(day || ''))) return { ok: false, error: 'bad_day' }") > -1);
  check('a request that never arrives is reported, not thrown',
    /catch \(e\) \{\s*return \{ ok: false, error: 'unreachable'/.test(SRV));
  check('an answer that is not JSON is not parsed as though it were',
    SRV.indexOf("error: 'not_json'") > -1);
  check('DeskTime refusing is passed on in its own words',
    SRV.indexOf("if (body.error) return { ok: false, error: 'desktime_said'") > -1);
  /* The field names are DeskTime's, and no key exists yet to check them
     against. The result carries what the first record held, so one live call
     settles it rather than a guess. */
  check('what the records actually carried comes back with the result',
    /const fields = list\[0\][\s\S]{0,120}Object\.keys\(list\[0\]\)/.test(SRV));
  /* Two durations, and not the same thing: the span from arriving to leaving,
     and the part of it the computer was in use. The second is what DeskTime's
     own page leads with and what the office reads as the day's work, so
     keeping only the first would have answered a question nobody asked. */
  check('both of DeskTime’s durations are kept, not only the span',
    /w: dtMinutes\(pick\('atWorkTime'/.test(SRV) && /d: dtMinutes\(pick\('desktimeTime'/.test(SRV));
  check('and each accepts the spellings it might arrive under',
    /pick\('atWorkTime', 'atWork', 'at_work_time'/.test(SRV)
    && /pick\('desktimeTime', 'deskTimeTime', 'desktime_time'/.test(SRV));
  check('several spellings of the same field are accepted',
    /e\.arrivedTime \|\| e\.arrived \|\| e\.arrive_time/.test(SRV)
    && /e\.leftTime \|\| e\.left \|\| e\.left_time/.test(SRV));
  check('a person DeskTime tracked nothing for is not written as a blank day',
    SRV.indexOf('if (!who || !arrived) return;') > -1);
  check('nothing is written when nothing came back',
    /if \(wrote\) \{\s*await pool\.query\(/.test(SRV));
  check('it is kept under the one key the page reads',
    /VALUES \(\$1, NULL, 'deskTime', \$2, NULL\)/.test(SRV));

  /* By hand, and by itself. */
  check('pulling by hand is the office\u2019s to do, not anybody\u2019s',
    /app\.post\('\/api\/desktime\/pull', requireRole\('admin'\)/.test(SRV));
  check('a range is capped rather than walked as far as it is asked',
    SRV.indexOf('days.length < 31') > -1);
  check('a backwards range is refused',
    SRV.indexOf("to < from) return res.status(400).json({ error: 'bad_range' })") > -1);
  check('the nightly pull takes yesterday and the day that is running',
    /async function deskTimeTick\(\)[\s\S]{0,900}pullDeskTime\(org\.id, day\)[\s\S]{0,400}pullDeskTime\(org\.id, before\)/.test(SRV));
  check('yesterday is claimed once, and given back if the pull failed',
    /desktime-pull:' \+ org\.id/.test(SRV)
    && /if \(!r\.ok\) await pool\.query\('DELETE FROM maintenance_done/.test(SRV));
  check('an office with no key is skipped rather than asked about',
    SRV.indexOf('if (!(await deskTimeKeyOf(org.id))) continue;') > -1);
  check('and it runs whether or not this office sends any mail',
    /setInterval\(function \(\) \{ deskTimeTick\(\)/.test(SRV)
    && SRV.indexOf('setInterval(deskTimeTick') === -1);
}

/* ---- what an employee may see of it ----
   Their own days and nobody else's. It used to be nothing at all, which put
   the hours of somebody's own day from home on the office's screen and not on
   theirs - the wrong way round for a measure of their own working time. It is
   keyed "Name|date" like the marks beside it, so the same filter that serves
   somebody their own leave serves them their own figures, and the row under
   the next name along is not sent at all. Readable only: the pull writes it
   and nobody else does. */
{
  const ctx = { console, parseJson: t => { try { return JSON.parse(t); } catch (e) { return null; } },
                EMP_READABLE: [], EMP_KEYED_BY_DAY: [], EMP_KEYED_BY_NAME: [] };
  vm.createContext(ctx);
  ['EMP_READABLE', 'EMP_KEYED_BY_DAY', 'EMP_KEYED_BY_NAME'].forEach(n => {
    const m = new RegExp('const ' + n + ' = \\[[^\\]]*\\];').exec(SRV);
    if (m) vm.runInContext(m[0].replace('const ', 'var '), ctx);
  });
  vm.runInContext(grab(SRV, 'ownRequests') + grab(SRV, 'valueForEmployee'), ctx);
  const store = JSON.stringify({ 'Asha|2026-10-28': { i: '09:34' }, 'Ravi|2026-10-28': { i: '11:08' } });
  const asAsha = JSON.parse(ctx.valueForEmployee('deskTime', store, 'Asha', null) || 'null');
  check('an employee is served their own DeskTime days',
    !!asAsha && asAsha['Asha|2026-10-28'].i === '09:34', asAsha);
  check('and not the next person\u2019s',
    !!asAsha && Object.keys(asAsha).length === 1, asAsha);
  /* Somebody with nothing of their own gets an empty map, not everybody's. */
  check('somebody DeskTime has never seen gets nothing rather than everything',
    ctx.valueForEmployee('deskTime', store, 'Nobody', null) === '{}',
    ctx.valueForEmployee('deskTime', store, 'Nobody', null));
}

/* ---- the page ---- */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('), APP.indexOf('function dtWire('));
  /* What a day comes to is worked out in dtFacts and drawn in two places -
     a month of days, and a year of months - so the reading is checked where
     it lives rather than where it happens to be printed. */
  const facts = grab(APP, 'dtFacts');
  const dayrow = grab(APP, 'dtDayRow');
  check('there is a page for it, and a tab to reach it by',
    APP.indexOf('id="page-desktime"') > -1 && APP.indexOf('data-page="desktime"') > -1
    && APP.indexOf("if(currentPage === 'desktime') renderDeskTimePage();") > -1);
  check('it opens on the month the last reading came from',
    /function dtMonthNow\(\)[\s\S]{0,320}Object\.keys\(deskTime\)/.test(APP));
  check('the two readings of a day are shown side by side, both times and the hours',
    /Marked in<\/th><th>DeskTime in/.test(page)
    && /Marked out<\/th><th>DeskTime out/.test(page)
    && /Hours marked<\/th>[\s\S]{0,1200}DeskTime time<\/th>/.test(page));
  check('the figure DeskTime leads with is shown, and said to be the one it leads with',
    page.indexOf("class=\"dt-desk\"") > -1 && page.indexOf('seen.d') > -1
    && page.indexOf('the computer was actually in use') > -1);
  /* A row of dashes in the marked columns is not an accusation: it may be a
     Sunday, a day of leave, or somebody who simply does not punch. The record's
     own word for the day sits beside it so it can be read that way. */
  check('the record’s own word for the day is shown beside it',
    page.indexOf('The record says') > -1 && facts.indexOf('STATUS_LABEL[rec.st]') > -1
    && facts.indexOf('OV_CATS[ov.cat].label') > -1);
  check('and the hour they were due in, which is what late is measured from',
    page.indexOf('>Due in<') > -1 && /getShift\(name, day\)/.test(facts));
  /* Three durations, which are three different things. Productive time and
     idle time were a fourth and a fifth, and the office found them noise: what
     it reads a day by is how long somebody was here and how much of that the
     computer was in use. */
  /* Two figures and what they come to. DeskTime's own span from arriving to
     leaving was a third: it measures the same thing the record already
     measures, and worse - it is the machine's day, not the person's. */
  check('the day is measured by the record and by the computer, and nothing else',
    page.indexOf("Hours marked</th>'") > -1
    && page.indexOf("DeskTime time</th>'") > -1
    && page.indexOf('At work') === -1
    && page.indexOf('Productive') === -1 && page.indexOf('Idle') === -1);
  check('and the group above them counts them and the share they come to',
    /colspan="4">How long/.test(page)
    && page.indexOf('At the computer<i class="dt-vs">') > -1);
  /* The block of prose under the table is gone - it was four hundred words
     nobody read. What it said is kept on the headings it was about, where a
     reader meets it at the moment the column raises the question. */
  check('each is explained, on the heading it is about',
    page.indexOf('This record’s own day, in to out') > -1
    && page.indexOf('How long the computer was actually in use') > -1
    && page.indexOf('.dt-note') === -1);
  /* Fourteen columns are four questions. */
  check('the columns are grouped under what they answer',
    /The day[\s\S]{0,300}Arriving[\s\S]{0,220}Leaving[\s\S]{0,240}How long/.test(page));
  check('with a hairline between the groups, in the header and down the rows',
    /\.dt-table-cmp \.dt-sep\{ border-left:1px solid/.test(APP)
    && (page.match(/class="dt-sep"/g) || []).length >= 8);
  /* Two figures side by side make the reader do the division. The bar does it,
     and the eye finds the short ones without reading a number at all. */
  check('the share of the day spent at the computer is drawn as well as counted',
    /function dtUse\(work, desk\)/.test(APP) && /function dtUseBar\(pct\)/.test(APP)
    && dayrow.indexOf('dtUseBar(dtUse(dtBase(f), seen && seen.d))') > -1);
  check('it is the computer’s time as a share of the day it is set against',
    /Math\.round\(desk \/ work \* 100\)/.test(APP)
    && dayrow.indexOf('dtUseBar(dtUse(dtBase(f), seen && seen.d))') > -1);
  check('a day missing either figure has no share to show',
    /if\(!work \|\| !desk\) return null;/.test(APP));
  check('under half is picked out, and the bands are said in the stylesheet',
    /pct >= 75 \? 'hi' : \(pct >= 50 \? 'mid' : 'lo'\)/.test(APP)
    && /\.dt-use\.lo \.dt-use-bar > span\{ background:#C9594F/.test(APP));
  /* A day worked from home has no punches to measure, and read as a dash it
     looked like a day that counted for nothing - next to a share of the
     computer's time it could never be a share of. */
  check('a day with no punches is credited the shift the record credits it',
    facts.indexOf('var worked = workedMinutes(name, day);') > -1
    && facts.indexOf('markedMin = worked; credited = true;') > -1);
  check('and says it was credited rather than measured',
    dayrow.indexOf('class="dt-credited"') > -1
    && dayrow.indexOf('Credited to the shift') > -1);
  check('the figure comes from the same place the totals take it',
    /function workedMinutes\(emp, dateStr\)[\s\S]{0,2200}return owedMinutes\(emp, dateStr\);/.test(APP));
  /* Credited to the shift is now the last answer rather than the first: where
     DeskTime measured the day from home, the measurement is what it was
     worth, and the shift stands in only where nothing was seen. */
  check('but a day DeskTime measured is worth what it measured',
    /if\(ov\.cat === 'WFH'\)\{[\s\S]{0,80}wfhSeenMinutes\(emp, dateStr\)/.test(APP));
  check('and a day out on a visit is not asked of the computer at all',
    /A day out on a visit is a day away from the/.test(APP));
  check('which is the whole shift on a weekday and the Saturday policy on a Saturday',
    /* The window is wide enough for the approved-hours branch that now sits
       between the holiday check and this one: what is being pinned is that a
       Saturday still follows the policy, not how many lines precede it. */
    /function owedMinutes\(emp, dateStr\)[\s\S]{0,1200}sp\.mode === 'WFH'\)  return Math\.round\(\(sp\.hours\|\|0\) \* 60\)/.test(APP));
  check('a day nobody worked at all is still a dash',
    facts.indexOf('if(worked > 0)') > -1);

  /* The thing it must not become. */
  check('and the page says it is a question rather than a finding',
    page.indexOf('a question rather than a finding') > -1
    && page.indexOf('the keyboard to show for it') > -1);
  check('the week says its own share too',
    page.indexOf('dtUseBar(dtUse(wkBase, wkDesk))') > -1);

  /* A week is the unit the office counts in - hours owed, hours over - and the
     attendance record is read that way. Thirty rows with nothing between them
     is a wall to scan. */
  check('the days are grouped into weeks, as the record is',
    page.indexOf('class="dt-week"') > -1 && page.indexOf('Week of ') > -1);
  check('a week is bounded the same way the record bounds one',
    page.indexOf('mondayOf(day)') > -1);
  /* It used to close on drawing a Sunday, and Sunday is nobody's working day
     here, so there was almost never a Sunday row to close on: a month came out
     as one long week with a single total under it. */
  check('and closes where the next day belongs to another week, not on a Sunday',
    /if\(wkFrom && mon !== wkFrom\) closeWeek\(\);/.test(page) && !/dow === 0/.test(page));
  check('and the last week of a month is closed even though it ends mid-week',
    /closeWeek\(\);\s*$/m.test(page) || page.lastIndexOf('closeWeek();') > page.indexOf('days.forEach'));
  check('each week says what it came to, in the columns that measure it',
    /wkMarked \+= markedMin/.test(page) && /wkDesk \+= seen\.d/.test(page));
  /* A week of nothing but dates gets no total line - there is nothing to total
     - but it is still closed, or its block would run on into the next week and
     the grouping would stop meaning anything. */
  check('a week with nothing in it gets no total, but is still closed',
    page.indexOf('if(wkDays) rows +=') > -1
    && /var openWeek = function\(\)\{ rows \+= '<tbody class="dt-wk">'; wkOpen = true; \};/.test(page)
    && page.indexOf('if(!wkOpen) return;') > -1);
  check('and the table scrolls inside the page rather than widening it',
    page.indexOf('<div class="dt-scroll">') > -1 && /\.dt-scroll\{ overflow-x:auto/.test(APP));
  check('the difference is DeskTime measured from the marked time',
    /function dtGap\(marked, seen\)[\s\S]{0,260}return b - a;/.test(APP));
  check('and is said with a sign, so later and earlier cannot be confused',
    /mins > 0 \? '\+' : '(\\\\u2212|−)'/.test(APP));
  /* A day nothing knows about is not a row. The record counts as something
     that knows: a day from home has no punches and DeskTime may have seen
     nothing, but the record credits it a shift, so dropping the row dropped
     those hours off the month's own total too. */
  check('a day nothing at all knows about is left out',
    facts.indexOf('if(!seen && !markedIn && !hol && !ov && !rec.st) return null;') > -1);
  check('but a day the record speaks for is a row, punches or no punches',
    /var ov = getOverride\(name, day\);\r?\n    if\(!seen/.test(facts));
  /* A company holiday is the answer to “why is there nothing here” - and
     dropping the row dropped the answer. */
  check('the office being closed is one such thing worth saying',
    /var hol = getOfficialLeave\(day\);/.test(facts)
    && /if\(hol\) said = hol\.name/.test(facts)
    && /tr\.dt-hol td{ background:#F1EBFB/.test(APP));
  check('and it is picked out in the violet the attendance record files it under',
    /tr\.holiday-row \.date-col{background:#6E4BB8/.test(APP)
    && /tr\.dt-hol \.dt-day{ box-shadow:inset 3px 0 0 #6E4BB8/.test(APP));
  check('a day somebody worked through the closure says both things',
    /hol\.name \+ \(ov && OV_CATS\[ov\.cat\]/.test(facts));
  check('a day they are still working is said so rather than left blank',
    dayrow.indexOf("'still on'") > -1);
  check('two times that agree say so, rather than reading as an error',
    /if\(mins === 0\) return 'same';/.test(APP));
  /* Somebody at a computer with no mark against them at all is not a
     difference - there is nothing to take a difference from - so it is counted
     on its own rather than passed over. */
  check('a day at the computer with nothing marked is counted separately',
    page.indexOf('if(seen && !markedIn) unmarked++;') > -1
    && page.indexOf('at the computer with nothing marked') > -1);
  check('and the month says how many days the two records both know about',
    page.indexOf('both records know about') > -1);
  check('days far apart are picked out, by a measure said once',
    /var DT_GAP = 15;/.test(APP) && facts.indexOf('gIn > DT_GAP') > -1
    && /tr\.dt-off\{ background:#FFF7E8/.test(APP));
  /* The thing this must not become: a machine for accusing people. */
  check('the page says plainly what it is not, on the column that invites it',
    page.indexOf('which of them is right') > -1
    && page.indexOf('a question rather than a finding') > -1);
  check('and carries the count of days worth asking about beside each name',
    /function dtLateDays\(name, ym\)/.test(APP) && page.indexOf("' to look at'") > -1);
  check('nothing stored yet reads as nothing stored, not as nobody being here',
    page.indexOf('Nothing from DeskTime yet') > -1);
  /* It is kept and backed up like every other setting. */
  check('the two keys are loaded at startup',
    APP.indexOf('loadDeskTime, loadDeskTimeNames,') > -1);
  check('and go into the backup with the rest',
    /BACKUP_KEYS = \[[\s\S]{0,1000}'deskTime','deskTimeNames'/.test(APP));
  check('a stored day is only believed if it has an arrival on it',
    /function deskDay\(name, day\)[\s\S]{0,200}typeof v === 'object' && v\.i\)/.test(APP));
}

/* ---- reading a DeskTime export in ----
   The account owner's API key has not been given, so until it is the figures
   come the way the office can actually get them: DeskTime's own "Time at work"
   export, read off a file. Two things such a file cannot settle on its own -
   whose name is whose, and what an empty row means - and both are answered
   here rather than guessed at. */
{
  const api = (() => {
    const src = ['parseCSVText', 'findCol', 'dtCsvClock', 'dtCsvMins', 'dtReadExport']
      .map(n => grab(APP, n)).join('\n');
    return new Function(src + '\nreturn { read: dtReadExport, clock: dtCsvClock, mins: dtCsvMins };')();
  })();
  /* DeskTime's own header, verbatim from an export of this account. */
  const HEAD = 'Date,"User name",Email,Team,"Arrival time","Left time",'
    + '"Productive time (sum)","Unproductive time (sum)","Neutral time (sum)",'
    + '"Offline time","Private time (sum)","Idle time (sum)","Total DeskTime",'
    + '"Total time at work","Productivity %","Effectiveness %","Late (sum)",'
    + '"Extra hours before work (sum)","Extra hours after work (sum)"';
  const row = (d, who, i, o, desk, work) =>
    [d, '"' + who + '"', 'x@y.z', '"T"', i, o, '', '', '', '', '', '',
     desk, work, '', '', '', '', ''].join(',');
  const CSV = [HEAD,
    row('2026-10-01', 'Zafar', '9:39:29', '18:36:48', '8:22:43', '8:57:19'),
    row('2026-10-02', 'Zafar', '14:04:36', '15:22:57', '1:18:21', '1:18:21'),
    /* A day DeskTime tracked nothing: every figure on the row is empty. */
    row('2026-10-03', 'Zafar', '', '', '', ''),
    row('2026-10-01', 'Himanshu jain', '10:02:00', '19:00:00', '7:00:30', '8:58:00'),
    /* Somebody with the agent installed and nothing tracked all month. */
    row('2026-10-01', 'Nitish Kumar', '', '', '', '')].join('\n');

  const r = api.read(CSV, 'hw-2026-10.csv');
  check('an export is read as days, one per person per date',
    r.ok && r.rows.length === 3, r.ok ? r.rows.length : r.why);
  check('a clock is read as a clock, to the minute',
    api.clock('9:39:29') === '09:39' && api.clock('18:36:48') === '18:36',
    [api.clock('9:39:29'), api.clock('18:36:48')]);
  /* 8:22:43 is a length and 18:36:48 a time of day, and the two look alike. */
  check('and a length as minutes, rounding the half minute up',
    api.mins('8:22:43') === 503 && api.mins('1:18:21') === 78
    && api.mins('14:30:59') === 871,
    [api.mins('8:22:43'), api.mins('1:18:21'), api.mins('14:30:59')]);
  check('the two durations are kept apart: the span at work, and the time in use',
    r.rows[0].v.w === 537 && r.rows[0].v.d === 503, r.rows[0].v);
  /* The one that would quietly poison the page: a row with nothing on it is a
     day DeskTime tracked nothing, and written in as nought it would draw a bar
     saying none of the day was spent at the computer. */
  check('a row with no arrival is left out, not stored as a day of nothing',
    r.skipped === 2 && !r.rows.some(x => x.day === '2026-10-03'), r.skipped);
  check('and a name with no tracked day at all is not a name to be asked about',
    !('Nitish Kumar' in r.people) && r.people['Zafar'] === 2, r.people);
  check('the file says what stretch it covers, which is what the panel leads with',
    r.from === '2026-10-01' && r.to === '2026-10-02', [r.from, r.to]);
  /* The wrong file is the likeliest mishap, and it must change nothing. */
  check('a file that is not a DeskTime export is refused, by name',
    (() => { const bad = api.read('a,b,c\n1,2,3', 'x.csv');
      return !bad.ok && /Time at work/.test(bad.why); })());
  check('and an export with rows but no arrival on any of them says so',
    (() => { const none = api.read([HEAD,
        row('2026-10-01', 'Zafar', '', '', '', '')].join('\n'), 'x.csv');
      return !none.ok && /not one of them has an arrival/.test(none.why); })());

  /* Names. DeskTime says Karan where the record says karan Ahuja, and a name
     settled once is remembered, so the next file needs no asking. */
  check('a name the record already knows needs no asking',
    /function dtRecName\(raw\)[\s\S]{0,400}deskTimeNames\[k\]/.test(APP));
  check('one it does not is guessed at for the panel, never acted on',
    /function dtGuessName\(raw\)/.test(APP)
    && APP.indexOf('Leave this one out') > -1);
  check('what the office settles is remembered against the DeskTime name',
    /deskTimeNames\[raw\] = to; mapped\+\+;/.test(APP));
  check('and saved on its own, so a name stays settled even if the figures do not',
    /\(mapped \? saveDeskTimeNames\(\) : Promise\.resolve\(\)\)/.test(APP));
  check('a name left unmapped is left out and said so, not silently dropped',
    APP.indexOf("'Left out: '") > -1
    && /if\(!who\){ left\[r\.who\] = true; return; }/.test(APP));
  /* Nothing is written until the office has seen what the file said. */
  check('the file is read into a panel first and written only on a press',
    /var DT_IMP = null;/.test(APP) && /if\(go\) go\.onclick = dtImportWrite;/.test(APP));
  check('the button is the office’s, not everybody’s',
    /\+ \(canEdit\(\)[\s\S]{0,200}id="dtImpBtn/.test(APP));
  check('and takes a csv and nothing else',
    APP.indexOf('accept=".csv,text/csv"') > -1);
  /* A year does not come in one file: DeskTime refuses the range, so it comes
     as twelve. Twelve presses and twelve panels would be the obvious way and
     the wrong one. */
  check('the picker takes several files at once',
    APP.indexOf('multiple ') > -1
    && /function dtImportFiles\(list\)/.test(APP)
    && /dtImportFiles\(file\.files\)/.test(APP));
  check('and they are read as one stretch, not one panel each',
    /Promise\.all\(files\.map\(one\)\)/.test(APP));
  /* The same month exported twice is the ordinary case, not an error: the
     later file is the corrected one. */
  check('a day two files both carry is kept once, the later file winning',
    /if\(seen\[k\] === undefined\){ seen\[k\] = rows\.length; rows\.push\(x\); }/.test(APP)
    && /else rows\[seen\[k\]\] = x;/.test(APP));
  check('a file in the pile that cannot be read is named rather than passed over',
    APP.indexOf('could not be read and nothing from ') > -1);
  /* After it is in, the page is redrawn on the month the file ended in rather
     than the one that happened to be open. */
  check('the page comes back on what was just read in',
    /DT_IMP = null;[\s\S]{0,80}DT_MONTH = null;[\s\S]{0,80}renderDeskTimePage\(\);/.test(APP));
}

/* ---- the two doors onto DeskTime, neither of them ours to draw ----
   What this record can say is how far apart the two readings of a day are. What
   it cannot say is what the hours went to, and it cannot show a screenshot
   either: both live behind DeskTime's own sign-in. A frame with a broken
   picture in it would be worse than a door, and a door at least opens on the
   right day - and, where the number is known, on the right person. */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('),
                         APP.indexOf('function dtWire('));
  const link = grab(APP, 'dtShotLink');
  /* The address is built in dtDayHref now, so the door is the two of them
     together - which is also the check that they are still wired up. */
  const dayl = grab(APP, 'dtDayHref') + grab(APP, 'dtDayLink');
  const dayrow = grab(APP, 'dtDayRow');
  check('there is a column for what DeskTime has on the day',
    page.indexOf('>On DeskTime<') > -1 && page.indexOf('What it saw') > -1);
  check('one door is that person\u2019s own DeskTime day, which is the page with the hours on it',
    /app\/employee\/' \+ encodeURIComponent\(id\) \+ '\/' \+ day/.test(dayl)
    && dayl.indexOf('>Day \u203a</a>') > -1);
  check('and the other is the day\u2019s screenshots',
    /desktime\.com\/app\/screenshots\/' \+ shotEsc\(day\)/.test(link)
    && link.indexOf('>Shots \u203a</a>') > -1);
  /* DeskTime never puts its own number in an export, so it is kept here. */
  check('the number DeskTime files a person under is kept, and backed up',
    /var deskTimeIds = \{\};/.test(APP)
    && /function loadDeskTimeIds\(\)/.test(APP)
    && /'deskTime','deskTimeNames','deskTimeIds',/.test(APP));
  /* A person with no number stored is not a broken link: the day's list of
     everybody is one press from the same place. */
  check('a person with no number still gets a working door',
    /app\/team-members\/' \+ day/.test(dayl)
    && dayl.indexOf('has no DeskTime number stored here yet') > -1);
  check('in a tab of its own, with nothing of this page handed over',
    link.indexOf('target="_blank" rel="noopener noreferrer"') > -1
    && dayl.indexOf('target="_blank" rel="noopener noreferrer"') > -1);
  check('it names whose day to look at, the page not taking a name',
    /shotEsc\(dispName\(name\)\)/.test(link) && /shotEsc\(dispName\(name\)\)/.test(dayl));
  /* The day is always worth opening. Screenshots are not: DeskTime takes none
     on a day it tracked nothing, and a link to an empty page is a wasted press. */
  check('the day opens on every row, the screenshots only where there are any',
    /\+ dtDayLink\(day, name\)/.test(dayrow)
    && /seen \? \('<i class="dt-shotsep">/.test(dayrow));
  check('and the page says plainly why neither picture is here',
    page.indexOf('so neither can be drawn here') > -1);
}

/* ---- the week as a block, and the two things a reader can put away ---- */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('),
                         APP.indexOf('function dtWire('));
  const wire = APP.slice(APP.indexOf('function dtWire('), APP.indexOf('var WLOG_DAY'));
  check('a week is drawn as a block, with a hairline round it',
    page.indexOf('rows += \'<tbody class="dt-wk">\'') > -1
    && /tbody\.dt-wk\{ border:1px solid/.test(APP));
  check('and air between it and the next',
    page.indexOf('dt-wkgap') > -1 && /tbody\.dt-wkgap td\{ height:4px/.test(APP));
  /* Put away, not thrown away: the block stays drawn, the total stops. */
  check('the week totals can be put away without losing the grouping',
    /\.dt-noweeks \.dt-table-cmp tr\.dt-week\{ display:none; \}/.test(APP)
    && page.indexOf('id="dtWeekChk"') > -1);
  check('and the month\u2019s own line is a second thing to ask for',
    page.indexOf('id="dtMonthChk"') > -1
    && /\.dt-nomonth \.dt-table-cmp tbody\.dt-mth\{ display:none; \}/.test(APP));
  /* Neither redraws the month: the rows are the same rows either way, and a
     redraw would lose where the reader was. */
  check('both are a class on the wrapper rather than a redraw',
    /function dtWrapClass\(\)\{/.test(APP)
    && wire.indexOf('box.className = dtWrapClass();') > -1
    && !/dtWeekChk[\s\S]{0,320}renderDeskTimePage\(\);/.test(wire));
  check('and each is remembered in this browser, being one reader\u2019s own',
    /localStorage\.setItem\('hw\.dt\.weeks'/.test(APP)
    && /localStorage\.setItem\('hw\.dt\.month'/.test(APP)
    && /function dtPref\(key, dflt\)\{/.test(APP));
  check('the month total is off until it is asked for, the week totals on',
    /var DT_WEEKS = dtPref\('weeks', true\);/.test(APP)
    && /var DT_MONTHSUM = dtPref\('month', false\);/.test(APP));
}

/* ---- the year, a month to a row ----
   A month answers "what happened on the eighth". A year answers "which months
   were thin", and that is twelve rows rather than three hundred. */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('),
                         APP.indexOf('function dtWire('));
  const wire = APP.slice(APP.indexOf('function dtWire('), APP.indexOf('var WLOG_DAY'));
  const body = grab(APP, 'dtYearBody');
  const tally = grab(APP, 'dtTally');
  const span = grab(APP, 'dtSpanRow');
  check('the page can be read a year at a time',
    /var DT_SCALE = 'month';/.test(APP) && page.indexOf('id="dtScale"') > -1);
  check('and the picker then steps years, not months',
    /if\(DT_SCALE === 'year'\)\{[\s\S]{0,200}DT_YEAR = String/.test(wire));
  check('a month with nothing in it is left out, not drawn as twelve dashes',
    /if\(!t\.days\) continue;/.test(body));
  check('and the year\u2019s own line closes it',
    /'All of ' \+ year/.test(body) && body.indexOf('tbody class="dt-yr"') > -1);
  /* A sum of clock times means nothing; a sum of durations is the figure. */
  check('arriving and leaving are averaged, how long is added up',
    /t\.marked \+= f\.markedMin/.test(tally)
    && /t\.inSum \+= mi/.test(tally)
    && /function dtAvg\(sum, n\)\{ return n \? \(sum \/ n\) : null; \}/.test(APP));
  /* Averaging a gap over days that had no gap would flatter it. */
  check('a difference is averaged only over days both records knew about',
    /if\(f\.gIn !== null\)\{ t\.both\+\+; t\.gInN\+\+; t\.gInSum \+= f\.gIn; \}/.test(tally));
  check('the year reads the same columns as the month, which is the point',
    /dt-usecell[\s\S]{0,140}dtUseBar\(dtUse\(t\.base, t\.desk\)\)/.test(span)
    && /Arriving'[\s\S]{0,90}on average/.test(page));
  check('and the count beside a name follows the scale it is shown at',
    /year \? dtLateYear\(e\.name, yr\) : dtLateDays\(e\.name, ym\)/.test(page));
  /* The week and month controls belong to a month view; in a year view they
     would point at rows that are not there. */
  check('the month\u2019s own controls are not offered in the year view',
    page.indexOf('+ (year ? \'\' : (\'<label class="dt-chk"') > -1);
}

/* ---- opening a month from the year ----
   Twelve rows is the whole point of the year view, until one of them raises a
   question - and then the answer is that month's days, under the row that
   prompted it rather than a page away. */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('),
                         APP.indexOf('function dtWire('));
  const wire = APP.slice(APP.indexOf('function dtWire('), APP.indexOf('var WLOG_DAY'));
  const body = grab(APP, 'dtYearBody');
  check('a month in the year view can be opened and closed',
    /var DT_OPEN = \{\};/.test(APP) && body.indexOf('data-dt-open="') > -1);
  check('the turn says which way it goes',
    /open \? '\u25be' : '\u25b8'/.test(body)
    && /open \? 'Close this month' : 'Open this month/.test(body));
  check('and its days are drawn under it, by the same builder a month uses',
    /if\(open\)\{[\s\S]{0,260}dtDayRow\(DT_WHO, day, f, 'dt-sub'\)/.test(body));
  check('set in from the month they belong to, so twelve rows still read as twelve',
    /tr\.dt-sub \.dt-day\{ padding-left:26px/.test(APP));
  /* The row is the handle, not a six-pixel chevron - but a link inside it is
     still a link. */
  check('the whole row opens it, except where the press was on a door',
    /tr\.onclick = function\(e\)\{/.test(wire)
    && wire.indexOf("e.target.closest('a')") > -1
    && /tr\.dt-mrow\{ cursor:pointer; \}/.test(APP));
  check('more than one month can be open at once',
    /if\(DT_OPEN\[k\]\) delete DT_OPEN\[k\]; else DT_OPEN\[k\] = true;/.test(wire));
  /* What was open belonged to the year that was on the page. */
  check('another year starts closed, and so does coming back to months',
    /DT_OPEN = \{\};                  \/\/ another year/.test(wire)
    && /DT_YEAR = ym\.slice\(0, 4\);\s*\}\s*DT_OPEN = \{\};/.test(wire));
}

/* ---- Sunday ----
   Nobody's working day here. A Sunday only ever has a row because somebody
   opened a laptop on one, and then it sits in the middle of a week with no
   shift to measure against and a share of the computer's time that is a share
   of nothing. */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('),
                         APP.indexOf('function dtWire('));
  const wire = APP.slice(APP.indexOf('function dtWire('), APP.indexOf('var WLOG_DAY'));
  const shown = grab(APP, 'dtDaysShown');
  check('Sundays can be hidden, and are by default',
    /var DT_NOSUN = dtPref\('nosun', true\);/.test(APP)
    && page.indexOf('id="dtSunChk"') > -1);
  check('at either distance, a year of months being counted the same way',
    !/\(year \? '' : \([\s\S]{0,400}dtSunChk/.test(page));
  check('the filter is one function, so nothing reads a different set of days',
    /return DT_NOSUN \? d\.filter\(function\(x\)\{ return !dtIsSunday\(x\); \}\) : d;/.test(shown)
    && page.indexOf('var days = dtDaysShown(ym);') > -1
    && /dtTally\(DT_WHO, dtDaysShown\(ym\)\)/.test(APP)
    && /dtDaysShown\(ym\)\.forEach/.test(APP));
  /* The thing that would make it a lie: a row taken off the page but left in
     the figure above it. */
  check('a hidden Sunday is out of the totals too, so the column adds up',
    /su\.onchange = function\(\)\{[\s\S]{0,220}renderDeskTimePage\(\);/.test(wire)
    && page.indexOf('Out of the rows and ') > -1
    && page.indexOf('out of the figures both') > -1);
  check('and the count beside a name counts the same days',
    /function dtLateDays\(name, ym\)\{[\s\S]{0,120}dtDaysShown\(ym\)\.forEach/.test(APP));
  check('it is remembered in this browser, like the others',
    /localStorage\.setItem\('hw\.dt\.nosun'/.test(APP));
}

/* ---- the month keeps its dates ----
   A month that stopped at today read as a month that ended there: the thirtieth
   and the thirty-first were simply not on it, and a reader looking for a date
   could not tell a day with nothing on it from a day the page had not reached. */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('),
                         APP.indexOf('function dtWire('));
  const days = grab(APP, 'dtDays');
  const blank = grab(APP, 'dtBlankRow');
  check('every day of the month is a day, the ones still ahead included',
    !/if\(iso > todayISO_full\) break;/.test(days)
    && /for\(var d = 1; d <= last; d\+\+\) out\.push/.test(days));
  check('a date with nothing against it is drawn quietly rather than dropped',
    /class="dt-none"/.test(blank) && /tr\.dt-none td\{ color:var\(--ink-soft\)/.test(APP));
  check('and a day still ahead says so, rather than reading as a day with nothing on it',
    /day > todayISO_full \? 'not yet' : '\u2014'/.test(blank));
  /* It is a date, not a reading: nothing it does should move a figure. */
  check('it goes into no total and makes no month look fuller',
    /if\(!f\)\{ rows \+= dtBlankRow\(day\); return; \}/.test(page));
  /* The week boundary is read off the day before anything is drawn, so a date
     with nothing against it lands in its own week like any other. */
  check('but it belongs to its week, so the blocks still hold the month',
    /var mon = mondayOf\(day\);[\s\S]{0,8}if\(wkFrom && mon !== wkFrom\) closeWeek\(\);[\s\S]{0,8}if\(!wkFrom\){ openWeek\(\); wkFrom = mon; }[\s\S]{0,8}var f = dtFacts/.test(page));
  check('and a month opened from the year keeps its dates the same way',
    /rows \+= f \? dtDayRow\(DT_WHO, day, f, 'dt-sub'\) : dtBlankRow\(day\);/.test(APP));
}

/* ---- more computer than day ----
   The share was capped at a hundred, and a hundred is not the top of this. A day
   from home is credited nine hours whatever happens on it, and the computer can
   be in use for longer; reading that back as "100%" hid the one thing worth
   knowing about such a day. */
{
  const use = grab(APP, 'dtUse');
  const bar = grab(APP, 'dtUseBar');
  check('a day with more computer in it than the record credits says so',
    !/Math\.min\(100, Math\.round/.test(use)
    && /return Math\.max\(0, Math\.round\(desk \/ work \* 100\)\);/.test(use));
  check('the bar can only be full, so the number carries the rest',
    /var fill = Math\.min\(100, pct\);/.test(bar)
    && /width:' \+ fill \+ '%/.test(bar)
    && /<b>' \+ pct \+ '%<\/b>/.test(bar));
  /* Every bar is the same object at the same length; only the filled part of
     it changes. The track used to be so pale that the unfilled remainder was
     invisible, so a bar at a quarter and a bar at the whole read as two bars of
     different widths rather than two readings of one measure. And a rounded
     fill on a seven-pixel bar is mostly cap at low readings and mostly body at
     high ones, which made them look different heights too. */
  check('the track is visible, so a part-filled bar is still a whole bar',
    /\.dt-use-bar\{[\s\S]{0,140}width:46px;[\s\S]{0,80}background:#C3CEDE/.test(APP));
  check('and the fill is square, the corners being the track’s to turn',
    /\.dt-use-bar > span\{ display:block; height:100%; border-radius:0;/.test(APP));
  check('and it is a band of its own, green rather than a warning',
    /pct > 100 \? 'over'/.test(bar)
    && /\.dt-use\.over \.dt-use-bar > span\{ background:#2E7D5B; \}/.test(APP));
  check('which says what it means, since a share over the whole needs saying',
    /longer than the day '/.test(bar) && /this record credits/.test(bar));
}

/* ---- the time actually inside ----
   Hours marked is the first punch to the last, and it counts an afternoon spent
   out of the building as time at work. The card reader knows better: every
   departure and every return is a punch. For somebody in and out all day the
   two figures are hours apart, and which of them the computer's time should be
   a share of depends on the job - so it is asked rather than assumed. */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('),
                         APP.indexOf('function dtWire('));
  const wire = APP.slice(APP.indexOf('function dtWire('), APP.indexOf('var WLOG_DAY'));
  const facts = grab(APP, 'dtFacts');
  const dayrow = grab(APP, 'dtDayRow');
  const inside = grab(APP, 'dtInside');
  const api = new Function(grab(APP, 'toMin') + '\n' + inside + '\nreturn dtInside;')();

  check('there is a column for the time actually inside',
    page.indexOf("'Total in time</th>'") > -1
    && page.indexOf('less whatever was spent out of the building') > -1);
  /* The arithmetic, against punches of the shape this office's reader writes. */
  check('a day never left is the whole day',
    api('09:00 18:00') === 540);
  check('a trip out is taken off',
    api('09:00 13:00 14:00 18:00') === 480);
  check('and so is every trip, not only the first',
    api('09:00:in(IN) 11:00:out(OUT) 11:20:in(IN) 13:00:out(OUT) 14:00:in(IN) 18:00:out(OUT)') === 460);
  check('the labels are believed where the reader writes them',
    api('09:00(in) 13:00(out) 14:00(in) 18:00(out)') === 480);
  check('tapping twice on the way in is one arrival',
    api('09:00(in) 09:02(in) 18:00(out)') === 540);
  check('a shift across midnight is a shift, not a negative day',
    api('22:00 06:00') === 480);
  check('one punch measures nothing',
    api('09:00') === null && api('') === null);
  /* The record worked this out at import and the rest of the page uses that
     figure; two versions of it would be one answer too many. */
  check('the record\u2019s own duration is preferred, the punches being the fallback',
    /var insideMin = rec\.dur \? toMin\(rec\.dur\) : null;/.test(facts)
    && /insideMin = dtInside\(rec\.praw\);/.test(facts));
  /* A day from home carries a duration of 0:00 on the record - no punches, so
     nothing measured - and nought is not nothing. Read as a figure it put 0:00
     against a nine-hour day, and a month of working from home came out with
     forty-four hours inside against a hundred and seventy-eight marked. */
  check('a credited day takes the credit, a stored nought not being a measurement',
    /if\(credited \|\| insideMin === null \|\| isNaN\(insideMin\) \|\| insideMin === 0\){/.test(facts)
    && /insideMin = markedMin;/.test(facts));
  /* A Saturday is an assignment, not a measurement. The hours typed against one
     were being read off DeskTime and typed back in, which made the share come
     out at a hundred per cent every Saturday by construction - the same number
     on both sides of the division. */
  check('a Saturday is credited the hours it is assigned, not the hours typed on it',
    /new Date\(day \+ 'T00:00:00'\)\.getDay\(\) === 6/.test(facts)
    && /var owed = owedMinutes\(name, day\);/.test(facts)
    && /if\(owed > 0\) worked = owed;/.test(facts));
  /* Two figures for one day, and the bar beside them is a share of one of
     them. The one it is not steps back - still there to be read, but the eye
     is not asked to work out which of the two the percentage came from. */
  check('the figure the share is not of steps back, whichever that is',
    /\.dt-vs-marked \.dt-table-cmp \.dt-in\{ color:#AEB8C7/.test(APP)
    && /\.dt-vs-inside \.dt-table-cmp \.dt-mk\{ color:#AEB8C7/.test(APP));
  check('and the wrapper says which, so no row has to be asked',
    /\+ \(DT_BASE === 'inside' \? ' dt-vs-inside' : ' dt-vs-marked'\);/.test(APP)
    && /<td class="dt-sep dt-mk">/.test(dayrow));

  /* Which figure the share is of. */
  check('the reader chooses what the computer\u2019s time is measured against',
    page.indexOf('id="dtBaseSel"') > -1
    && page.indexOf('Against hours marked') > -1
    && page.indexOf('Against total in time') > -1);
  check('and the column header says which, so a screenshot of it is not ambiguous',
    /At the computer<i class="dt-vs">vs '/.test(page));
  check('the choice is one function, so a day, a week, a month and a year agree',
    /function dtBase\(f\)\{/.test(APP)
    && /dtUseBar\(dtUse\(dtBase\(f\), seen && seen\.d\)\)/.test(dayrow)
    && page.indexOf('dtUseBar(dtUse(wkBase, wkDesk))') > -1
    && page.indexOf('dtUseBar(dtUse(moBase, moDesk))') > -1
    && /dtUseBar\(dtUse\(t\.base, t\.desk\)\)/.test(grab(APP, 'dtSpanRow')));
  /* A day from home has no inside time to take, and dropping it would empty the
     column for everybody who works from home. */
  check('a day with nothing to take falls back rather than going blank',
    /if\(DT_BASE === 'inside'\) return \(f\.insideMin === null \? f\.markedMin : f\.insideMin\);/.test(APP));
  check('it changes the figures, so it redraws rather than repaints',
    /bs\.onchange = function\(\)\{[\s\S]{0,200}renderDeskTimePage\(\);/.test(wire));
  check('and is remembered in this browser, like the rest',
    /localStorage\.setItem\('hw\.dt\.base', DT_BASE\);/.test(APP));
}

/* ---- letting DeskTime send it by itself ----
   Exporting, waiting, downloading and reading in is four steps for a figure
   that changes every day. The nightly pull was built and never reachable:
   there was nowhere to put the key it needs. */
{
  const page = APP.slice(APP.indexOf('function renderDeskTimePage('),
                         APP.indexOf('function dtWire('));
  const wire = APP.slice(APP.indexOf('function dtWire('), APP.indexOf('var WLOG_DAY'));
  /* The key is set once and never again, which is what a setting is. It sat on
     the DeskTime page as a panel that opened over the figures, where the one
     thing anybody wants is the figures. */
  check('the key lives with the settings, not over the figures',
    APP.indexOf('id="dtKeyInput"') > -1
    && APP.indexOf('viewOptsDropdown') > -1
    && APP.indexOf('id="dtKeyBox"') === -1);
  check('and the page keeps one button, which brings the figures up to date',
    page.indexOf('id="dtPullBtn"') > -1 && page.indexOf('id="dtAutoBtn"') === -1
    && /\/api\/desktime\/pull/.test(wire));
  /* A key is a key: the box says one is on file, never what it is. */
  check('it is written and never read back out to be looked at',
    /storage\.set\('deskTimeKey', v, true\)/.test(APP)
    && /dk\.placeholder = on \? 'on file' : 'not set';/.test(APP)
    && /id="dtKeyInput" autocomplete="off"/.test(APP));
  check('only the office can set it, and employees cannot read it',
    !/EMPLOYEE_WRITABLE = \[[^\]]*deskTimeKey/.test(SRV)
    && !/EMP_READABLE = \[[^\]]*deskTimeKey/.test(SRV));
  check('what comes back is drawn without a reload',
    /loadDeskTime\(\)\.then\(function\(\){ DT_MONTH = null; renderDeskTimePage\(\); }\)/.test(wire));
  check('and a refused key says which of the ways it failed',
    /no_key/.test(wire) && /desktime_said/.test(wire) && /unreachable/.test(wire));
  /* Every few minutes, not once a night: the figures are worth having while
     the day is still running. */
  check('the pull runs on the same clock as everything else, not nightly',
    /const DAILY_CHECK_MS = 5 \* 60 \* 1000;/.test(SRV)
    && /await pullDeskTime\(org\.id, day\);/.test(SRV));
  /* The import stays: the way in without a key, and the way to reach a stretch
     of days the running pull does not cover. */
  check('reading an export in is still there beside it',
    page.indexOf('id="dtImpBtn"') > -1);
}

/* ---- the hours a day from home is shown as having ----
   A day from home has no punches. Unless somebody typed hours against it the
   cell read "WFH" and nothing more - a fortnight of them in a row looking
   like a fortnight that counted for nothing. DeskTime was watching those days
   as well, and its figure is a measurement where the Saturday fallback was an
   assumption. Read, never written: nothing typed is overwritten and no month
   that has been paid is disturbed. */
{
  const ctx = { console, Math, Date, deskTime: {}, satPolicy: {},
                getShift: () => '9:30-6:30',
                SAT_DEFAULT: { mode: 'WFH', hours: 4 } };
  vm.createContext(ctx);
  ['pad2', 'fmtMin', 'toMin', 'parseShift', 'getSatPolicy', 'deskSeenMinutes', 'deskSeen', 'deskDayAdd', 'deskRow', 'deskStartsAtMidnight', 'deskRunsToMidnight', 'fmtMin', 'wfhSeenMinutes', 'wfhCellDuration'].forEach(n => vm.runInContext(grab(APP, n), ctx));
  const WEEKDAY = '2026-10-28';        // a Wednesday
  const SAT = '2026-10-31';
  const say = (day, ov, seen, pol) => {
    ctx.deskTime = seen ? { ['Zafar Khan|' + day]: seen } : {};
    ctx.satPolicy = pol || {};
    return ctx.wfhCellDuration('Zafar Khan', day, ov);
  };

  check('a weekday from home shows what the computer was in use for',
    say(WEEKDAY, { cat: 'WFH' }, { i: '09:30', o: '18:30', d: 521 }) === '8:41',
    say(WEEKDAY, { cat: 'WFH' }, { i: '09:30', o: '18:30', d: 521 }));
  /* The arrival is what a day from home most often has nothing of. */
  check('and does so even where DeskTime logged no arrival',
    say(WEEKDAY, { cat: 'WFH' }, { i: '', o: '', d: 317 }) === '5:17');
  check('hours somebody actually typed still win',
    say(WEEKDAY, { cat: 'WFH', duration: '6:00' }, { i: '09:30', o: '18:30', d: 521 }) === '6:00');
  check('a day the computer saw nothing on still says nothing',
    say(WEEKDAY, { cat: 'WFH' }, { i: '09:30', o: '09:30', d: 0 }) === '');
  check('nor does it invent one where DeskTime has no record at all',
    say(WEEKDAY, { cat: 'WFH' }, null) === '');

  /* A measurement beats the assignment it used to fall back on. */
  check('a Saturday shows what was worked, not the four hours it is owed',
    say(SAT, { cat: 'WFH' }, { i: '10:00', o: '14:30', d: 188 }) === '3:08');
  check('and falls back to the Saturday assignment when nothing was seen',
    say(SAT, { cat: 'WFH' }, null) === '4:00');

  /* Only days from home: leave is leave, and a visit credits the whole day. */
  check('a day of leave is not given the computer\u2019s hours',
    say(WEEKDAY, { cat: 'LEAVE', detail: 'CL' }, { i: '09:30', o: '18:30', d: 521 }) === '');
  check('nor is a day out on a visit',
    say(WEEKDAY, { cat: 'VISIT', detail: 'Factory' }, { i: '09:30', o: '18:30', d: 521 }) === '');

  /* The grid and the sheet it exports read the same function, so a figure on
     the screen is the figure in the file. */
  check('the grid and the exported sheet both ask it',
    APP.split('wfhCellDuration(').length === 4);
  /* The figure is about somebody's own working time; it should not be a thing
     the office can see about them and they cannot see about themselves. */
  check('and an employee is served their own rows of it',
    /'dailyTasks', 'deskTime', 'deskWork'\];  \/\/ "Name\|date"/.test(SRV));
  check('reading only - the pull is the only thing that writes it',
    !/EMPLOYEE_WRITABLE = \[[^\]]*deskTime/.test(SRV));
}

/* ---- Saturday, which nobody was there to mark ----
   Saturday is a four-hour day worked from home, so there are no punches and
   the day arrives blank: somebody has to go through and mark nine people's
   Saturdays by hand, every week. DeskTime was watching all along - if it saw
   the machine in use, the person was working.

   This writes attendance, which makes what it refuses to touch the more
   important half. Everything below is the function actually running. */
{
  const SAT = '2026-10-31';          // a Saturday
  const WEEKDAY = '2026-10-30';
  /* A stand-in for the one connection it takes out, which remembers what it
     was told to do with it: the rows it was given back, what it wrote, and
     whether the transaction was seen through or abandoned. */
  let wrote = null, sql = [];
  const client = {
    query: async (q, args) => {
      sql.push(String(q).trim().split(NLRE)[0]);
      if (/^INSERT INTO kv/.test(String(q).trim())) { wrote = args && args[1]; return { rows: [] }; }
      if (/key = 'satPolicy'/.test(q)) return { rows: [{ value: ctx.__kv.satPolicy }] };
      if (/key = 'overrides'/.test(q)) return { rows: [{ value: ctx.__kv.overrides }] };
      return { rows: [] };
    },
    release: () => {},
  };
  const NLRE = /\r?\n/;
  const ctx = {
    parseJson: t => { try { return JSON.parse(t); } catch (e) { return undefined; } },
    lockedMonthsOf: async () => ctx.__locked,
    pool: { connect: async () => client },
    NLRE,
    Date, JSON, Object, Math, String, console,
  };
  vm.createContext(ctx);
  /* grab() finds the body from 'function', so the async comes back on here. */
  vm.runInContext('async ' + grab(SRV, 'markSaturdayFromDeskTime'), ctx);

  /* day, what DeskTime saw, each person's Saturday, what is already marked */
  const run = async (day, desk, satPolicy, overrides, locked) => {
    wrote = null; sql = [];
    ctx.__kv = { satPolicy: JSON.stringify(satPolicy || {}),
                 overrides: JSON.stringify(overrides || {}) };
    ctx.__locked = locked || {};
    const n = await ctx.markSaturdayFromDeskTime(1, day, desk);
    return { n, out: wrote ? JSON.parse(wrote) : null, sql };
  };
  const saw = (name, day, i, o, d) => ({ [name + '|' + day]: { i, o, d } });

  (async () => {
    let r = await run(SAT, saw('Aman Chandra', SAT, '10:00', '14:30', 207));
    check('a Saturday nobody marked becomes a day worked from home',
      r.n === 1 && r.out['Aman Chandra|' + SAT].cat === 'WFH', r.out);
    check('carrying the time the computer was actually in use',
      r.out['Aman Chandra|' + SAT].duration === '3:27', r.out['Aman Chandra|' + SAT]);
    check('and signed, so it can tell its own work from anybody else\u2019s',
      r.out['Aman Chandra|' + SAT].by === 'desktime');
    /* Four hours is what the day is owed; three and a half is what was worked.
       Writing the worked figure as the assignment would make every Saturday
       read 100% against itself, which is how this went wrong once before. */
    check('what the day is owed is left to the Saturday assignment',
      !/owed/.test(grab(SRV, 'markSaturdayFromDeskTime')));

    r = await run(SAT, saw('Aman Chandra', SAT, '10:00', '14:05', 245));
    check('four hours and five minutes reads as 4:05, not 4:5',
      r.out['Aman Chandra|' + SAT].duration === '4:05', r.out['Aman Chandra|' + SAT]);

    /* the refusals */
    r = await run(WEEKDAY, saw('Aman Chandra', WEEKDAY, '09:00', '18:00', 400));
    check('a weekday is not a Saturday and is left alone', r.n === 0 && r.out === null, r.n);

    r = await run(SAT, saw('karan Ahuja', SAT, '10:00', '14:00', 200),
                  { 'karan Ahuja': { mode: 'OFF', hours: 4 } });
    check('somebody whose Saturday is off is left alone', r.n === 0, r.n);

    r = await run(SAT, saw('Aman Chandra', SAT, '10:00', '14:00', 200), {},
                  { ['Aman Chandra|' + SAT]: { cat: 'LEAVE', detail: 'CL', by: 'office' } });
    check('a day the office marked is not written over', r.n === 0, r.n);

    r = await run(SAT, saw('Aman Chandra', SAT, '10:00', '14:00', 200), {},
                  { ['Aman Chandra|' + SAT]: { cat: 'VISIT', detail: 'Factory', by: 'self' } });
    check('nor a day the person marked themselves', r.n === 0, r.n);

    r = await run(SAT, saw('Aman Chandra', SAT, '', '', 0));
    check('a Saturday the computer saw nothing on stays blank', r.n === 0, r.n);

    /* Its own earlier mark is its to keep up to date, so the figure grows
       through the morning instead of freezing at the first pull. */
    r = await run(SAT, saw('Aman Chandra', SAT, '10:00', '15:00', 260), {},
                  { ['Aman Chandra|' + SAT]: { cat: 'WFH', duration: '3:27', by: 'desktime' } });
    check('its own mark is brought up to date as the day goes on',
      r.n === 1 && r.out['Aman Chandra|' + SAT].duration === '4:20', r.out);

    r = await run(SAT, saw('Aman Chandra', SAT, '10:00', '15:00', 260), {},
                  { ['Aman Chandra|' + SAT]: { cat: 'WFH', duration: '4:20', by: 'desktime' } });
    check('and left alone when it already says exactly that', r.n === 0, r.n);

    /* A month payroll has closed has been paid against. The pull reaches back
       over old days whenever somebody asks it to, and it must not reopen one. */
    r = await run(SAT, saw('Aman Chandra', SAT, '10:00', '14:30', 207), {}, {},
                  { '2026-10': true });
    check('a month payroll has closed is not reopened',
      r.n === 0 && r.out === null && r.sql.indexOf('ROLLBACK') > -1, r.sql);

    /* Every override is one stored value, so writing one day means putting
       all of them back. Two pulls at once would each write what they read. */
    r = await run(SAT, saw('Aman Chandra', SAT, '10:00', '14:30', 207));
    check('it reads them under a lock, so two pulls at once cannot undo each other',
      /FOR UPDATE/.test(r.sql.join(' ')) && r.sql[0] === 'BEGIN'
      && r.sql[r.sql.length - 1] === 'COMMIT', r.sql);
    check('and a Saturday it decides against is left without a transaction behind it',
      (await run(WEEKDAY, saw('X', WEEKDAY, '09:00', '18:00', 400))).sql.length === 0);

    /* Nobody asked for it: it rides along with the pull that is already
       running every five minutes. */
    check('it runs off the back of the pull, not as another thing to remember',
      /const sat = wrote \? await markSaturdayFromDeskTime\(orgId, day, store\) : 0;/.test(SRV)
      && /saturdays: sat/.test(SRV));
    check('and the count comes back with the rest of the reckoning',
      /out\.reduce\(\(n, r\) => n \+ \(r\.saturdays \|\| 0\), 0\)/.test(SRV));


    /* ---- what the day was spent on ----
       The Work Log page is headed "what everybody wrote they did, in their
       own words", and on the day this was asked for all ten people had
       written nothing, so the page said nothing ten times. The summary pull
       could not help: it knows when somebody arrived and how long the
       computer was in use, and nothing whatever about what was on it. That
       is a second endpoint, one person and one day at a time. */
    check('the detail is a second call, to the one-employee endpoint',
      /const DESKTIME_ONE = 'https:\/\/desktime\.com\/api\/v2\/json\/employee'/.test(SRV)
      && /DESKTIME_ONE \+ '\?id=' \+ encodeURIComponent\(ids\[name\]\)/.test(SRV));
    check('and the key goes in the header there too, never on the query string',
      (() => {
        const f = grab(SRV, 'pullDeskWork');
        return /'X-API-Key': key/.test(f) && !/apiKey=/.test(f);
      })());
    check('it asks only for people whose id is known',
      (() => {
        const f = grab(SRV, 'pullDeskWork');
        return /Object\.keys\(ids \|\| \{\}\)\.filter\(k => ids\[k\]\)/.test(f)
          && /if \(!who\.length\) return/.test(f);
      })());

    /* The id was being thrown away. DeskTime nests the roll under it -
       { employees: { "<company>": { "<id>": {…} } } } - and the old flatten
       kept the record and dropped the key, so the numbers had to be typed in
       by hand and only two of ten ever were. */
    check('the id each person was found under is kept',
      /if \(looksLikePerson\(v\)\) return \[\{ id: String\(v\.id \|\| v\.userId \|\| v\.employeeId \|\| key \|\| ''\), rec: v \}\]/.test(SRV));
    check('a record that carries its own id is believed over the key',
      /String\(v\.id \|\| v\.userId \|\| v\.employeeId \|\| key/.test(SRV));
    check('and an id already stored is never written over',
      /if \(!who \|\| !p\.id \|\| ids\[who\]\) return;/.test(SRV));
    check('the ids are only saved when something was actually learned',
      /if \(idsNew\) \{/.test(SRV));

    /* Projects and apps come back as a list, or as an object keyed by id,
       and the field holding the figure has had several names. */
    /* Three shapes, and the third is what DeskTime actually sends: a bare
       map of name to seconds. The first reader wanted a record every time,
       so under that map every value was a number, every number had no
       .name, and all nine people's days were thrown away - the pass
       reported nine empty and wrote nothing. */
    /* Run, not read. This reader has been wrong twice - once wanting a
       record where a number was sent, once reading one level where the map
       is two deep - and both times a check that quoted the source agreed
       with it, because the source was self-consistent and wrong. So the
       function is executed against the shape DeskTime actually sends and
       the three it might. */
    const ROWS = (() => {
      const ctx = {};
      vm.createContext(ctx);
      vm.runInContext(grab(SRV, 'dtMinutes') + grab(SRV, 'dtLeaves') + grab(SRV, 'dtRows'), ctx);
      return ctx.dtRows;
    })();
    /* What the live pull reported: groups, each holding apps and domains. */
    check('the nested map DeskTime sends is read down to the apps',
      (() => {
        const r = ROWS({ productive: { 'flipkart.com': 11520, 'claude.ai': 7320 },
                         neutral: { 'web.whatsapp.com': 3000 } });
        return r.length === 3 && r[0].n === 'flipkart.com' && r[0].m === 192;
      })());
    check('and the same app under two groups is one app, with the times added',
      (() => {
        const r = ROWS({ productive: { 'claude.ai': 7320 }, neutral: { 'claude.ai': 600 } });
        return r.length === 1 && r[0].m === 132;
      })());
    check('a flat map of name to seconds still reads',
      (() => {
        const r = ROWS({ Excel: 7200, Slack: 1800 });
        return r.length === 2 && r[0].n === 'Excel' && r[0].m === 120;
      })());
    check('so does a list of records, and a map of them',
      (() => {
        const a = ROWS([{ name: 'Figma', time: 5400 }]);
        const b = ROWS({ '7': { name: 'Word', duration: 3600 } });
        return a.length === 1 && a[0].n === 'Figma' && a[0].m === 90
          && b.length === 1 && b[0].n === 'Word' && b[0].m === 60;
      })());
    check('longest first',
      (() => {
        const r = ROWS({ g: { small: 600, big: 7200, middling: 3600 } });
        return r.map(x => x.n).join(',') === 'big,middling,small';
      })());
    /* dtRows walks down to whatever numbers it is given, so handed a whole
       employee record it reports a day spent on onlineTime and
       desktimeTime. It cannot tell one from the other and should not try:
       the shape it is for is a map of names to times, and that is exactly
       what an employee record looks like from the inside. The guard
       belongs at the call site, which asks for the named field or nothing.

       This matters because /employee/projects answers with an employee
       record and no projects in it, and the reader used to be handed the
       whole body as a fallback. */
    check('nothing is read when the field is not there',
      (() => {
        const r = ROWS(undefined);
        return Array.isArray(r) && r.length === 0;
      })());
    check('and projects are taken from the named field, never the whole body',
      (() => {
        const f = grab(SRV, 'pullDeskWork');
        return /projects = dtRows\(pb\.projects \|\| pb\.project\);/.test(f)
          && !/dtRows\(pb\.projects \|\| pb\.project \|\| pb\)/.test(f);
      })());
    /* The employee record carries activeProject - one name and no figure.
       The projects with their times are an endpoint of their own, asked for
       second and allowed to fail: an office that tags none loses nothing. */
    check('projects are asked for on their own endpoint',
      /const DESKTIME_PROJECTS = 'https:\/\/desktime\.com\/api\/v2\/json\/employee\/projects'/.test(SRV));
    check('and a day with no projects is still a day with apps',
      (() => {
        const f = grab(SRV, 'pullDeskWork');
        return /catch \(e\) \{ \/\* no projects is not a failure \*\//.test(f)
          && /if \(!projects\.length && !apps\.length\)/.test(f);
      })());
    check('longest first, and only the first handful',
      /\.sort\(\(a, b\) => b\.m - a\.m\)\.slice\(0, 6\)/.test(SRV));
    check('a row with no name, or under a minute, is dropped rather than guessed at',
      (() => {
        const r = ROWS({ g: { '': 7200, blip: 20, real: 3600 } });
        return r.length === 1 && r[0].n === 'real';
      })());
    check('and the seconds are the same seconds the summary counts',
      (() => {
        const f = grab(SRV, 'dtLeaves');
        return /dtMinutes\(/.test(f) && !/\/ 60/.test(f);
      })());

    /* A detail that cannot be had is not a reason to lose a summary that
       can: the second pass is wrapped, and the first returns either way. */
    check('a failed detail pass does not take the summary down with it',
      /try \{ work = await pullDeskWork\(orgId, day, ids, key\); \}/.test(SRV)
      && /catch \(e\) \{ work = \{ ok: false, error: \(e && e\.message\) \|\| 'threw' \}; \}/.test(SRV));
    check('and one person DeskTime will not answer for does not stop the rest',
      (() => {
        const f = grab(SRV, 'pullDeskWork');
        return /catch \(e\) \{ failed\+\+; continue; \}/.test(f);
      })());
    check('the day is only written where there was something to write',
      /if \(!projects\.length && !apps\.length\) \{ empty\+\+; continue; \}/.test(SRV));

    /* On the page. The heading promises the person's own words, so what the
       computer saw is labelled as that and sits underneath - it fills a card
       that would otherwise say nothing, and yields to anyone who wrote. */
    check('the page reads it, and the person is served their own rows',
      /loadDeskWork/.test(APP)
      && /storage\.get\('deskWork', true\)/.test(APP));
    check('projects lead where they are tagged, applications where they are not',
      (() => {
        const f = grab(APP, 'deskWorkOf');
        return /rows: p\.length \? p : a, kind: p\.length \? 'project' : 'app'/.test(f);
      })());
    check('and the page says so when it is only applications',
      /no projects tagged/.test(APP));
    check('what the computer saw is labelled, never passed off as writing',
      /class="wlog-dt-h">DeskTime saw/.test(APP));
    check('it is drawn after the written lines, not in place of them',
      (() => {
        const f = grab(APP, 'renderWorkLogPage');
        const written = f.indexOf("items.length ? ('<ul>'");
        const saw = f.indexOf('+ sawHtml');
        return written > -1 && saw > written;
      })());
    check('a card the computer accounted for is not a quiet one',
      /\(\(items\.length \|\| saw\) \? '' : ' quiet'\)/.test(APP));
    check('and the tally counts the days it accounted for',
      /DeskTime accounted for ' \+ seen/.test(APP));

    /* It is pulled a person and a day at a time, so a restore that had to
       fetch it again would be a sweep of the whole roll across every day the
       backup covers - if DeskTime still holds those days at all. */
    check('it is carried in the backup with the readings it belongs to',
      /'deskTime','deskTimeNames','deskTimeIds','deskWork',/.test(APP));
    check('and nobody but the pull writes it',
      !/EMPLOYEE_WRITABLE = \[[^\]]*deskWork/.test(SRV));

    done();
  })();
}
function done() {
  const bad = results.filter(x => !x).length;
  console.log(bad ? ('\n' + bad + ' FAILED of ' + results.length) : ('\nALL PASS (' + results.length + ')'));
  process.exit(bad ? 1 : 0);
}
