/* The message named a login where it meant to name a person.
 *
 * A leave is granted and the person who asked is written to: "Approved by
 * nitish@homeweavers.net". The dashboard, looking at the very same record,
 * says "Nitish Kumar" - it has read /api/account-names for a while and turns
 * the sign-in into a name before printing it. So the one place the name was
 * actually wanted, the message that reaches the person waiting on the answer,
 * was the one place it never appeared.
 *
 * The address stays beside the name rather than being replaced by it. Two
 * people can share a first name; nobody shares a sign-in.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const REPO = path.join(__dirname, '..');
const mailer = require(path.join(REPO, 'mailer.js'));
const SRV = fs.readFileSync(path.join(REPO, 'server.js'), 'utf8');
/* The mailer's own source, so a colour can be checked as being the one
   already in use rather than merely the one expected here. */
const MAIL = fs.readFileSync(path.join(REPO, 'mailer.js'), 'utf8');

let pass = 0, fail = 0;
function check(what, ok, got) {
  if (ok) { pass++; console.log('PASS ' + what); }
  else { fail++; console.log('FAIL ' + what + '  ' + JSON.stringify(got)); }
}

const NAMES = { 'nitish@homeweavers.net': 'Nitish Kumar' };
const REQ = {
  id: 'r1', empName: 'karan Ahuja', leaveType: 'CL',
  dateFrom: '2026-12-14', dateTo: '2026-12-14',
  message: 'Family commitment', status: 'approved'
};
const decided = (req, names) => mailer.decisionEmail({
  orgName: 'AllyConnect Pvt. Ltd.', req, decision: 'approved', names }).html;
/* The whole line, so a change to either half is caught.

   Read to the end of the line and then stripped of its tags, rather than
   read up to the first tag: the name is wrapped in a mark of its own now,
   and a reader that stopped at '<' would have reported the line as the
   bare word "Approved" and called every check below a failure - for a
   change that did nothing to the words. */
const line = html => {
  const m = /(Approved|Not approved)[\s\S]*?<\/div>/.exec(html.replace(/\s+/g, ' '));
  return m ? m[0].replace(/<[^>]*>/g, '').trim() : '';
};
const refused = (req, names) => mailer.decisionEmail({
  orgName: 'AllyConnect Pvt. Ltd.', req, decision: 'rejected', names }).html;
/* The mark around the name, if there is one. */
const mark = html => {
  const m = /(Approved|Not approved) by <span style="([^"]*)"/.exec(html);
  return m ? m[2] : '';
};

check('the approver is named, with the sign-in beside the name',
  line(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES))
    === 'Approved by Nitish Kumar (nitish@homeweavers.net)',
  line(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES)));

/* An older record kept the username rather than the address. */
check('a username still finds the person it belongs to',
  line(decided({ ...REQ, approvedBy: 'nitish' }, NAMES))
    === 'Approved by Nitish Kumar (nitish@homeweavers.net)',
  line(decided({ ...REQ, approvedBy: 'nitish' }, NAMES)));

/* A name nobody has is not invented, and the address still says who it was. */
check('an address with no name behind it is printed as it stands',
  line(decided({ ...REQ, approvedBy: 'someone@elsewhere.net' }, NAMES))
    === 'Approved by someone@elsewhere.net',
  line(decided({ ...REQ, approvedBy: 'someone@elsewhere.net' }, NAMES)));

check('and a message built without the lookup still says who approved it',
  line(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, null))
    === 'Approved by nitish@homeweavers.net',
  line(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, null)));

/* Nobody recorded is not "by " with nothing after it. */
check('a decision with no approver on it says only that it was approved',
  line(decided({ ...REQ, approvedBy: '' }, NAMES)) === 'Approved',
  line(decided({ ...REQ, approvedBy: '' }, NAMES)));

/* whoLabel returns HTML, so what it is given must not become HTML. */
check('a name is escaped, not rendered',
  decided({ ...REQ, approvedBy: 'x@y.z' },
          { 'x@y.z': '<script>alert(1)</script>' }).indexOf('<script>') === -1, null);

/* The first of two approvers is named on the card the second one reads. */
check('the first approver is named too, on the card asking for the second word',
  (() => {
    const html = mailer.requestEmail({
      orgName: 'X', req: { ...REQ, status: 'recommended', recommendedBy: 'nitish@homeweavers.net' },
      names: NAMES, links: {} }).html;
    return html.indexOf('Nitish Kumar (nitish@homeweavers.net)') > -1;
  })(), null);

/* Read fresh on every message rather than stamped onto the request, so a
   name that changes changes on the next message out. */
check('the names are looked up when the message is built',
  /async function accountNameMap\(orgId\)/.test(SRV)
  && /names: await accountNameMap\(orgId\),/.test(SRV), null);
check('from the accounts that can still sign in',
  /SELECT email, name FROM users WHERE org_id = \$1 AND is_active = TRUE/.test(SRV), null);
/* A lookup that throws must not take the message down with it: the answer to
   a request matters more than the name on it. */
check('and a lookup that fails costs the name, not the message',
  /\} catch \(e\) \{ return \{\}; \}/.test(SRV), null);


/* ------------------------------------------- and the name is picked out */

/* The one word anybody goes looking for in that line is which person said
   yes, and it used to read exactly like the label in front of it. */
check('the name carries a mark of its own, not the label in front of it',
  /background:/.test(mark(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES))),
  mark(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES)));

/* Agreeing with the edge of the card two lines above, not announcing the
   decision a second time in a colour of its own. */
check('a yes is green and a no is red, as the card already is',
  mark(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES)).indexOf('#137A3B') >= 0
  && mark(refused({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES)).indexOf('#B3261E') >= 0,
  [mark(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES)),
   mark(refused({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES))]);

/* The green is the one the first approver's band already uses, rather than a
   second green invented for this line. */
check('the yes wears the green the message already spends on an approval',
  MAIL.indexOf('#EAF6EE') >= 0
  && mark(decided({ ...REQ, approvedBy: 'nitish@homeweavers.net' }, NAMES)).indexOf('#EAF6EE') >= 0,
  null);

/* Nobody recorded is still not "by " with a coloured box after it. */
check('a decision with no approver grows no empty mark',
  decided({ ...REQ, approvedBy: '' }, NAMES).indexOf('#EAF6EE') === -1, null);

/* The mark wraps the name; it must not become a way in for one. */
check('a name inside the mark is still escaped',
  (() => {
    const h = decided({ ...REQ, approvedBy: 'x@y.z' }, { 'x@y.z': '<b>Bold</b>' });
    return h.indexOf('<b>Bold</b>') === -1 && h.indexOf('&lt;b&gt;Bold') >= 0;
  })(), null);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
