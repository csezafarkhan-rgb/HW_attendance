/* The month report says who it is about.
 *
 * It carried a card reading "10 of 12", which tells a reader how many people
 * are in the file and nothing about which ones - and the question actually
 * asked of a monthly report is whether a particular person is in it. So the
 * people are named, on the shift the grid's own header shows for that month,
 * and the card goes: where the names are below it, it was the same fact twice
 * and the heading over the list says it better.
 *
 * The sheets get a line each with a word about what they hold. The names still
 * come from the workbook, so a month that could not reckon the performance or
 * the leave sheet says so - and a sheet this does not recognise gets its name
 * and no description, because a wrong description is worse than none.
 */
'use strict';
const fs = require('fs'), path = require('path');
const REPO = path.join(__dirname, '..');
const mailer = require(path.join(REPO, 'mailer.js'));
const SRV = fs.readFileSync(path.join(REPO, 'server.js'), 'utf8');
const APP = fs.readFileSync(path.join(REPO, 'src', 'attendance.html'), 'utf8');

const results = [];
const check = (name, ok, got) => {
  results.push(ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + JSON.stringify(got)));
};

const TEN = [
  ['karan Ahuja', '8:30-5:30'], ['Keshav Garg', '9:30-6:30'], ['Habib', '8:30-5:30'],
  ['Rahul Mishra', '9:30-6:30'], ['Zafar Khan', '9:30-6:30'], ['Himanshu', '10:00-7:00'],
  ['Shyam Lal ESS', '10:00-7:00'], ['Aman Gupta', '19:00-4:00'], ['Aman Chandra', '9:30-6:30'],
  ['Munish Dhamija', '9:30-6:30']
].map(p => ({ name: p[0], shift: p[1] }));

const build = over => mailer.monthEmail(Object.assign({
  orgName: 'AllyConnect Pvt. Ltd.', monthLabel: 'November 2026',
  shown: 10, hidden: 2, days: 30,
  fileName: 'Attendance_Grid_2026-11.xlsx',
  sheetNames: ['All employees', 'Performance', 'Leave record'],
  people: TEN
}, over || {})).html;

/* ---------------- the people ---------------- */
{
  const h = build();
  check('every name is in the message',
    TEN.every(p => h.indexOf(p.name) > -1), TEN.filter(p => h.indexOf(p.name) === -1).map(p => p.name));
  check('and each one carries the shift that month was measured against',
    h.indexOf('8:30-5:30') > -1 && h.indexOf('19:00-4:00') > -1 && h.indexOf('10:00-7:00') > -1, null);
  check('the heading counts them, so the figure is still said',
    h.indexOf('The 10 people in this month') > -1, null);
  check('they are set in two columns, not one paragraph',
    (h.match(/width="50%"/g) || []).length === 2
      && (h.match(/border-left:1px solid/g) || []).length === 1, {
        cols: (h.match(/width="50%"/g) || []).length,
        divider: (h.match(/border-left:1px solid/g) || []).length });
  check('and the first column is the first half of the list',
    h.indexOf('karan Ahuja') < h.indexOf('Himanshu'), null);
  check('people left off the portal are accounted for',
    /2 more are on the books and were not shown this month\./.test(h), null);
}
{
  /* The card was the same fact twice once the names were below it. */
  const withNames = build();
  const without = build({ people: null });
  check('the head-count card goes where the names are named',
    withNames.indexOf('>Employees<') === -1, null);
  check('but stays where no names were passed, or the count vanishes entirely',
    without.indexOf('>Employees<') > -1 && without.indexOf('10 of 12') > -1, null);
  check('the month and the day count are untouched either way',
    withNames.indexOf('November 2026') > -1 && withNames.indexOf('>Days<') > -1
      && without.indexOf('>Days<') > -1, null);
}
{
  /* One person is one person, not "1 people". */
  const h = build({ people: [TEN[0]], shown: 1, hidden: 0 });
  check('one person reads as one person',
    h.indexOf('The one person in this month') > -1 && h.indexOf('1 people') === -1, null);
  check('and a single column does not draw a divider against nothing',
    (h.match(/border-left:1px solid/g) || []).length === 0, null);
}
{
  /* Capped on the way in: say what is missing rather than stopping short. */
  const h = build({ people: TEN.slice(0, 4), shown: 10, hidden: 0 });
  check('a list that was cut short says how many it did not name',
    /6 more are in the file, not named here\./.test(h), null);
  const one = build({ people: TEN.slice(0, 9), shown: 10, hidden: 1 });
  check('and says it in the singular when it is one of each',
    /1 more is in the file, not named here\./.test(one)
      && /1 more is on the books and was not shown this month\./.test(one), null);
}
{
  const h = build({ people: [{ name: 'Rahul Mishra', shift: '' }], shown: 1, hidden: 0 });
  check('somebody with no shift on file is still named',
    h.indexOf('Rahul Mishra') > -1, null);
}
{
  /* A name is a name, not markup. */
  const h = build({ people: [{ name: '<b>Nobody</b>', shift: '9:30-6:30' }], shown: 1, hidden: 0 });
  check('a name is written as text, whatever it contains',
    h.indexOf('&lt;b&gt;Nobody&lt;/b&gt;') > -1 && h.indexOf('<b>Nobody</b>') === -1, null);
}

/* ---------------- the sheets ---------------- */
{
  const h = build();
  check('each sheet is named on a line of its own',
    h.indexOf('<b>All employees</b>') > -1 && h.indexOf('<b>Performance</b>') > -1
      && h.indexOf('<b>Leave record</b>') > -1, null);
  check('with a word about what it holds',
    h.indexOf('Every day of the month, everybody side by side') > -1
      && h.indexOf('Hours met, lateness') > -1
      && h.indexOf('What was taken, what it was charged to') > -1, null);
  check('and an icon in front of it',
    h.indexOf('📊') > -1 && h.indexOf('📈') > -1 && h.indexOf('📅') > -1, null);
  check('the file is still named, and still said to be attached',
    /<b>Attendance_Grid_2026-11\.xlsx<\/b> is attached — three sheets:/.test(h), null);
}
{
  /* The leave ledger and the performance reckoning are each built in a try of
     their own, so a month can arrive with fewer tabs - and must say so. */
  const h = build({ sheetNames: ['All employees'] });
  check('a workbook with one sheet says one sheet',
    /is attached — one sheet:/.test(h) && h.indexOf('<b>Performance</b>') === -1, null);
}
{
  const h = build({ sheetNames: ['All employees', 'Something new'] });
  check('a sheet nobody has described gets its name and no description',
    h.indexOf('<b>Something new</b>') > -1
      && h.indexOf('📄') > -1
      && !/Something new<\/b><br>/.test(h), null);
}
{
  const h = build({ sheetNames: null });
  check('and a caller that says nothing about the file falls back to the old sentence',
    /one sheet with everybody side by side/.test(h), null);
}
{
  const h = build({ fileName: '' });
  check('no file, no block about a file',
    h.indexOf('is attached') === -1 && h.indexOf('All employees') === -1, null);
  check('but the people are still named - they are the month, not the attachment',
    h.indexOf('The 10 people in this month') > -1, null);
}

/* ---------------- it reaches the message from the page ---------------- */
{
  check('the page names them on the shift its own header shows for the month',
    /facts\.people = emps\.map\(function\(e\)\{/.test(APP)
      && /shift: getShift\(e\.name, dates\[0\] \|\| ''\)/.test(APP), null);
  check('the server takes the list rather than inventing it',
    /people: Array\.isArray\(body\.people\) \? body\.people : null,/.test(SRV), null);
  check('and clips and caps it before it goes out of the building',
    /MONTH_PEOPLE_MAX/.test(SRV)
      && /clip\(p && p\.name, 80\)/.test(SRV)
      && /\.filter\(p => p\.name\)/.test(SRV), null);
}

console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nSOME FAILED');
process.exitCode = results.every(Boolean) ? 0 : 1;
