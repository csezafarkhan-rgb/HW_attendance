/* A day marked as a visit is told, the way a day's hours are.
 *
 * Four things somebody may put on their own day without being asked: a late
 * arrival answered for, the hours they are working, part of the day taken, and
 * a day spent out of the building. Three of them produced a message. The
 * fourth produced nothing at all - the day turned green on the grid and the
 * office found out by looking at it.
 *
 * So a visit is told now, on the same bargain as the rest: it counts the
 * moment it is made, nobody is asked to agree, and whoever made the mark is
 * copied in. The words are the office's own, kept apart from the shift words,
 * because what matters here is where somebody went and that the day still
 * counts as worked.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const REPO = path.join(__dirname, '..');
const mailer = require(path.join(REPO, 'mailer.js'));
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
    if (c === '"' || c === "'" || c === '`') { const q = c; k++; while (src[k] !== q) { if (src[k] === '\\') k++; k++; } continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(i, k + 1);
}

/* ---------------- which marks are news ---------------- */
const ctx = {
  parseJson: t => { try { return JSON.parse(t); } catch (e) { return null; } },
  DAY_RE: /^\d{4}-\d{2}-\d{2}$/,
  String, Object, JSON, console
};
vm.createContext(ctx);
vm.runInContext(grab(SRV, 'newlyOwnVisits'), ctx);

const NAME = 'Rahul Mishra';
const K = d => NAME + '|' + d;
const visit = (detail, reason, by) => ({ cat: 'VISIT', detail: detail,
  reason: reason || '', by: by === undefined ? 'self' : by, at: '2026-12-02T05:00:00Z' });
const run = (was, now) => ctx.newlyOwnVisits(JSON.stringify(was), JSON.stringify(now), NAME);

{
  const out = run({}, { [K('2026-12-02')]: visit('Factory', 'The new loom line') });
  check('a visit just marked is news',
    out.length === 1 && out[0].day === '2026-12-02' && out[0].detail === 'Factory'
      && out[0].reason === 'The new loom line', out);
}
{
  const same = { [K('2026-12-02')]: visit('Factory', 'x') };
  check('one that was already there is not news again',
    run(same, same).length === 0, run(same, same));
}
{
  check('but a visit whose kind changed is',
    run({ [K('2026-12-02')]: visit('Factory', 'x') },
        { [K('2026-12-02')]: visit('Client site', 'x') }).length === 1, null);
  check('and so is one whose reason changed',
    run({ [K('2026-12-02')]: visit('Factory', 'x') },
        { [K('2026-12-02')]: visit('Factory', 'y') }).length === 1, null);
}
{
  /* The grid shows the day went back to normal. A message saying a visit was
     removed is a message about nothing having happened. */
  check('a visit taken off again says nothing',
    run({ [K('2026-12-02')]: visit('Factory', 'x') }, {}).length === 0, null);
}
{
  check('the office marking somebody out is not told as though they said it',
    run({}, { [K('2026-12-02')]: visit('Factory', 'x', 'office') }).length === 0, null);
  check('nor is a mark with nobody behind it',
    run({}, { [K('2026-12-02')]: visit('Factory', 'x', null) }).length === 0, null);
}
{
  check('leave, a day from home and anything else on that day are not visits',
    run({}, { [K('2026-12-02')]: { cat: 'LEAVE', detail: 'CL', by: 'self' },
              [K('2026-12-03')]: { cat: 'WFH', by: 'self' },
              [K('2026-12-04')]: { cat: 'OTHER', by: 'self' } }).length === 0, null);
}
{
  check('somebody else’s day is not theirs to be told about',
    run({}, { ['Keshav Garg|2026-12-02']: visit('Factory', 'x') }).length === 0, null);
  check('and a key that is not a day is not a day',
    run({}, { [NAME + '|notaday']: visit('Factory', 'x') }).length === 0, null);
}

/* ---------------- what the message says ---------------- */
const build = over => mailer.visitEmail(Object.assign({
  orgName: 'AllyConnect Pvt. Ltd.',
  items: [{ name: NAME, day: '2026-12-02', detail: 'Factory', reason: 'The new loom line' }]
}, over || {}));

{
  const m = build();
  check('it names the person, the day and where they went',
    m.html.indexOf(NAME) > -1 && m.html.indexOf('Factory') > -1
      && /2 Dec/.test(m.html), null);
  check('and says the day still counts as worked',
    /the day credited as\s+worked/.test(m.html.replace(/<[^>]+>/g, ' ')), null);
  check('the subject says what happened and to whom',
    /^Out on a visit · Rahul Mishra · 2 Dec/.test(m.subject), m.subject);
  check('nothing is being asked of whoever reads it',
    /nothing is being\s+asked of you/i.test(m.html.replace(/<[^>]+>/g, ' ')), null);
  check('their reason is carried as their own words',
    m.html.indexOf('The new loom line') > -1, null);
}
{
  const m = build({ items: [
    { name: NAME, day: '2026-12-02', detail: 'Factory', reason: '' },
    { name: 'Keshav Garg', day: '2026-12-02', detail: 'Client site', reason: 'Sign-off' }] });
  check('two in one send read as two',
    /2 days/.test(m.subject) && m.html.indexOf('Client site') > -1, m.subject);
}
{
  const m = build({ items: [{ name: NAME, day: '2026-12-02', detail: '', reason: '' }] });
  check('a visit with no kind said still reads',
    m.html.indexOf('out on a visit</b>') > -1, null);
}
{
  check('nothing marked, nothing sent', mailer.visitEmail({ items: [] }) === null, null);
}
{
  const m = build({ subject: 'Visit · {who} · {date}', intro: 'Hello {org},\n\nSee below.',
                    footer: 'Thanks,\n{org}' });
  check('the office’s own words win where it has written them',
    m.subject === 'Visit · Rahul Mishra · 2 Dec’ 2026'
      && m.html.indexOf('Hello AllyConnect Pvt. Ltd.') > -1
      && m.html.indexOf('Thanks,<br>AllyConnect Pvt. Ltd.') > -1, m.subject);
}
{
  const m = build({ items: [{ name: '<b>x</b>', day: '2026-12-02',
                              detail: '<i>y</i>', reason: '<u>z</u>' }] });
  check('a name, a place and a reason are written as text',
    m.html.indexOf('&lt;b&gt;x&lt;/b&gt;') > -1 && m.html.indexOf('&lt;i&gt;y&lt;/i&gt;') > -1
      && m.html.indexOf('<b>x</b>') === -1, null);
}

/* ---------------- and it is wired to the thing that happens ---------------- */
{
  check('the mark is picked up where an employee writes it',
    /visitsBefore = row \? row\.value : '\{\}';/.test(SRV)
      && /const merged = mergeEmployeeVisit/.test(SRV), null);
  check('and told after the save, not instead of it',
    /if \(shared && key === 'overrides' && visitsBefore !== null\) \{[\s\S]{0,220}notifyVisitMark/.test(SRV),
    null);
  check('to the same people who hear about a late mark or a day’s hours',
    /notifyVisitMark[\s\S]{0,700}selfMarkedAudience\(orgId, settings, visits\.map/.test(SRV), null);
  check('with whoever made the mark copied in',
    /notifyVisitMark[\s\S]{0,900}ownersOf\(orgId, visits\.map/.test(SRV), null);
  check('and the mark stands even if the message does not get out',
    /the visit stands but its message failed/.test(SRV), null);
  check('it is written down under its own name',
    /logMail\(orgId, 'visit', msg, sent\)/.test(SRV), null);
}

/* ---------------- the office can word it ---------------- */
{
  check('the settings carry words of their own for it',
    /visit: \{ to: \[\], cc: \[\], subject: '', intro: '', footer: '' \}/.test(SRV)
      && /const vs = isPlainObject\(ex\.visit\) \? ex\.visit : \{\};/.test(SRV), null);
  check('and addresses of its own, so it need not follow the others',
    /to: boxes\(vs\.to\), cc: boxes\(vs\.cc\)/.test(SRV), null);
  check('and the sign-off follows the Leave tab like the rest',
    /s\.excused\.visit\.footer = theirs\(s\.excused\.visit\.footer\);/.test(SRV), null);
  check('the panel has its boxes, wording and addresses alike, and saves them',
    /id="emVsSubject"/.test(APP) && /id="emVsIntro"/.test(APP) && /id="emVsFooter"/.test(APP)
      && /id="emVsTo"/.test(APP) && /id="emVsCc"/.test(APP)
      && /visit: \{ to: list\('emVsTo'\), cc: list\('emVsCc'\),/.test(APP),
    null);
  check('the words it comes with are shown in the boxes, not hidden behind them',
    /W\.visitMark = W\.visitMark \|\| \{\};/.test(APP)
      && /var vs = ex\.visit \|\| \{\}, D = W\.visitMark \|\| \{\};/.test(APP), null);
  check('and the card says four things now, not three',
    /Four things somebody can put on their/.test(APP), null);
  check('the sample card shows it, where it would really go, so it can be read '
      + 'before anybody goes anywhere',
    /add\(await selfMarkedAudience\(orgId, settings, \[name\], 'visit'\), mailer\.visitEmail\(\{/.test(SRV),
    null);
}
{
  const d = mailer.DEFAULT_TEXT && mailer.DEFAULT_TEXT.visitMark;
  check('the shipped wording exists and is about a visit',
    !!d && /visit/i.test(d.subject) && /visit/i.test(d.intro), d);
}

console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nSOME FAILED');
process.exitCode = results.every(Boolean) ? 0 : 1;
