/* Approving a punch correction writes the day, whichever door it came through.
 *
 * Shyam Lal clocked in at 9:57 on 2 December and forgot to clock out. He asked
 * for the out time to be put right; Munish approved it from the button in the
 * email; the portal told him "the times below are now on your record for that
 * day"; and his record still read 9:57 with no out time.
 *
 * The panel had been fixed for this. Somebody who clocks in and forgets to
 * clock out has a manual entry by definition, so a guard that refuses to write
 * over any manual entry turns away the one case the request is for - and the
 * panel learned to tell the two apart: a day the office typed is the office's,
 * a day somebody clocked themselves is theirs to correct.
 *
 * The email path never learned it. So the same approval did two different
 * things depending on which door it came through, and only one of them matched
 * what the person was told. This drives the server's own branch, with the
 * panel's rule beside it, and holds the two to the same answer.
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
/* The branch itself, lifted out of the decision and run - not read. A rule
   this test only recited would have passed just as happily before the fix. */
function punchBranch() {
  const whole = grab(SRV, 'applyEmailDecision');
  const head = "if (req.leaveType === 'PUNCH') {";
  const i = whole.indexOf(head);
  if (i < 0) throw new Error('the punch branch is not where it was');
  let k = whole.indexOf('{', i), depth = 0;
  for (; k < whole.length; k++) {
    const c = whole[k];
    if (c === '/' && whole[k + 1] === '/') { k = whole.indexOf('\n', k); continue; }
    if (c === '/' && whole[k + 1] === '*') { k = whole.indexOf('*/', k) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') { const q = c; k++; while (whole[k] !== q) { if (whole[k] === '\\') k++; k++; } continue; }
    if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return whole.slice(i, k + 1);
}
const BRANCH = punchBranch();
const runServer = ({ req, manual, locked, device }) => {
  const store = { manualRecords: JSON.stringify(manual || {}) };
  const out = { kept: 0, skipped: 0 };
  const read = async k => store[k];
  const write = async (k, before, after) => { store[k] = after; };
  const client = { query: async () => ({ rows: device ? [{ data: device }] : [] }) };
  const fn = new Function('req', 'locked', 'p', 'client', 'read', 'write', 'parseJson', 'out',
    'return (async () => { let kept = 0, skipped = 0; ' + BRANCH
    + ' out.kept = kept; out.skipped = skipped; })();');
  return fn(req, locked || {}, { org: 1 }, client, read, write,
    t => { try { return JSON.parse(t); } catch (e) { return null; } }, out)
    .then(() => ({ man: JSON.parse(store.manualRecords), kept: out.kept, skipped: out.skipped }));
};

/* The panel's answer to the same question, to hold the server to. */
const panel = (() => {
  const ctx = { manualRecords: {}, recIndex: {}, showUploadStatus: () => {},
                dispName: n => n, saveManualRecords: () => Promise.resolve(),
                Date, JSON, Object, String, console };
  vm.createContext(ctx);
  vm.runInContext(grab(APP, 'applyPunchCorrection'), ctx);
  return (manual, device, req) => {
    ctx.manualRecords = JSON.parse(JSON.stringify(manual || {}));
    ctx.recIndex = device || {};
    ctx.applyPunchCorrection(req);
    return ctx.manualRecords;
  };
})();

const NAME = 'Shyam Lal ESS';
const DAY = '2026-12-02';
const KEY = NAME + '|' + DAY;
const REQ = { id: 'req_1796358614853_yfm92n', empName: NAME, dateFrom: DAY, dateTo: DAY,
              leaveType: 'PUNCH', punchIn: '09:57', punchOut: '19:00', status: 'approved' };

(async () => {
  /* ---- the morning this is about ---- */
  const clocked = { [KEY]: { 'in': '09:57', out: '', st: 'PR', by: 'self',
                             at: '2026-12-02T04:27:31.329Z', inAt: '2026-12-02T04:27:31.329Z', outAt: '' } };
  {
    const r = await runServer({ req: REQ, manual: clocked });
    check('a day they clocked themselves takes the correction',
      r.man[KEY] && r.man[KEY].out === '19:00' && r.kept === 0, r);
    check('and the day is stamped with the request that corrected it',
      r.man[KEY].reqId === REQ.id, r.man[KEY]);
    check('their own mark stays theirs, so the clock card still offers the button',
      r.man[KEY].by === 'self' && r.man[KEY].inAt === '2026-12-02T04:27:31.329Z', r.man[KEY]);
    check('the in time they clocked is not lost',
      r.man[KEY]['in'] === '09:57', r.man[KEY]);
    check('and the panel would have written the same day',
      JSON.stringify(panel(clocked, {}, REQ)[KEY]['in']) === JSON.stringify(r.man[KEY]['in'])
        && panel(clocked, {}, REQ)[KEY].out === r.man[KEY].out
        && panel(clocked, {}, REQ)[KEY].reqId === r.man[KEY].reqId
        && panel(clocked, {}, REQ)[KEY].by === r.man[KEY].by,
      { panel: panel(clocked, {}, REQ)[KEY], server: r.man[KEY] });
  }
  {
    /* The form asks for the half that was missed. The other half has to come
       from their own mark, which no reader knows about. */
    const half = { id: 'r2', empName: NAME, dateFrom: DAY, dateTo: DAY, leaveType: 'PUNCH',
                   punchIn: '', punchOut: '19:00' };
    const r = await runServer({ req: half, manual: clocked });
    check('asking only for the out time keeps the in time they clocked',
      r.man[KEY]['in'] === '09:57' && r.man[KEY].out === '19:00', r.man[KEY]);
  }
  {
    /* And where they clocked nothing, what the reader saw. */
    const half = { id: 'r3', empName: NAME, dateFrom: DAY, dateTo: DAY, leaveType: 'PUNCH',
                   punchIn: '', punchOut: '19:00' };
    const r = await runServer({ req: half, manual: {}, device: { 'in': '09:58', out: '' } });
    check('with nothing clocked, the reader’s own in time fills the gap',
      r.man[KEY]['in'] === '09:58' && r.man[KEY].out === '19:00', r.man[KEY]);
    check('and a day nobody had marked is not pretended to be theirs',
      r.man[KEY].by === undefined, r.man[KEY]);
  }
  {
    /* Whoever pressed Approve was looking at the times being asked for and
       said yes to them. Refusing to write over what was there meant a
       correction could be approved, acknowledged, and change nothing. */
    const office = { [KEY]: { 'in': '10:30', out: '18:00', st: 'PR' } };
    const r = await runServer({ req: REQ, manual: office });
    check('a day the office typed by hand takes the approval too',
      r.man[KEY]['in'] === '09:57' && r.man[KEY].out === '19:00' && r.kept === 0, r);
    check('and what it replaced is kept, so undoing it restores the day',
      r.man[KEY].was && r.man[KEY].was.out === '18:00', r.man[KEY]);
  }
  {
    const other = { [KEY]: { 'in': '10:30', out: '18:00', st: 'PR', reqId: 'some_other_request' } };
    const r = await runServer({ req: REQ, manual: other });
    check('so does one another request had corrected',
      r.man[KEY].out === '19:00' && r.man[KEY].was.reqId === 'some_other_request', r.man[KEY]);
  }
  {
    /* Their own mark is carried forward, stamp and all, rather than put
       aside: it is not replaced by the correction, it is completed by it. */
    const r = await runServer({ req: REQ, manual: clocked });
    check('a day they clocked themselves needs nothing put aside',
      r.man[KEY].was === undefined && r.man[KEY].by === 'self', r.man[KEY]);
  }
  {
    const mine = { [KEY]: { 'in': '09:57', out: '18:00', st: 'PR', reqId: REQ.id } };
    const r = await runServer({ req: REQ, manual: mine });
    check('but this request may write its own day again',
      r.man[KEY].out === '19:00' && r.kept === 0, r);
  }
  {
    const r = await runServer({ req: REQ, manual: clocked, locked: { '2026-12': true } });
    check('a month whose pay has been run is left alone, and said to be',
      r.man[KEY].out === '' && r.skipped === 1 && r.kept === 0, r);
  }
  {
    /* Nothing on the day at all: the plain case, which always worked. */
    const r = await runServer({ req: REQ, manual: {} });
    check('an untouched day takes the times as asked',
      r.man[KEY]['in'] === '09:57' && r.man[KEY].out === '19:00' && r.man[KEY].st === 'PR', r.man[KEY]);
  }
  {
    const empty = { id: 'r4', empName: NAME, dateFrom: DAY, dateTo: DAY, leaveType: 'PUNCH',
                    punchIn: '', punchOut: '' };
    const r = await runServer({ req: empty, manual: {} });
    check('a correction that names no time at all marks the day absent',
      r.man[KEY].st === 'AB', r.man[KEY]);
  }
  {
    /* A reading that cannot be had is not a reason to lose the correction. */
    const store = { manualRecords: '{}' };
    const fn = new Function('req', 'locked', 'p', 'client', 'read', 'write', 'parseJson', 'out',
      'return (async () => { let kept = 0, skipped = 0; ' + BRANCH + ' out.kept = kept; })();');
    const out = {};
    await fn(REQ, {}, { org: 1 }, { query: async () => { throw new Error('no db'); } },
      async k => store[k], async (k, b, a) => { store[k] = a; },
      t => JSON.parse(t), out);
    check('a reading that fails does not cost the day its correction',
      JSON.parse(store.manualRecords)[KEY].out === '19:00', store.manualRecords);
  }

  /* ---- and the two doors are one rule ---- */
  check('the server tells a clocked day from a typed one, as the panel does',
    /const ownClock = !!\(cur && cur\.by === 'self'\);/.test(SRV)
      && /var ownClock = !!\(cur && cur\.by === 'self'\);/.test(APP), null);
  check('neither door refuses a day any more',
    !/reqId !== req\.id && !ownClock\) kept/.test(SRV)
      && !/already has a manual entry, so the punch/.test(APP), null);
  check('both put aside what they wrote over, in the same words',
    /if \(cur && !ownClock && cur\.reqId !== req\.id\) next\.was = cur;/.test(SRV)
      && /if\(cur && !ownClock && cur\.reqId !== req\.id\) next\.was = cur;/.test(APP), null);
  check('and undoing an approval puts that day back rather than emptying it',
    /if\(pm\.was\) manualRecords\[pk\] = pm\.was;/.test(APP), null);
  /* The one thing an approval does not move. Not a view about whose mark
     wins: the pay for that month has been run. */
  check('a locked month is still the one refusal',
    /if \(locked\[req\.dateFrom\.slice\(0, 7\)\]\) skipped\+\+;/.test(SRV), null);

  console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nSOME FAILED');
  process.exitCode = results.every(Boolean) ? 0 : 1;
})();
