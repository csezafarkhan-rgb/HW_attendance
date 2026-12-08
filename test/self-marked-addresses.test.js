/* Each self-marked message may be addressed on its own.
 *
 * Four things somebody can put on their own day, and one list of addresses
 * between them: who should hear that somebody moved their hours, or marked a
 * day out on a visit, is not always who should hear they came in late. An
 * office that wanted the visits to go to two people had to move the late
 * arrivals with them, or not ask.
 *
 * So each message carries its own To and Cc, blank until the office types
 * something, and blank means what it has always meant - the people the rest of
 * them go to. Naming its own is the office saying who hears this particular
 * thing, so nothing is added to that list afterwards: a message addressed to
 * two people goes to two people.
 */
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
    if (c === '"' || c === "'" || c === '`') { const q = c; k++; while (src[k] !== q) { if (src[k] === '\\') k++; k++; } continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(i, k + 1);
}

/* The office as it stands: management decide leave, support is copied, and
   karan is named against everybody in the approver table. */
const MGMT = ['shivani@homeweavers.net', 'nitish@homeweavers.net'];
const APPROVER = 'karan@homeweavers.net';
const ctx = {
  mailRecipients: async () => MGMT.slice(),
  alsoTheirApprovers: async (orgId, cc, names, to) => {
    if (to.indexOf(APPROVER) < 0 && cc.indexOf(APPROVER) < 0) cc.push(APPROVER);
  },
  console, Array, String, Object
};
vm.createContext(ctx);
/* grab starts at the word `function`, and this one waits on two things, so it
   is put back the way it was written. */
vm.runInContext('async ' + grab(SRV, 'selfMarkedAudience'), ctx);

const settings = over => ({
  excused: Object.assign({
    final: true, to: [], cc: ['support@homeweavers.net'],
    shift: { to: [], cc: [] }, visit: { to: [], cc: [] }
  }, over || {})
});
const ask = (over, which) => ctx.selfMarkedAudience(1, settings(over), ['Rahul Mishra'], which);

(async () => {
  /* ---- nothing typed: the office that has not asked sees no change ---- */
  {
    const late = await ask(null);
    const shift = await ask(null, 'shift');
    const visit = await ask(null, 'visit');
    check('with nothing typed, all of them go where they always went',
      JSON.stringify(late) === JSON.stringify(shift)
        && JSON.stringify(late) === JSON.stringify(visit), { late, shift, visit });
    check('which is the people who decide leave',
      JSON.stringify(late.to) === JSON.stringify(MGMT), late.to);
    check('with the shared Cc and their approver copied',
      late.cc.indexOf('support@homeweavers.net') > -1 && late.cc.indexOf(APPROVER) > -1, late.cc);
  }

  /* ---- a message named its own people ---- */
  {
    const only = ['shivani@homeweavers.net', 'nitish@homeweavers.net'];
    const r = await ask({ visit: { to: only, cc: [] } }, 'visit');
    check('a visit addressed to two people goes to those two',
      JSON.stringify(r.to) === JSON.stringify(only), r.to);
    check('and to nobody else - not the shared Cc, not their approver',
      r.cc.length === 0, r.cc);
    const late = await ask({ visit: { to: only, cc: [] } });
    check('while the late arrival is untouched by it',
      late.cc.indexOf(APPROVER) > -1 && late.cc.indexOf('support@homeweavers.net') > -1, late.cc);
  }
  {
    const r = await ask({ visit: { to: ['ops@x.test'], cc: ['watch@x.test'] } }, 'visit');
    check('its own Cc is carried too',
      JSON.stringify(r.to) === JSON.stringify(['ops@x.test'])
        && JSON.stringify(r.cc) === JSON.stringify(['watch@x.test']), r);
  }
  {
    /* A Cc on its own names nobody to send to, so the message still goes
       where the rest go - rather than to a Cc and no recipient. */
    const r = await ask({ visit: { to: [], cc: ['watch@x.test'] } }, 'visit');
    check('a Cc with no To is not an address list',
      JSON.stringify(r.to) === JSON.stringify(MGMT) && r.cc.indexOf(APPROVER) > -1, r);
  }
  {
    const r = await ask({ shift: { to: ['hours@x.test'], cc: [] } }, 'shift');
    const v = await ask({ shift: { to: ['hours@x.test'], cc: [] } }, 'visit');
    check('the hours message and the visit message are told apart',
      JSON.stringify(r.to) === JSON.stringify(['hours@x.test'])
        && JSON.stringify(v.to) === JSON.stringify(MGMT), { shift: r.to, visit: v.to });
  }
  {
    /* Somebody in both boxes is one person. */
    const r = await ask({ visit: { to: ['a@x.test'], cc: ['a@x.test', 'b@x.test'] } }, 'visit');
    check('an address in both boxes is written to once',
      r.cc.indexOf('a@x.test') === -1 && r.cc.indexOf('b@x.test') > -1, r);
  }
  {
    /* The office that keeps its own list rather than the leave one. */
    const r = await ask({ final: false, to: ['desk@x.test'] }, 'visit');
    check('and a message with nothing typed still follows that choice',
      JSON.stringify(r.to) === JSON.stringify(['desk@x.test']), r.to);
  }

  /* ---- what the senders ask for ---- */
  check('the hours message asks for its own audience',
    /selfMarkedAudience\(orgId, settings, moves\.map\(m => m\.empName\), 'shift'\)/.test(SRV), null);
  check('and the visit message for its own',
    /selfMarkedAudience\(orgId, settings, visits\.map\(v => v\.empName\), 'visit'\)/.test(SRV), null);
  check('the sample card shows where each would really go',
    /add\(await selfMarkedAudience\(orgId, settings, \[name\], 'shift'\)/.test(SRV)
      && /add\(await selfMarkedAudience\(orgId, settings, \[name\], 'visit'\)/.test(SRV), null);
  check('the late arrival still asks for the shared one, naming nothing',
    /selfMarkedAudience\(orgId, settings, marks\.map\(m => m\.empName\)\)/.test(SRV), null);

  /* ---- the office can type them ---- */
  check('the settings keep an address box for each',
    /shift: \{ to: \[\], cc: \[\], subject: '', intro: '', footer: '' \}/.test(SRV)
      && /visit: \{ to: \[\], cc: \[\], subject: '', intro: '', footer: '' \}/.test(SRV), null);
  check('and read them the way every other box here is read',
    /const boxes = v => \(Array\.isArray\(v\) \? v : \[\]\)\.map/.test(SRV)
      && /shift: \(function \(\) \{[\s\S]{0,200}to: boxes\(sh\.to\), cc: boxes\(sh\.cc\)/.test(SRV)
      && /visit: \(function \(\) \{[\s\S]{0,200}to: boxes\(vs\.to\), cc: boxes\(vs\.cc\)/.test(SRV), null);
  check('the panel offers the boxes, and saves what is typed in them',
    /id="emShTo"/.test(APP) && /id="emShCc"/.test(APP)
      && /id="emVsTo"/.test(APP) && /id="emVsCc"/.test(APP)
      && /shift: \{ to: list\('emShTo'\), cc: list\('emShCc'\)/.test(APP)
      && /visit: \{ to: list\('emVsTo'\), cc: list\('emVsCc'\)/.test(APP), null);
  check('and says what blank means, rather than leaving it to be found out',
    /blank: the people above/.test(APP), null);

  /* ---- and the window they are typed into ---- */
  check('the panel is opened in the middle of the screen',
    /function centreDropdown\(dropdown\)\{/.test(APP)
      && /if\(opening\)\{ renderEmailDropdown\(\); centreDropdown\(dd\); \}/.test(APP), null);
  check('wider and taller than it was',
    /width:min\(780px, calc\(100vw - 32px\)\)/.test(APP)
      && /height:min\(80vh, 820px\)/.test(APP), null);
  check('and never taller than the screen, so its own corner stays reachable',
    /dropdown\.style\.maxHeight = 'calc\(100vh - ' \+ \(top \+ 16\) \+ 'px\)';/.test(APP)
      && /resize:both/.test(APP), null);

  console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nSOME FAILED');
  process.exitCode = results.every(Boolean) ? 0 : 1;
})();
