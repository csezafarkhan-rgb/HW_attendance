'use strict';
/* Email, through Resend.
 *
 * Two kinds of message go out. The daily one is attendance alone: the day's
 * figures, the people shown on the portal and their times, with the same
 * picture the HD Screenshot button makes attached. The other is leave: what is
 * waiting for a decision and what was taken without a request, each with
 * Approve and Reject buttons, so a decision can be made from the phone without
 * signing in. A request raised during the day is sent on its own the same way.
 *
 * A button is a signed link, not a session: the link says which request, which
 * decision, which organisation and when it expires, and it is signed with
 * SESSION_SECRET. It opens a page that asks once and acts on the button there,
 * so a mail scanner following links cannot approve anything. The link also
 * carries the request's state at the time it was sent, so a link for a decision
 * already made is refused rather than quietly redoing it.
 *
 * Settings live in the kv key `mailSettings`; nothing here is sent unless
 * RESEND_API_KEY and RESEND_FROM are set.
 */
const crypto = require('crypto');

const API = 'https://api.resend.com/emails';

function conf() {
  return {
    key: String(process.env.RESEND_API_KEY || '').trim(),
    from: String(process.env.RESEND_FROM || '').trim(),
    replyTo: String(process.env.RESEND_REPLY_TO || '').trim()
  };
}
function ready() { const c = conf(); return !!(c.key && c.from); }

/* Where the site is, for the links in an email. Render sets the first one. */
/* Where a link in a message points.

   APP_URL comes first, and that order matters. Render sets
   RENDER_EXTERNAL_URL itself, to the onrender.com address it gave the service
   - so while that was read first, a site with a domain of its own could never
   use it: every Approve button and every "open the dashboard" went to the
   hosting address instead, and after a move to a new host, to the wrong one.

   An address somebody has set on purpose beats one the platform filled in. */
function baseUrl() {
  return String(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
}

/* Resend's API. Returns {ok, id} or {ok:false, error} - a failed email must
   never take a request or a scheduled job down with it. */
/* While the office is trying something out, every message can be made to go to
   one address and nobody else's. Set MAIL_TEST_TO and nothing reaches an
   employee, an approver or an admin until it is unset again.

   Done here rather than at each of the places that send, because there are a
   dozen of those and one of them would eventually be missed - and the one that
   was missed would be the one that wrote to the whole office. */
function testRecipient() {
  const a = String(process.env.MAIL_TEST_TO || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a) ? a : '';
}

async function send(msg) {
  const c = conf();
  if (!c.key || !c.from) return { ok: false, error: 'RESEND_API_KEY or RESEND_FROM is not set' };
  const seen = {};
  const to = (Array.isArray(msg.to) ? msg.to : [msg.to]).filter(Boolean)
    .filter(function (e) { const k = String(e).toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; });
  if (!to.length) return { ok: false, error: 'no recipients' };
  /* Held back: the message is built for the people it names, and then sent to
     the one address instead, carrying a line that says who it was for. The
     testing is still worth something that way - the message is the real one. */
  const held = testRecipient();
  const wouldHaveGone = held
    ? (to.join(', ')
       + ((Array.isArray(msg.cc) ? msg.cc : (msg.cc ? [msg.cc] : [])).filter(Boolean).length
           ? (' \u00b7 cc ' + (Array.isArray(msg.cc) ? msg.cc : [msg.cc]).filter(Boolean).join(', '))
           : ''))
    : '';
  const body = {
    from: c.from,
    to: held ? [held] : to,
    subject: (held ? '[test] ' : '') + String(msg.subject || '(no subject)'),
    html: held ? testBanner(wouldHaveGone) + (msg.html || '') : (msg.html || ''),
    text: msg.text || stripHtml(msg.html || '')
  };
  if (c.replyTo) body.reply_to = c.replyTo;
  /* An address written in both boxes is one person, and Resend would send
     them the message twice over. The TO line wins. */
  const cc = (Array.isArray(msg.cc) ? msg.cc : (msg.cc ? [msg.cc] : [])).filter(Boolean)
    .filter(function (e) { const k = String(e).toLowerCase(); if (seen[k]) return false; seen[k] = 1; return true; });
  if (cc.length && !held) body.cc = cc;
  /* Resend takes an attachment as base64 in `content`. The daily message
     carries the same picture the HD Screenshot button makes. */
  /* A daily report to the same people, every day, reads to a spam filter as
     bulk mail unless it says how to stop it. These two headers are what Gmail
     and Yahoo ask for, and they cost nothing: the address they point at is the
     one that already receives replies. */
  const unsub = c.replyTo || c.from.replace(/^.*<|>.*$/g, '');
  if (unsub) {
    body.headers = Object.assign({
      'List-Unsubscribe': '<mailto:' + unsub + '?subject=unsubscribe>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
    }, msg.headers || {});
  } else if (msg.headers) {
    body.headers = msg.headers;
  }
  if (Array.isArray(msg.attachments) && msg.attachments.length) {
    body.attachments = msg.attachments.slice(0, 3).map(function (a) {
      return { filename: String(a.filename || 'attachment'), content: String(a.content || '') };
    });
  }
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch(API, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal
    }).finally(() => clearTimeout(t));
    const j = await r.json().catch(() => null);
    if (!r.ok) return { ok: false, error: (j && (j.message || j.name)) || ('Resend answered ' + r.status) };
    return { ok: true, id: j && j.id };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

/* What became of a message, as against what it was asked to do.

   `send` answers the moment Resend accepts the request, and acceptance is not
   arrival: an address the account holds back - one that bounced once, or that
   somebody marked as spam - is dropped without a word, and the answer is still
   a cheerful id. The log wrote that down as ok for months.

   So ask afterwards. The recipients that come back are the ones Resend
   actually used; anything the send named and this does not is an address the
   message never reached. */
async function lookup(id) {
  const c = conf();
  if (!c.key) return { ok: false, error: 'RESEND_API_KEY is not set' };
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{7,79}$/.test(String(id || ''))) return { ok: false, error: 'not a message id' };
  const list = v => (Array.isArray(v) ? v : (v ? [v] : [])).map(String).filter(Boolean);
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch(API + '/' + encodeURIComponent(id), {
      headers: { 'Authorization': 'Bearer ' + c.key },
      signal: ctl.signal
    }).finally(() => clearTimeout(t));
    const j = await r.json().catch(() => null);
    if (!r.ok) return { ok: false, error: (j && (j.message || j.name)) || ('Resend answered ' + r.status) };
    return { ok: true, to: list(j && j.to), cc: list(j && j.cc),
             event: String((j && j.last_event) || ''), at: String((j && j.created_at) || '') };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

/* ---------------- signed action links ---------------- */

function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64url(s) { return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }

function signAction(payload, secret) {
  const body = b64url(JSON.stringify(payload));
  const mac = b64url(crypto.createHmac('sha256', String(secret || '')).update(body).digest());
  return body + '.' + mac;
}
/* Returns the payload, or null: a bad signature, a malformed token and an
   expired one are all simply "no". */
function verifyAction(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const want = b64url(crypto.createHmac('sha256', String(secret || '')).update(parts[0]).digest());
  const a = Buffer.from(parts[1]), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload = null;
  try { payload = JSON.parse(unb64url(parts[0])); } catch (e) { return null; }
  if (!payload || typeof payload !== 'object') return null;
  if (!payload.exp || Date.now() > payload.exp) return null;
  return payload;
}
const ACTION_DAYS = 14;
function actionToken(payload, secret) {
  return signAction(Object.assign({ exp: Date.now() + ACTION_DAYS * 86400000 }, payload), secret);
}

/* ---------------- HTML ---------------- */

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function stripHtml(h) {
  return String(h).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

const INK = '#1B2330', SOFT = '#5B6675', LINE = '#E6EBF4', BLUE = '#2F6FE4';

/* The band across the top of a held-back message, so nobody mistakes it for
   one the office has actually been sent. */
function testBanner(wouldHaveGone) {
  return '<div style="font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#7C2D12;'
    + 'color:#fff;padding:10px 14px;font-size:12.5px;line-height:1.5;">'
    + '<b>Testing \u2014 held back.</b> Nobody else was sent this. '
    + (wouldHaveGone ? ('It was addressed to ' + esc(wouldHaveGone) + '.') : '')
    + '<br>Unset <b>MAIL_TEST_TO</b> on the server to let messages reach them again.'
    + '</div>';
}

/* How wide a message may be built. 720 is the ordinary width; a day with six
   summary cards on it asks for more, because the alternative is either lines
   lying across their neighbours or the cards broken over two rows, and the
   office reads the day at a glance or not at all. The ceiling is where a mail
   client stops being reliable about it; max-width still keeps a phone
   honest, so a wide message folds rather than scrolls sideways. */
const MAIL_WIDTH = 720, MAIL_WIDTH_MAX = 1040;
function mailWidth(want) {
  const n = Math.round(Number(want) || 0);
  if (!isFinite(n) || n <= MAIL_WIDTH) return MAIL_WIDTH;
  return Math.min(n, MAIL_WIDTH_MAX);
}
/* The company's mark at the top of the bar, where there is one.

   Fetched from the site rather than carried in the message: a picture built
   into the HTML is not drawn at all by most mail clients, which is why the
   attendance screenshot already works this way.

   On a white chip, because the logo offices upload is a mark on white paper -
   dropped straight onto the dark bar it reads as a sticker, and a chip says
   the white is meant. A client with pictures turned off, which is Outlook out
   of the box, shows the chip empty: the name and the date beside it are text
   and say everything the message needs to say. */
function markChip(url) {
  if (!url) return '';
  return '<td width="56" valign="middle" style="padding-right:14px;">'
    + '<table role="presentation" cellpadding="0" cellspacing="0" bgcolor="#ffffff" '
    +   'style="background:#fff;border-radius:10px;">'
    + '<tr><td style="padding:6px;line-height:0;">'
    + '<img src="' + esc(url) + '" width="30" height="30" alt="" '
    +   'style="display:block;width:30px;height:30px;border:0;">'
    + '</td></tr></table></td>';
}
function layout(title, subtitle, blocks, width, mark) {
  const W = mailWidth(width);
  const head = '<div style="font-size:16px;font-weight:700;letter-spacing:.2px;">' + esc(title) + '</div>'
    + (subtitle ? ('<div style="font-size:12.5px;opacity:.75;margin-top:3px;">' + esc(subtitle) + '</div>') : '');
  /* The charset is declared in the message itself as well as in the headers
     the sender sets: a client that guesses instead of reading them turns every
     curly apostrophe into mojibake. */
  return '<!doctype html><html><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'
    + '<body style="margin:0;padding:0;background:#F3F6FB;">'
    /* Word paints a cell from its bgcolor attribute, not from a style, so
        every coloured area carries both. */
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F3F6FB" '
    +   'style="background:#F3F6FB;padding:24px 12px;">'
    + '<tr><td align="center">'
    /* 640 was the old safe width for a mail client, and the cards have
       outgrown it: three of them across that leaves each about two hundred
       pixels, which is a name and a time and nothing more. 720 is the
       ordinary width now, and a message whose cards need more says so. */
    + '<table role="presentation" width="' + W + '" cellpadding="0" cellspacing="0" bgcolor="#ffffff" '
    +   'style="width:' + W + 'px;max-width:100%;background:#fff;'
    +   'border:1px solid ' + LINE + ';border-radius:14px;overflow:hidden;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">'
    + '<tr><td bgcolor="' + INK + '" style="padding:18px 22px;background:' + INK + ';color:#fff;">'
    +   (mark
          ? ('<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
             + markChip(mark) + '<td valign="middle">' + head + '</td></tr></table>')
          : head)
    + '</td></tr>'
    + '<tr><td style="padding:18px 22px;color:' + INK + ';font-size:14px;line-height:1.5;">' + blocks.join('') + '</td></tr>'
    + '<tr><td style="padding:14px 22px;border-top:1px solid ' + LINE + ';color:' + SOFT + ';font-size:11.5px;">'
    +   'Sent by the attendance dashboard. Buttons in this email ask once before they do anything.'
    +   '<br>If this landed in spam, please mark it <b>Not spam</b> so the next one reaches you.'
    + '</td></tr>'
    + '</table></td></tr></table></body></html>';
}

/* Text with the line breaks somebody typed into it. Outlook renders mail
   with Word's engine, which ignores white-space:pre-line entirely - every
   message that relied on it arrived as one run-on paragraph, signature and
   all. The breaks are written as tags instead. */
function lines(t) {
  return esc(t).replace(/\r?\n/g, '<br>');
}
/* A button Outlook can draw. Word's engine ignores the margin on an
   inline-block, so two of these drawn as styled links came out welded
   together - "ApproveReject" - and it recolours a link it has not been told
   about firmly enough, which is how a white label on a dark button arrived as
   purple on dark.

   So the colour is on a table cell, where Word honours it, the padding is the
   cell's, and the label carries its own colour inside the link as well as on
   it. The table is inline-block for every other client, which keeps the pair
   side by side; Word stacks them instead, which is the right way round - a
   little further apart rather than touching. */
function button(href, label, kind) {
  const bg = kind === 'approve' ? '#137A3B' : kind === 'reject' ? '#B3261E' : '#33415C';
  return '<table role="presentation" border="0" cellpadding="0" cellspacing="0" '
    + 'style="display:inline-block;vertical-align:top;margin:0 8px 8px 0;border-collapse:separate;">'
    + '<tr><td bgcolor="' + bg + '" style="background:' + bg + ';border-radius:8px;padding:9px 18px;'
    +   'mso-padding-alt:9px 18px;">'
    + '<a href="' + esc(href) + '" style="color:#ffffff;text-decoration:none;font-size:13px;'
    +   'font-weight:600;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;line-height:1.2;'
    +   'mso-line-height-rule:exactly;">'
    + '<span style="color:#ffffff;text-decoration:none;">' + esc(label) + '</span></a>'
    + '</td></tr></table>';
}
function pill(text, colour) {
  return '<span style="display:inline-block;padding:1px 8px;border-radius:20px;font-size:11.5px;font-weight:600;'
    + 'background:' + colour + '22;color:' + colour + ';">' + esc(text) + '</span>';
}
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const WEEKDAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
/* Dates as the office writes them: 24 Sep' 2026, with the weekday in front
   where a message is about one particular day. */
function fmtDay(iso, withWeekday) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const day = (+m[3]) + ' ' + MONTHS[+m[2] - 1] + '’ ' + m[1];
  return withWeekday ? (WEEKDAYS[d.getUTCDay()] + ', ' + day) : day;
}
function dateRange(from, to) {
  return from === to ? fmtDay(from) : (fmtDay(from) + ' → ' + fmtDay(to));
}
/* Times are read at a glance on a phone, so they carry am/pm as the grid does:
   9:33 reads as 9:33 AM, 16:17 as 4:17 PM. */
/* Minutes, said the way somebody would say them: under an hour in minutes, an
   hour or more in hours and minutes. The dashboard says it the same way. */
function minsSaid(m) {
  m = Math.round(Math.abs(+m || 0));
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
}
function clock(t) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '').trim());
  if (!m) return String(t || '');
  let h = +m[1];
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12; if (h === 0) h = 12;
  return h + ':' + m[2] + ' ' + ap;
}

/* What each message says before anybody changes it. The same braces work in
   the subject, the greeting and the sign-off, so a name or a date can be
   written into any of them. */
const DEFAULT_TEXT = {
  /* A late arrival somebody answered for themselves. The words are the
     office's to change like every other message here, so the ones it comes
     with are shown in the boxes rather than hidden behind them. */
  /* A late arrival somebody answered for themselves. The words are the
     office's to change like every other message here, so the ones it comes
     with are shown in the boxes rather than hidden behind them. */
  /* The same arrangement as the excused mark, and a different message: what
     the office wants to see here is which hours, and which they were. */
  shiftChange: {
    subject: 'Shift changed \u00b7 {who} \u00b7 {date}',
    intro: 'Dear Team,\n\nSomebody has set their own hours for a day. Nothing is being asked of '
      + 'you \u2014 it is already on the record, and it is that one day only.',
    footer: 'Best regards,\n{org}'
  },
  /* A day spent out of the building. The same arrangement again: it is on the
     record the moment it is made, and what the office wants to see here is
     where somebody went and that the day still counts as worked. */
  visitMark: {
    subject: 'Out on a visit \u00b7 {who} \u00b7 {date}',
    intro: 'Dear Team,\n\nSomebody has marked themselves out on a visit for a day. Nothing is '
      + 'being asked of you \u2014 it is already on the record, and the day is credited as a '
      + 'working day.',
    footer: 'Best regards,\n{org}'
  },
  /* And the third of them: part of a day taken rather than asked for. The
     same arrangement again, and again a different message - what the office
     wants to see here is how much of the day went and off whose leave. */
  partDay: {
    subject: '{kind} taken \u00b7 {who} \u00b7 {date}',
    intro: 'Dear Team,\n\nSomebody has taken part of a day off. Nothing is being asked of you '
      + '\u2014 a short leave or a half day does not wait for a decision, and the leave is '
      + 'already counted as it reads below.',
    footer: 'Best regards,\n{org}'
  },
  /* A word to one person about their own card, and to nobody else.

     Every other message here is the office being told something. This one is
     a person being reminded to do a thing only they can do, so it is short,
     it is theirs alone, and it does not carry the apparatus of a report. */
  /* What one person still owes the record. Theirs alone, so it opens with
     their name and asks for nothing from anybody else. */
  remind: {
    subject: '{n} thing(s) waiting on you \u00b7 {date}',
    intro: 'Hi {who},\n\nA few days on your record still need something from you. '
      + 'None of it changes what is already counted \u2014 it is the reason that is '
      + 'missing, and it is quicker to give now than to be asked for at the end of '
      + 'the month.',
    footer: 'Best regards,\n{org}'
  },
  excused: {
    subject: 'Late excused \u00b7 {who} \u00b7 {date}',
    intro: 'Dear Team,\n\n{who} has marked their own late arrival as excused and said why. '
      + 'Nothing is being asked of you \u2014 it is already on the record, and can be '
      + 'changed on the day itself if it is wrong.',
    footer: 'Best regards,\n{org}'
  },
  daily: {
    subject: 'Attendance \u00b7 {date}',
    intro: 'Dear Team,\n\nPlease find today\u2019s attendance record below.',
    footer: 'Best regards,\n{org}'
  },
  leave: {
    firstIntro: 'Dear {approver},\n\nA leave request is waiting for your word before it goes to the '
      + 'management for final approval. Approve or reject it from the buttons below.',
    subject: 'Leave \u00b7 {n} waiting for a decision',
    /* Greeted by name, because one set of words goes to several different
       people - leave is gathered by whoever may decide it, a message each -
       and the first thing any of them looks for is that it is addressed to
       them. {approver} is whoever this copy is going to. */
    intro: 'Dear {approver},\n\nThe leave below is waiting for a decision. Approve or reject it from the buttons \u2014 each asks once before it does anything.',
    footer: 'Best regards,\n{org}'
  },
  /* A correction asks for a reading on the clock to be put right. It takes no
     day, costs no balance and waits on nobody's leave - so it says none of
     those things, and says instead the one thing it is for. */
  punch: {
    subject: 'Punch correction \u00b7 {name} \u00b7 {dates}',
    intro: 'Dear {approver},\n\nThe time below was missed on the record and is waiting '
      + 'for a decision. Approving it writes the times shown onto that day; no leave is '
      + 'taken and no balance changes. Approve or reject it from the buttons \u2014 each '
      + 'asks once before it does anything.',
    footer: 'Best regards,\n{org}'
  },
  decision: {
    subject: 'Your {kind} \u00b7 {dates} \u00b7 {decision}',
    introYes: 'Dear {name},\n\nYour leave has been approved. The days below are on the record.',
    introNo: 'Dear {name},\n\nYour leave was not approved. Please speak to your manager if that is not what you expected.',
    /* The same answer, for a request that took no day. */
    introPunchYes: 'Dear {name},\n\nYour punch correction has been approved. The times below '
      + 'are now on your record for that day.',
    introPunchNo: 'Dear {name},\n\nYour punch correction was not approved, so the day stands as '
      + 'it was. Please speak to your manager if that is not what you expected.',
    footer: 'Best regards,\n{org}'
  },
  month: {
    subject: 'Attendance \u00b7 {month}',
    intro: 'Dear Team,\n\nPlease find the full attendance record for {month} attached as a spreadsheet.',
    footer: 'Best regards,\n{org}'
  },
  holiday: {
    subject: 'Holiday \u00b7 {name} \u00b7 {date}',
    intro: 'Dear Team,\n\nA holiday is coming up. Please plan your work around it.',
    footer: 'Best regards,\n{org}'
  },
  /* What everybody wrote they did. Kept here with the rest so the settings
     panel can fill its boxes with it: what is on screen is then what goes out,
     and it can be edited from there. */
  tasks: {
    subject: 'Work done \u00b7 {date}',
    intro: 'Dear Team,\n\nHere is what the team worked on today.',
    footer: 'Best regards,\n{org}'
  }
};
/* {name} {date} {days} {org} and the rest, wherever they are written. */
function fillText(text, values) {
  return String(text || '').replace(/\{(\w+)\}/g, function (m, k) {
    return (k in values) ? String(values[k]) : m;
  });
}

const KIND_NAME = {
  CL: 'Casual leave', Sick: 'Sick leave', Other: 'Leave', WFH: 'Work from home',
  VISIT: 'Client visit', HALF: 'Half day', SHORT: 'Short leave', THREEQ: 'Three-quarter day',
  PUNCH: 'Punch correction'
};
function kindName(t) { return KIND_NAME[t] || String(t || 'Leave'); }

/* One request, with its two buttons. `links` is {approve, reject}. */
/* ---- the year behind one request ----
   An approver reading this has the dates and nothing else; the decision is in
   the year behind them. Three cards say what is left and out of what - a
   figure on its own says nothing, since 3.08 is generous or nearly spent
   depending - twelve boxes say what sort of year it has been, and the table
   says exactly how much went where.

   Every part of it is a table with a bgcolor, because this is read in Outlook
   as often as anywhere else and Word's engine draws little else. */
function leaveRecordBlock(o) {
  const rec = o && o.record;
  const away = (o && o.away) || [];
  if (!rec && !away.length) return '';
  const SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const FULL = ['January','February','March','April','May','June','July','August',
                'September','October','November','December'];
  const n2 = v => (Math.round((Number(v) || 0) * 100) / 100);
  const dash = '<span style="color:#C3CCDA;">&ndash;</span>';
  const out = [];

  if (rec) {
    /* What is left, out of what, with the part already used drawn as a bar:
       the eye takes the ratio before it reads either number. */
    const card = (label, b, colour, tint) => {
      const of = n2(b.of), used = n2(b.used);
      const pct = of > 0 ? Math.max(2, Math.min(100, Math.round(used / of * 100))) : 2;
      return '<td width="33%" valign="top" bgcolor="' + tint + '" style="background:' + tint
        + ';border:1px solid ' + LINE + ';border-radius:10px;padding:10px 12px;">'
        + '<div style="font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;'
        +   'color:' + SOFT + ';">' + esc(label) + '</div>'
        + '<div style="margin-top:3px;"><span style="font-size:21px;font-weight:700;color:' + INK
        +   ';">' + n2(b.left).toFixed(2) + '</span>'
        +   '<span style="font-size:12px;color:' + SOFT + ';"> left of ' + of.toFixed(2) + '</span></div>'
        + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        +   'style="margin-top:7px;border-collapse:collapse;"><tr>'
        +   '<td width="' + pct + '%" bgcolor="' + colour + '" style="background:' + colour
        +     ';height:7px;font-size:0;line-height:0;">&nbsp;</td>'
        +   '<td bgcolor="#DCE4EF" style="background:#DCE4EF;height:7px;font-size:0;line-height:0;">'
        +     '&nbsp;</td></tr></table>'
        + '<div style="font-size:11px;color:' + SOFT + ';margin-top:5px;">' + used.toFixed(2)
        +   ' used so far</div></td>';
    };
    out.push('<table role="presentation" width="100%" cellpadding="0" cellspacing="5" border="0"><tr>'
      + card('Casual', rec.cl || {}, BLUE, '#F4F8FF')
      + card('Sick', rec.sl || {}, '#8FB4E8', '#F4F8FF')
      + card('All leave', rec.all || {}, '#E0A93B', '#FFF9EC')
      + '</tr></table>');

    const months = Array.isArray(rec.months) ? rec.months : [];
    const dayOf = {};
    (rec.days || []).forEach(d => {
      const mi = Number(String(d.d).slice(5, 7)) - 1;
      if (!(mi >= 0 && mi < 12)) return;
      (dayOf[mi] = dayOf[mi] || []).push(d);
    });
    /* The day and the month, without the year: the heading says which year
       this is, and repeating it on every date is noise in a narrow cell. */
    const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const shortDay = iso => {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
      return m ? (Number(m[3]) + ' ' + MON[Number(m[2]) - 1]) : String(iso || '');
    };
    const said = mi => (dayOf[mi] || []).map(d => shortDay(d.d)
      + (Number(d.n) === 0.5 ? ' &frac12;' : '')).join(', ');

    /* The glance. A year reads faster as twelve squares than as twelve rows. */
    out.push(label('The year at a glance'));
    let grid = '<table role="presentation" width="100%" cellpadding="0" cellspacing="4" border="0">';
    for (let row = 0; row < 3; row++) {
      grid += '<tr>';
      for (let c = 0; c < 4; c++) {
        const i = row * 4 + c, pair = months[i] || [0, 0], d = n2(pair[0] + pair[1]), on = d > 0;
        grid += '<td width="25%" align="center" bgcolor="' + (on ? '#EAF2FE' : '#FAFBFD')
          + '" style="background:' + (on ? '#EAF2FE' : '#FAFBFD') + ';border:1px solid '
          + (on ? '#C8DCF7' : LINE) + ';border-radius:8px;padding:7px 4px;">'
          + '<div style="font-size:9.5px;letter-spacing:.05em;text-transform:uppercase;color:'
          + SOFT + ';">' + SHORT[i] + '</div>'
          + '<div style="font-size:16px;font-weight:700;color:' + (on ? INK : '#C9D2DE') + ';">'
          + (on ? d : '&ndash;') + '</div>'
          + '<div style="font-size:10px;color:' + SOFT + ';">' + (on ? said(i) : '&nbsp;')
          + '</div></td>';
      }
      grid += '</tr>';
    }
    out.push(grid + '</table>');

    /* The figures, for the months anything happened in. */
    const td = extra => 'padding:6px 8px;border:1px solid ' + LINE + ';font-size:12.5px;' + (extra || '');
    let rows = '', totCl = 0, totSl = 0;
    months.forEach((pair, i) => {
      const cl = n2(pair[0]), sl = n2(pair[1]);
      totCl += cl; totSl += sl;
      if (!(cl || sl)) return;
      rows += '<tr><td style="' + td() + '"><b>' + FULL[i] + '</b></td>'
        + '<td align="center" style="' + td() + '">' + (cl || dash) + '</td>'
        + '<td align="center" style="' + td() + '">' + (sl || dash) + '</td>'
        + '<td align="center" style="' + td() + '"><b>' + n2(cl + sl) + '</b></td>'
        + '<td style="' + td('color:' + SOFT + ';') + '">' + (said(i) || '&nbsp;') + '</td></tr>';
    });
    if (rows) {
      out.push(label('Month by month'));
      const head = ['Month', 'Casual', 'Sick', 'Days', 'Which days'];
      const foot = (c, a) => '<td bgcolor="#FFF9EC" align="' + a + '" style="background:#FFF9EC;'
        + td() + '">' + c + '</td>';
      out.push('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
        + 'style="border-collapse:collapse;"><tr>'
        + head.map((h, i) => '<td bgcolor="#F2F6FC" align="' + (i > 0 && i < 4 ? 'center' : 'left')
            + '" style="background:#F2F6FC;padding:5px 8px;border:1px solid ' + LINE
            + ';font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:'
            + SOFT + ';">' + h + '</td>').join('') + '</tr>'
        + rows
        + '<tr>' + foot('<b>Year so far</b>', 'left') + foot('<b>' + n2(totCl) + '</b>', 'center')
        + foot('<b>' + n2(totSl) + '</b>', 'center') + foot('<b>' + n2(totCl + totSl) + '</b>', 'center')
        + foot('<span style="color:' + SOFT + ';">of ' + n2((rec.all || {}).of).toFixed(2)
            + ' earned</span>', 'left') + '</tr></table>');
    } else {
      out.push('<div style="font-size:12.5px;color:' + SOFT + ';margin-top:8px;">'
        + 'No leave taken this year.</div>');
    }
  }

  /* The one thing an approver cannot see from the request itself: who else is
     already off on the day being asked for.

     Their other requests used to be listed under it - "also waiting from them:
     18 Aug, casual leave - 13 Aug, casual leave" - which is not a thing this
     decision turns on. Every one of those is its own message with its own two
     buttons, and naming them here read as a reason to think twice about the
     one actually being asked, which it is not. */
  if (away.length) {
    out.push('<div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:#FFF7E8;'
      + 'border:1px solid #F0DCB4;color:#6B4E12;font-size:12.5px;">'
      + (function () {
          /* Who else is away is read to answer one question - can the day be
             covered - and a name on that line is taken to mean a day without
             them. Somebody on a short leave is in for most of it, and listing
             them beside a full day off answers the question wrongly in the
             direction that matters: it says the office is two people down
             when it is one.

             Older callers hand this a list of names. Those are days off, as
             they always were. */
          const one = a => (a && typeof a === 'object') ? a : { name: a, part: false };
          const all = away.map(one);
          const listOf = (who, is, has) => esc(who.slice(0, 6).map(a => a.name).join(', '))
            + (who.length > 6 ? (' and ' + (who.length - 6) + ' more') : '')
            + (who.length === 1 ? is : has);
          const full = all.filter(a => !a.part), part = all.filter(a => a.part);
          return (full.length ? ('<b>' + listOf(full, ' is', ' are') + ' already off then.</b>') : '')
            + (part.length ? ('<div style="font-size:11.5px;margin-top:'
                + (full.length ? '2px' : '0') + ';">' + listOf(part, ' has', ' have')
                + ' part of that day off.</div>') : '');
        })()
      + '</div>');
  }
  if (rec && o.asOf) {
    out.push('<div style="font-size:11px;color:' + SOFT + ';margin-top:7px;">Days and dates from the '
      + 'record. Balances as the dashboard had them on ' + esc(fmtDay(String(o.asOf).slice(0, 10)))
      + '.</div>');
  }
  return '<div style="margin:12px 0 2px;padding-top:10px;border-top:1px solid ' + LINE + ';">'
    + '<div style="font-size:10.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;'
    +   'color:' + SOFT + ';margin-bottom:7px;">Their leave record'
    +   (rec && rec.year ? (' &middot; ' + esc(rec.year)) : '') + '</div>'
    + out.join('') + '</div>';
}
function label(t) {
  return '<div style="font-size:10px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;'
    + 'color:' + SOFT + ';margin:14px 0 6px;">' + esc(t) + '</div>';
}
/* How much time is being asked for. Two dates say when it starts and when it
   ends and leave whoever is deciding to count the days between them, which is
   the one number they are weighing.

   Not said for a part day: a half day says how much it is in its own name, and
   "Half day · ½ day" says it twice. */
function dayCount(req) {
  const t = String(req.leaveType || req.type || '');
  if (t === 'HALF' || t === 'SHORT' || t === 'THREEQ') return '';
  /* A correction is about one day's clock, not about a day being taken. "1
     day" beside it reads as a day of leave, which is the one thing it is
     not. */
  if (t === 'PUNCH') return '';
  const a = new Date(String(req.dateFrom) + 'T00:00:00Z');
  const b = new Date(String(req.dateTo || req.dateFrom) + 'T00:00:00Z');
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return '';
  let n = Math.round((b - a) / 86400000) + 1;
  if (n < 1) n = 1;
  return n + (n === 1 ? ' day' : ' days');
}
/* The times a punch correction is actually asking for.

   The whole of what the decision turns on, and the message carried none of
   it: whoever opened it was shown a name, a date, a sentence of apology and a
   year of leave balances, and had to go to the dashboard to find out what
   times were being claimed. One of the two may be missing - somebody who
   punched in and forgot to punch out corrects the one end - so the end that
   stands is said to stand rather than left blank for a reader to guess at. */
function punchTimes(req) {
  const a = String(req.punchIn || '').trim(), b = String(req.punchOut || '').trim();
  if (!a && !b) return '';
  const cell = (label, v) =>
    '<td style="padding:0 18px 0 0;vertical-align:top;">'
    + '<div style="font-size:10.5px;font-weight:700;letter-spacing:.07em;'
    +   'text-transform:uppercase;color:' + SOFT + ';">' + esc(label) + '</div>'
    + '<div style="font-size:16px;font-weight:700;color:' + INK + ';margin-top:2px;">'
    +   (v ? esc(clock(v)) : '<span style="font-size:13px;font-weight:600;color:' + SOFT
              + ';">unchanged</span>') + '</div></td>';
  return '<div style="border:1px solid ' + LINE + ';border-radius:8px;padding:10px 12px;'
    + 'margin:0 0 9px;background:#F7F9FC;">'
    + '<div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;'
    +   'color:' + SOFT + ';margin-bottom:6px;">The times they are asking for</div>'
    + '<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
    +   cell('In', a) + cell('Out', b)
    + '</tr></table></div>';
}
/* Who decided it, said the way a person is said: "Nitish Kumar
   (nitish@homeweavers.net)" where the name is known, and the address alone
   where it is not.

   What is stored against a decision is the sign-in, which here is an email
   address, and the messages printed it raw. So the dashboard named the
   approver - it has had this lookup for a while and uses it on screen - and
   the message that actually reached the person who asked said only
   nitish@homeweavers.net, which is the one place a name was wanted and the
   one place it was missing.

   The address stays beside the name rather than being replaced by it: two
   people can share a first name and nobody shares a sign-in. Returns
   escaped HTML - callers must not escape it again. */
function whoLabel(who, names) {
  const raw = String(who == null ? '' : who).trim();
  if (!raw) return '';
  const map = names || {};
  const key = raw.toLowerCase();
  if (map[key]) return esc(map[key]) + ' (' + esc(raw) + ')';
  /* An older record kept the username rather than the address, and a
     username is the part before the @. */
  if (key.indexOf('@') === -1) {
    const hit = Object.keys(map).find(addr => addr.split('@')[0] === key);
    if (hit) return esc(map[hit]) + ' (' + esc(hit) + ')';
  }
  return esc(raw);
}
function requestCard(req, links, heading, names) {
  /* Leave can be granted in two stages: one person looks at every request first
     and says whether it should go forward, and a super admin then grants it.
     Whoever is being asked for the second word is told who gave the first. */
  const recommended = (req.recommendedBy)
    ? ('<div style="margin:0 0 9px;padding:7px 10px;border-radius:7px;background:#EAF6EE;'
       + 'color:#137A3B;font-size:12.5px;font-weight:600;">&#10003; Approved by '
       + whoLabel(req.recommendedBy, names)
       + (req.recommendedAt ? (' &middot; ' + esc(fmtDay(String(req.recommendedAt).slice(0, 10)))) : '')
       + (req.recommendNote
           ? ('<div style="font-weight:500;margin-top:3px;">&ldquo;'
              + esc(String(req.recommendNote).slice(0, 200)) + '&rdquo;</div>')
           : '')
       + '</div>')
    : '';
  return '<div style="border:1px solid ' + LINE + ';border-left:3px solid ' + BLUE + ';border-radius:10px;padding:12px 14px;margin:0 0 12px;">'
    + (heading ? ('<div style="font-size:11.5px;color:' + SOFT + ';margin-bottom:4px;">' + esc(heading) + '</div>') : '')
    + '<div style="font-weight:700;">' + esc(req.empName) + '</div>'
    + '<div style="color:' + SOFT + ';font-size:13px;margin:2px 0 8px;">'
    +   esc(kindName(req.leaveType || req.type)) + (req.half ? (' · ' + esc(req.half)) : '')
    +   ' · ' + esc(dateRange(req.dateFrom, req.dateTo))
    +   (dayCount(req) ? ('<span style="color:' + INK + ';font-weight:700;"> · '
                          + esc(dayCount(req)) + '</span>') : '')
    + '</div>'
    /* What the person actually typed, which is the whole of what the decision
       turns on. */
    /* What is being asked for comes before why. On a correction the times are
       the request; the sentence underneath is the reason for it. */
    + punchTimes(req)
    + saidBand(req.message, { max: 300, margin: '0 0 9px' })
    + recommended
    /* The year behind the request, where the message carries one. A digest of
       several people does not: it would be one of these a person. And a punch
       correction never does - it takes no day and costs no balance, so a year
       of casual and sick under it is a column of figures the decision cannot
       touch. Refused here as well as upstream, because this card is drawn
       from several places and one of them forgetting would put it back. */
    + ((req.leaveRecord && req.leaveType !== 'PUNCH')
        ? leaveRecordBlock(req.leaveRecord) : '')
    + (links ? ('<div style="margin-top:12px;">'
        + button(links.approve, 'Approve', 'approve')
        + button(links.reject, 'Reject', 'reject') + '</div>') : '')
    + '</div>';
}

/* One of the day's lists - late, shift changed, from home - drawn the way the
   banner above the record draws them. */
function noticeList(title, items, colour) {
  if (!items || !items.length) return '';
  return '<div style="margin:16px 0 0;">'
    + '<div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:' + SOFT + ';'
    +   'padding-bottom:6px;border-bottom:1px solid ' + LINE + ';">' + esc(title) + '</div>'
    + items.map(function (it) {
        return '<div style="display:block;padding:6px 0;border-bottom:1px solid #F1F4F9;font-size:13px;">'
          + '<span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:' + colour + ';margin-right:8px;"></span>'
          + '<b>' + esc(it.name) + '</b>'
          + (it.detail ? ('<span style="color:' + SOFT + ';"> — ' + esc(it.detail) + '</span>') : '')
          + '</div>';
      }).join('')
    + '</div>';
}

/* The daily attendance message. Everything above the table can be turned off
   or reworded from the portal: the note at the top, the three lists the banner
   shows, the picture of the record, and the line at the foot. */
/* Yesterday, measured. The day's own figures say who was in and for how long;
   this says what the day came to at the computer against what the day asked
   for - which is a different question and the one the office keeps asking.

   Both numbers are on the row, not the share they make: "6:55 of 7:45" cannot
   be argued with, where "89%" invites the question what of. The bar is there
   for the shape of the column at a glance, and a message that strips the
   colours out loses nothing but the glance.

   Laid out in nested tables with the widths on the cells, because that is the
   only kind of bar Outlook will draw.

   A name whose reading is a part of a night says so in its own words. Those
   are the nights DeskTime filed under two dates - see deskSeen in the page -
   and a row quietly missing from a list of nine is a question; a row that
   explains itself is not. */
const DESK_TRACK = '#C3CEDE';
/* Hours and minutes, always, so the column reads straight down. minsSaid is
   the right thing in a sentence - "5 min" - and the wrong thing in a column
   where the figure above it is 7:45 and the one it is measured against is
   7:45 as well. */
function deskClock(m) {
  const t = Math.abs(Math.round(+m || 0));
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}
function deskBand(pct) {
  if (pct > 100) return '#2E7D5B';
  return pct >= 75 ? '#2F6FD0' : (pct >= 50 ? '#E0A93B' : '#C9594F');
}
/* Grouped by shift, a card to each, one line to a person.

   The shift was a column on every row, saying the same six words over and
   over; as a card's own heading it is said once, and the width it was taking
   goes to the bar, which is the thing being read. One line a person because
   this block sits under the whole of today's record: every line it spends is
   a line that pushes the record further down the message.

   Cards because the counts at the head of the message are cards and this is
   read in the same glance. Grouped because a night that begins at six in the
   evening has nothing to say to a day that begins at half past nine, and a
   list that mixes them invites the comparison anyway. */
/* One width for every bar in the block, and the band behind a shift.

   DESK_COLS is the whole point of the plan: each shift is its own table,
   and a table left to size itself does it from its own contents. The group
   holding "10:06 AM - 6:53 PM" sized its time column wider than the group
   holding "From home", so its bar column began further right and that
   group's bars sat shifted against the ones above. Every group lays its
   columns out from this one plan now, so a bar begins at the same place on
   every row of the block, whichever shift it belongs to. */
const DESK_BAR_W = 120;
const DESK_COLS = '<colgroup>'
  + '<col style="width:122px">'
  + '<col style="width:112px">'
  + '<col style="width:40px">'
  + '<col style="width:44px">'
  + '<col style="width:' + (DESK_BAR_W + 18) + 'px">'
  + '<col>'
  + '</colgroup>';
/* Two bare numbers next to each other do not say which is which, and the
   block has never had column headings to lean on. So the figures get a
   line of their own, over those two columns only - a full heading row
   across five columns would be a table of contents for a four-line card. */
const DESK_LABELS = '<tr>'
  + '<td></td><td></td>'
  + '<td align="right" style="padding:0 10px 2px 0;font-size:9.5px;'
  +   'line-height:12px;mso-line-height-rule:exactly;color:#8891A0;'
  +   'white-space:nowrap;">total</td>'
  + '<td align="right" style="padding:0 10px 2px 0;font-size:9.5px;'
  +   'line-height:12px;mso-line-height-rule:exactly;color:#8891A0;'
  +   'white-space:nowrap;">inside</td>'
  + '<td></td><td></td>'
  + '</tr>';
const DESK_HEAD = '#EEF2F8';
const DESK_HEAD_INK = '#1F3A5F';
function deskSlotMin(s) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(String(s || ''));
  if (!m) return 48 * 60;                             // no shift set: last
  const ap = (m[3] || '').toUpperCase();
  let h = +m[1];
  if (ap === 'PM') h = (h % 12) + 12;
  else if (ap === 'AM') h = h % 12;
  return h * 60 + (+m[2]);                            // no AM/PM: already 24-hour
}
/* What the day itself says about the row, next to the figure it explains.

   The share is a measurement and says nothing about why: a row reading
   "6:11 of 7:45" is a shortfall on its face, and the office then has to go
   and remember that the man was let in late for a reason, or that the day
   was only ever half a day. Both facts are already on the record - the mark
   on the late arrival, the half day that reduced the 7:45 in the first
   place - so the row carries them and the figure stops being an accusation.

   The colours are the ones this message already spends on exactly these
   facts, rather than a second scheme invented for the block: amber for a
   lateness nobody has answered for, blue where it has been accounted for.
   A part day is blue for the same reason an excused late is - it was agreed,
   and it is the thing that made the owed figure smaller. */
const DESK_OPEN_BG = '#FFF3C4', DESK_OPEN_INK = '#7A5200';
const DESK_OKAY_BG = '#DCE8FB', DESK_OKAY_INK = '#143862';
function deskPill(bg, ink, words) {
  return '<span style="background:' + bg + ';color:' + ink + ';padding:1px 5px;'
    + 'border-radius:3px;font-weight:bold;">' + esc(words) + '</span>';
}
function deskMarkSaid(r) {
  const bits = [];
  /* minsSaid, which is what the day's own card at the top of this message
     already says: "11 min" under the hour and "1:16" over it. The figure was
     clocked as h:mm at first, for a column that reads every other span that
     way - but it is not in that column, it is in a sentence at the end of the
     row, and "0:11 late" is not how anybody says eleven minutes. Worse, the
     same message was then calling the same fact two different things in two
     blocks. One wording, and it is the one already in use. */
  if (r && r.late > 0) {
    /* The comma belongs to the words, so it lives inside the mark. Split
       across a pill and a tail after it, the pill's own right padding stood
       between them and the row read "1:16 late , excused". */
    bits.push(r.excused
      ? deskPill(DESK_OKAY_BG, DESK_OKAY_INK, minsSaid(r.late) + ' late, excused')
      : deskPill(DESK_OPEN_BG, DESK_OPEN_INK, minsSaid(r.late) + ' late'));
  }
  if (r && r.part) bits.push(deskPill(DESK_OKAY_BG, DESK_OKAY_INK, kindName(r.part)));
  if (!bits.length) return '';
  const dot = '<span style="color:' + SOFT + ';"> \u00b7 </span>';
  return dot + bits.join(dot);
}
function deskDayBlock(o) {
  const rows = (o && o.rows) || [];
  if (!rows.length) return '';
  /* Longest at the computer first, within each group. The list arrived in
     roster order, which says nothing about the day it is reporting, so the
     figure that is the whole point of the block had to be read row by row
     to find who had done what.

     Sorted inside a group and never across them: a day that starts at half
     past nine and a night that starts at six in the evening are not two
     entries in one ranking, and the grouping exists to stop exactly that
     comparison. Ranking them together would undo it.

     A row with no reading cannot be placed against one that has a figure,
     so it goes last rather than being scored as nothing - it is an absence
     of a measurement, not a measurement of zero. */
  const order = [], by = {};
  rows.forEach(function (r) {
    const s = String(r.shift || '');
    if (!by[s]) { by[s] = []; order.push(s); }
    by[s].push(r);
  });
  order.sort(function (a, b) { return deskSlotMin(a) - deskSlotMin(b) || a.localeCompare(b); });
  const worked = function (r) {
    return (r && r.desk > 0 && r.owed > 0) ? r.desk : -1;
  };
  order.forEach(function (k) {
    by[k].sort(function (a, b) {
      return worked(b) - worked(a) || String(a.name || '').localeCompare(String(b.name || ''));
    });
  });

  /* DESK_LINE_H is why the bars look like different thicknesses when they
     are all six pixels tall.

     Left to itself, 11.5px text makes a line box of 13.5-ish, so rows came
     out 18.5 and 19 pixels tall by turns. valign="middle" then centres a
     six-pixel bar inside that, and the bar lands on y=157.5 in one row,
     284.25 in another, 373 in a third. A bar on a whole pixel paints six
     solid rows of them and looks crisp; the same bar on a half pixel is
     spread over seven rows with both edges at half strength, which the eye
     reads as thicker and softer. Identical markup, measurably identical
     boxes, visibly different bars.

     So the line box is pinned to a whole even number. The row is then
     14 + 3 + 3 = 20 tall with a 1px rule between, every row begins on a
     whole pixel, and (14 - 6) / 2 = 4 puts the bar on one too. */
  const DESK_LINE_H = 'line-height:14px;mso-line-height-rule:exactly;height:14px;';
  const tdN = 'padding:3px 0;' + DESK_LINE_H + 'border-top:1px solid ' + LINE + ';';
  /* The first row of a card sits directly under the banded heading, which
     already draws the rule. A second one on top of it is a double line. */
  const td1 = 'padding:3px 0;' + DESK_LINE_H;
  const line = function (r, i) {
    const td = (i === 0) ? td1 : tdN;
    /* "nothing recorded", in the red kept for a day that went wrong, is an
       accusation. It is the right one for somebody who was due in and left
       no mark, and the wrong one entirely for somebody whose Saturday is
       their own: they were never going to record anything, and the row
       already says why in plain words further along. A day nobody was asked
       to work has nothing missing from it. */
    const nowt = !r.away && !r['in'];
    const times = r.away ? r.away
                : (r['in'] ? (clock(r['in']) + ' \u2013 ' + (r.out ? clock(r.out) : 'no out'))
                           : (r.off ? '\u2014' : 'nothing recorded'));
    const timeCol = (nowt && !r.off) ? '#C0392B' : SOFT;
    /* The reading, or the reason there is not one to use. */
    let last, bar;
    if (r.desk > 0 && r.owed > 0) {
      const fill = Math.max(2, Math.min(100, r.pct));
      const rest = 100 - fill;
      /* The track is DESK_BAR_W wide on every row, and nothing else.

         It used to be width:100% of whatever the column had left, and what
         the column had left depended on the words in the three cells before
         it - so a row reading "10:06 AM - 6:53 PM" got a shorter track than
         one reading "From home", and the bars came out at different lengths
         down the card. Two people with the same share of their day drew
         different bars, which is the one thing a bar must not do. The
         attendance page has always drawn these at a fixed size; this is the
         same bar, in a message. */
      /* Nothing shares the bar's cell. The figure used to sit beside it in
         a table of their own, which made the pair as wide as the figure's
         longest wording and left the bar to start wherever that allowed.
         Each has a column now, so the bar's cell is one width on every row
         and the track fills it exactly. */
      bar = '<table role="presentation" cellpadding="0" cellspacing="0" bgcolor="' + DESK_TRACK + '"'
        + ' width="' + DESK_BAR_W + '" height="6" style="width:' + DESK_BAR_W + 'px;height:6px;'
        + 'background:' + DESK_TRACK + ';border-radius:3px;border-collapse:collapse;"><tr>'
        + '<td bgcolor="' + deskBand(r.pct) + '" height="6" style="width:' + fill + '%;height:6px;'
        +   'background:' + deskBand(r.pct) + ';border-radius:3px;font-size:0;line-height:0;'
        +   'mso-line-height-rule:exactly;">&nbsp;</td>'
        + (rest > 0 ? ('<td height="6" style="width:' + rest + '%;height:6px;font-size:0;'
            + 'line-height:0;mso-line-height-rule:exactly;">&nbsp;</td>') : '')
        + '</tr></table>';
      last = '<b>' + esc(deskClock(r.desk)) + '</b> <span style="color:' + SOFT + ';">of '
        + esc(deskClock(r.owed)) + '</span>'
        + deskMarkSaid(r)
        + (r.spans ? '<div style="margin-top:2px;font-size:10px;color:' + SOFT + ';">'
            + 'one night of work, read across two dates</div>' : '');
    } else {
      /* No bar to draw, so the cell that draws bars stays empty and the
         reason goes where the figure would have been - it is what stands in
         for the figure, not a second kind of row.

         There is no bar because there is nothing to draw one against: a
         Saturday that is somebody's own asks nothing of them, so a share of
         it cannot be worked out. The time still shows when there is any -
         somebody who put in two hours on their day off did put in two
         hours, and a row reading only "Saturday off" would be hiding it. */
      bar = '';
      last = '<span style="color:#8891A0;">' + esc(r.why || 'no reading for this day')
        + ((r.desk > 0 && !(r.owed > 0))
            ? (' \u00b7 ' + esc(deskClock(r.desk)) + ' at the computer') : '')
        + '</span>' + deskMarkSaid(r);
    }
    return '<tr>'
      + '<td style="' + td + 'padding-left:9px;padding-right:8px;white-space:nowrap;"><b>'
      +   esc(r.name) + '</b></td>'
      + '<td style="' + td + 'padding-right:8px;color:' + timeCol + ';white-space:nowrap;">'
      +   esc(times) + '</td>'
      /* The span from the first punch to the last, then the part of it
         spent inside. The gap between the two is the time out, which the
         grid gives a column of its own; here it is the subtraction. */
      + '<td align="right" style="' + td + 'padding-right:10px;white-space:nowrap;'
      +   (r.tot ? '' : 'color:#8891A0;') + '">' + esc(r.tot || '—') + '</td>'
      + '<td align="right" style="' + td + 'padding-right:10px;white-space:nowrap;'
      +   (r.dur ? '' : 'color:#8891A0;') + '">' + esc(r.dur || '—') + '</td>'
      + '<td valign="middle" style="' + td + '">' + bar + '</td>'
      + '<td valign="middle" style="' + td + 'padding-left:9px;padding-right:9px;'
      +   'white-space:nowrap;">' + last + '</td>'
      + '</tr>';
  };
  const cards = order.map(function (s) {
    const held = by[s];
    /* The shift is the heading of its own group, so it is drawn as one: a
       band across the top with a rule under it. It was a bold line of text
       sitting on the same white as the names below it, and at ten pixels
       bold is not enough on its own to say "everything under here starts at
       half past nine". */
    return '<div style="border:1px solid ' + LINE + ';border-radius:8px;'
      +   'margin:0 0 6px;overflow:hidden;">'
      + '<table role="presentation" cellpadding="0" cellspacing="0" bgcolor="' + DESK_HEAD
      +   '" style="width:100%;background:' + DESK_HEAD + ';"><tr>'
      /* line-height:1.5 on 10.5px text is 15.75px, and a box three quarters
         of a pixel tall pushes every row under it off the pixel grid - which
         is where the bars stopped looking the same thickness, long before
         any of them was drawn. Stated in whole pixels, like the rows. */
      +   '<td style="font-size:10.5px;font-weight:700;color:' + DESK_HEAD_INK + ';'
      +     'white-space:nowrap;line-height:16px;mso-line-height-rule:exactly;'
      +     'padding:4px 9px;border-bottom:1px solid ' + LINE + ';">'
      +     esc(s || 'no shift set') + '</td>'
      +   '<td align="right" style="font-size:9.5px;color:' + SOFT + ';line-height:16px;'
      +     'mso-line-height-rule:exactly;'
      +     'padding:4px 9px;border-bottom:1px solid ' + LINE + ';">'
      +     held.length + (held.length === 1 ? ' person' : ' people') + '</td>'
      + '</tr></table>'
      + '<table role="presentation" cellpadding="0" cellspacing="0" '
      +   'style="width:100%;table-layout:fixed;border-collapse:collapse;font-size:11.5px;'
      +   'line-height:14px;mso-line-height-rule:exactly;">'
      +   DESK_COLS + DESK_LABELS + held.map(line).join('') + '</table>'
      + '</div>';
  }).join('');
  /* A rule above the heading. Today's figures and the last working day's
     ran together down one page with nothing between them but a change of
     wording, and the eye does not read a heading as a boundary when the
     thing above it ends in a table too.

     Two dark lines rather than one pale one. A hairline in the same colour
     as every card border on the page is one more card border, and read as
     the top of the thing below it instead of the end of the thing above.
     A double rule is not a border anywhere else in the message, so it can
     only mean a division.

     3px is the least that draws as two lines: border-style:double splits
     the width into line, gap, line, and under 3px there is nothing to
     split. Outlook draws it from the same shorthand, so it needs no second
     spelling. */
  return '<div style="margin:18px 0 0;padding-top:14px;'
    + 'border-top:3px double ' + SOFT + ';">'
    /* "Yesterday" only when the day shown is actually yesterday. This block
       reports the last working day, which on a Monday is Saturday and after
       a holiday is whatever came before it - and the heading called every
       one of them yesterday. A message sent on Monday the 14th said
       "Yesterday - Sat, 12 Dec", which is a plain untruth about the date
       printed next to it. */
    + '<div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;'
    +   'line-height:16px;mso-line-height-rule:exactly;'
    +   'color:' + SOFT + ';margin-bottom:6px;">' + esc(o.dayWord || 'Yesterday')
    +   ' \u00b7 ' + esc(o.dateLabel || '')
    +   ' \u00b7 DeskTime against the day\u2019s work</div>'
    + cards
    + (o.note ? ('<div style="margin-top:7px;font-size:11px;color:#8891A0;">' + esc(o.note) + '</div>') : '')
    + '</div>';
}

function dailyEmail(o) {
  const rows = o.rows || [];
  const words = DEFAULT_TEXT.daily;
  const on = Object.assign({ tally: true, late: true, shifts: true, wfh: true, visits: true,
                            table: true, desk: true, shot: true }, o.sections || {});
  const count = function (st) { return rows.filter(function (r) { return r.state === st; }).length; };
  const body = [];
  /* How wide this message wants to be. The cards work it out from their own
     longest lines further down; until they do, it is the ordinary width. */
  let wantWidth = 0;

  const say = { date: o.dateLabel, org: o.orgName || 'Attendance',
                present: count('present'), remote: count('remote'),
                leave: count('leave'), missing: count('missing'), late: (o.late || []).length };
  const intro = fillText(o.intro || words.intro, say);
  if (intro) {
    body.push('<div style="margin:0 0 16px;font-size:13.5px;line-height:1.55;">'
      + lines(intro) + '</div>');
  }

  if (on.tally) {
    /* One card a kind, all on one line, with the names under the number: "3
       from home" says less than knowing which three. Work from home and a
       customer visit are different days, so they are counted apart, and a kind
       nobody is on is left out rather than standing there as a nought. */
    const kindOf = function (r) { return r.kind || (r.state === 'remote' ? 'wfh' : r.state); };
    /* In the order they arrived: first in, first on the card. Anyone with no
       time yet follows, by name, so the list is still steady between sends. */
    const who = function (k) {
      return rows.filter(function (r) { return kindOf(r) === k; }).sort(function (a, b) {
        const x = (a.inMin == null) ? Infinity : a.inMin, y = (b.inMin == null) ? Infinity : b.inMin;
        return x === y ? String(a.name).localeCompare(String(b.name)) : x - y;
      });
    };
    /* Who is not in yet comes second, straight after who is: it is the card
       somebody opening this at ten in the morning is looking for. Work from
       home goes last - it is a settled arrangement, not something to chase. */
    /* The two cards about arriving are grouped by the slot people are on -
       a list running 8:28, 8:53, 9:27, 9:32, 10:01 reads as five degrees of
       lateness until you know three different shifts are in it. The other
       cards are not: a day off is a day off whatever slot it was owed on, and
       a heading there would only repeat itself. */
    const kinds = [
      ['Present', who('present'), '#137A3B', true],
      ['Not Reached Office', who('missing'), '#B3261E', true],
      /* Beside the absent rather than among them: a night shift's working day
         is the one that ended this morning, and the hour on the card is the
         hour they came in on it. */
      ['On Night Shift', who('night'), '#4C46C6', true, true],
      ['Visiting', who('visit'), '#7C3AED', false],
      ['On leave', who('leave'), '#B45309', false],
      ['Work from home', who('wfh'), '#2F6FE4', false]
    ].filter(function (k) { return k[1].length; });
    /* Earliest start first, so the groups read down the day. */
    const slotMin = function (s) {
      const m = /^(\d{1,2}):(\d{2})/.exec(String(s || ''));
      return m ? (+m[1]) * 60 + (+m[2]) : 24 * 60 * 2;      // no slot set: last
    };
    /* A hairline with the slot sitting on its left end. Two cells rather than
       a bordered div with text over it, because a card is a fifth of the
       message wide and this has to hold in Outlook as well as anywhere else.

       The label cell is width="1%" so it shrinks to its own text and the rule
       takes the rest. Left to themselves the first cell took the whole row and
       the rule came out nought pixels wide - present in the markup, invisible
       on the screen, which is the one thing it is there to do. */
    const slotRule = function (s) {
      return '<table role="presentation" cellpadding="0" cellspacing="0" width="100%"'
        + ' style="margin:6px 0 1px;"><tr>'
        + '<td width="1%" style="font-size:9px;font-weight:700;color:' + SOFT + ';'
        + 'white-space:nowrap;padding-right:5px;line-height:1.3;">' + esc(s || 'no shift set') + '</td>'
        + '<td width="99%" style="border-top:1px solid #D8DEE8;font-size:0;line-height:0;">&nbsp;</td>'
        + '</tr></table>';
    };
    if (kinds.length) {
      /* Each card gets the room its own longest line needs.

         An equal share each was right while every card held the same thing: a
         name and the hour somebody arrived. They do not hold the same thing.
         Not Reached Office holds bare names and nothing else. The night card
         holds a name, two times and the hours between them. And the Present
         card holds the longest line on the whole message - a late arrival,
         its hour, and how late it was.

         Shared out equally, the short card had a third of the row standing
         empty while the two long ones ran out past their own borders. Giving
         the night card a share and a half only moved the overflow onto the
         Present card, because it took the room from the one that needed it
         most as well as from the one that did not need it at all.

         So the room is asked for rather than assigned. There is no measuring
         a string in an email, so this estimates: characters times their size
         times a constant for this family. It does not have to be exact. It
         has to be closer than pretending three different cards are the same
         width, which is what it replaces. */
      const EM = 0.52;
      const wide = function (s, size) { return String(s == null ? '' : s).length * size * EM; };
      const needOf = function (k) {
        /* A heading can wrap and a line of the card cannot, so the heading
           asks only for its longest word. Not Reached Office claiming the
           width of all three took that room off the lines underneath. */
        let most = Math.max.apply(null, String(k[0]).split(' ')
          .map(function (word) { return wide(word, 10.5) + 8; }));
        k[1].forEach(function (r, i) {
          let n = wide((i + 1) + '_' + r.name, 10.5);
          if (r.kind === 'night' && r.out) {
            /* Two lines, so the card needs the longer of them rather than the
               two added together - asking for the sum of lines that never
               share a row made the whole message wider than it had to be. */
            n = Math.max(n, wide('(' + clock(r['in']) + ' → ' + clock(r.out) + ')'
                                 + (r.worked ? (' · ' + r.worked) : ''), 9.5));
          } else if (r.inMin != null) {
            n += wide(' (' + clock(r['in']) + ')', 9.5);
            if (r.late) n += wide(' - ' + minsSaid(r.late) + ' late'
                                  + (r.excused ? ', excused' : ''), 9.5);
          }
          if (r.via === 'portal') n += 5;            // the mark on the time
          if (n > most) most = n;
        });
        /* A slot heading is a line of the card too, and 19:00-4:00 · last night
           is longer than anything under it. */
        if (k[3]) k[1].forEach(function (r) {
          const s = wide(r.shift, 9) + 10;
          if (s > most) most = s;
        });
        return most + 14;                            // padding, border, breathing
      };
      /* Half by what each asks for, half by an equal share.

         Purely by need, a card holding nothing but short names shrank until
         its own heading broke over two lines, while the long cards were given
         more than their longest line used and stood empty down the right.
         Purely equal is where this started. Between the two, every card is
         wide enough for its longest line and none of them is a sliver. */
      /* One row, and the message widened to hold it.

         Six cards across seven hundred and twenty pixels is a hundred and
         twenty each, and the longest line on the day is twice that - so the
         lines ran over the cards beside them. Splitting the cards onto two
         rows fixed the overlap and read worse: the day is one thing and the
         office takes it in at a glance.

         So the row asks for the width it needs and the message is built to
         that, up to a limit no mail client will thank us for passing. The
         cards still share what they are given in the proportions below;
         what has changed is that there is enough to share. */
      const needs = kinds.map(needOf);
      wantWidth = Math.ceil(needs.reduce(function (a, b) { return a + b; }, 0)) + 44;
      const asked = needs.reduce(function (a, b) { return a + b; }, 0) || 1;
      const even = 100 / kinds.length;
      const mixed = needs.map(function (n) { return (n / asked * 100 + even) / 2; });
      /* And nothing below a floor, with the rest worked out again around it. */
      const floored = mixed.map(function (s) { return Math.max(12, s); });
      const given = floored.reduce(function (a, b) { return a + b; }, 0) || 1;
      const share = floored.map(function (s) { return Math.floor(s / given * 100); });
      const cells = (function () {
        return kinds.map(function (k, idx) {
        /* Numbered, so a card can be counted down at a glance and read back
           over the phone without losing the place, with the time they came
           in beside the name. One person is one line: a card is a quarter of
           the message wide, and "1_Aman Chandra (9:29 AM)" broke over two
           lines and read as two people.
           The number runs on through the groups, so the last one still
           matches the figure at the top of the card. */
        const lineOf = function (r, i) {
          const at = (r.inMin != null) ? clock(r['in']) : '';
          /* Anyone past their shift's start has that hour picked out in
             yellow and says by how much, so a late arrival is both seen
             and measured without reading the list below. Only the late
             carry the longer text, and there are seldom more than one or
             two of them, so the card keeps its width. */
          /* A late arrival that has been answered for is still a late
             arrival - the hour it happened is the thing the office is reading
             the card for - but it is not the same news as one nobody has
             accounted for. It keeps its hour and its measure and wears the
             blue this record already uses for a day that no longer counts
             against somebody, with the word that makes it so. */
          const time = r.late
            ? (r.excused
                ? ('<span style="background:#DCE8FB;color:#143862;font-size:9.5px;'
                   + 'padding:0 3px;border-radius:3px;"> (' + esc(at) + ')</span>'
                   + '<span style="color:#143862;font-size:9.5px;"> - '
                   + minsSaid(r.late) + ' late, excused</span>')
                : ('<span style="background:#FFF3C4;color:#7A5200;font-size:9.5px;'
                   + 'padding:0 3px;border-radius:3px;"> (' + esc(at) + ')</span>'
                   + '<span style="color:#7A5200;font-size:9.5px;"> - '
                   + minsSaid(r.late) + ' late</span>'))
            : ('<span style="color:' + SOFT + ';font-size:9.5px;"> (' + esc(at) + ')</span>');
          /* One character, because a card is a fifth of the message wide and
             one person has to stay on one line. What it means is said once
             under the card rather than once against every name. */
          const via = r.via === 'portal'
            ? '<sup style="color:#4C46C6;font-weight:700;font-size:7.5px;">P</sup>' : '';
          /* A night is a span rather than a moment: it began yesterday
             evening and ended this morning, and the hours between are the
             thing worth knowing about it.

             Which is longer than the one unbroken line the other cards keep
             to, so this line is allowed to wrap - in exactly one place. The
             name is held together and so is the span, and the only gap the
             line may break at is the one between them. Left to itself the
             card broke the name instead, and 1_Aman / Gupta reads as two
             people until you look twice. */
          if (r.kind === 'night' && r.out) {
            /* The name on its line and the span on the next, always, rather
               than left to wrap wherever the card happens to end.

               A night is the longest line on the message: a name, two clock
               times, an arrow and the hours between. Allowed to wrap it broke
               in a different place on every card width, and the card had to
               be wide enough for name and span together even though they were
               about to sit on two lines anyway. Put deliberately on two, the
               card asks only for the longer of the two parts, and the span
               reads as one thing because it is one thing. */
            return '<div style="line-height:1.45;">'
                 + '<div style="white-space:nowrap;">' + (i + 1) + '_' + esc(r.name) + '</div>'
                 + '<div style="white-space:nowrap;color:' + SOFT + ';font-size:9.5px;">'
                 +   '(' + esc(clock(r['in'])) + ' → ' + esc(clock(r.out)) + ')'
                 +   (r.worked ? ' · ' + esc(r.worked) : '')
                 + via
                 + '</div>'
                 + '</div>';
          }
          /* The name holds together and the hour holds together, and the line
             may break between them if it must.

             It used to be one nowrap line, which does not wrap - it overflows,
             and in an email that means it runs straight across the card beside
             it. "1_Shyam Lal ESS (9:12 AM)" lay over the card to its right.
             Breaking between the two parts costs a second line on the rare
             long name and never splits one person into two, which is what
             nowrap was there to prevent in the first place. The night card has
             read this way for a while; this is the same treatment. */
          return '<div style="line-height:1.45;">'
               + '<span style="white-space:nowrap;">' + (i + 1) + '_' + esc(r.name) + '</span>'
               + (at ? ('<span style="white-space:nowrap;">' + time + via + '</span>')
                     : via)
               + '</div>';
        };
        /* Grouped only where there is more than one slot in the card: with
           everybody on the same one the heading says nothing.

           Except on the night card, where it says the one thing that card is
           there for. Without it the hour beside a name reads as this evening,
           and it is from the night before. */
        let order = [];
        const by = {};
        if (k[3]) {
          k[1].forEach(function (r) {
            const s = String(r.shift || '');
            if (!by[s]) { by[s] = []; order.push(s); }
            by[s].push(r);
          });
          order.sort(function (a, b) { return slotMin(a) - slotMin(b) || a.localeCompare(b); });
        }
        /* And the legend, on a card that has one and on no other: a day
           nobody used the portal says nothing about the portal. */
        const anyVia = k[1].some(function (r) { return r.via === 'portal'; });
        let listHtml;
        if (order.length > 1 || (k[4] && order.length)) {
          let n = 0;
          listHtml = order.map(function (s) {
            return slotRule(s) + by[s].map(function (r) { return lineOf(r, n++); }).join('');
          }).join('');
        } else {
          listHtml = k[1].map(lineOf).join('');
        }
        return '<td width="' + share[idx] + '%" valign="top" style="padding:0 3px;">'
          + '<div style="border:1px solid ' + LINE + ';border-radius:10px;padding:8px 6px;text-align:center;">'
          + '<div style="font-size:18px;font-weight:700;color:' + k[2] + ';line-height:1.1;">' + k[1].length + '</div>'
          + '<div style="font-size:10.5px;font-weight:600;color:' + SOFT + ';padding-bottom:4px;">' + esc(k[0]) + '</div>'
          + '<div style="font-size:10.5px;line-height:1.5;color:' + INK + ';text-align:left;">'
          +   listHtml
          + '</div>'
          + (anyVia
              ? ('<div style="margin-top:6px;padding-top:5px;border-top:1px solid ' + LINE + ';'
                 + 'font-size:8.5px;line-height:1.4;color:' + SOFT + ';text-align:left;">'
                 + '<sup style="color:#4C46C6;font-weight:700;">P</sup> marked on the portal,'
                 + ' not the reader</div>')
              : '')
          + '</div></td>';
        }).join('');
      })();
      body.push('<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;margin-bottom:6px;">'
        + '<tr>' + cells + '</tr></table>');
    }
  }

  /* The day's exceptions, as the banner over the record states them. */
  if (on.late) body.push(noticeList('Late today', o.late, '#E8B931'));
  if (on.shifts) body.push(noticeList('Shift changed today', o.shifts, '#D97706'));
  if (on.wfh) body.push(noticeList('Working from home', o.wfh, '#93A4BC'));
  if (on.visits) body.push(noticeList('Visiting today', o.visits, '#7C3AED'));

  if (on.table) {
    body.push('<div style="height:16px;"></div>');
    body.push('<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px;">'
      + '<tr><th align="left" style="padding:6px 8px;border-bottom:1px solid ' + LINE + ';color:' + SOFT + ';font-weight:600;">Name</th>'
      + '<th align="left" style="padding:6px 8px;border-bottom:1px solid ' + LINE + ';color:' + SOFT + ';font-weight:600;">In</th>'
      + '<th align="left" style="padding:6px 8px;border-bottom:1px solid ' + LINE + ';color:' + SOFT + ';font-weight:600;">Out</th>'
      + '<th align="left" style="padding:6px 8px;border-bottom:1px solid ' + LINE + ';color:' + SOFT + ';font-weight:600;">Day</th></tr>'
      + rows.map(function (r) {
        const colour = r.state === 'present' ? '#137A3B' : r.state === 'remote' ? '#2F6FE4'
                     : r.state === 'leave' ? '#B45309' : '#B3261E';
        return '<tr><td style="padding:6px 8px;border-bottom:1px solid ' + LINE + ';">' + esc(r.name) + '</td>'
          + '<td style="padding:6px 8px;border-bottom:1px solid ' + LINE + ';white-space:nowrap;">' + esc(clock(r['in']) || '—') + '</td>'
          + '<td style="padding:6px 8px;border-bottom:1px solid ' + LINE + ';white-space:nowrap;">' + esc(clock(r.out) || '—') + '</td>'
          + '<td style="padding:6px 8px;border-bottom:1px solid ' + LINE + ';">' + pill(r.label || '', colour) + '</td></tr>';
      }).join('')
      + '</table>');

    if (o.hidden) {
      body.push('<div style="margin-top:10px;font-size:12px;color:' + SOFT + ';">'
        + esc(o.hidden + ' more on the roster ' + (o.hidden === 1 ? 'is' : 'are') + ' hidden on the portal and left out of this list.')
        + '</div>');
    }
  }

  /* Yesterday goes under today, not over it: today is the news and yesterday
     is the context for it. */
  if (on.desk && o.desk) body.push(deskDayBlock(o.desk));

  /* The record itself, in the message rather than only clipped to it. Mail
     clients will not render a picture built into the HTML, so it is served
     from the site and fetched when the message is opened; the full-size copy
     is attached as well. */
  if (on.shot && o.shotUrl) {
    body.push('<div style="margin:20px 0 0;">'
      + '<div style="font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:' + SOFT + ';margin-bottom:8px;">The record</div>'
      + '<a href="' + esc(o.shotUrl) + '" style="display:block;">'
      + '<img src="' + esc(o.shotUrl) + '" alt="The attendance record" '
      +   'style="width:100%;max-width:100%;border:1px solid ' + LINE + ';border-radius:10px;display:block;"></a>'
      + '<div style="margin-top:6px;font-size:11.5px;color:' + SOFT + ';">'
      + 'Tap the picture to open it large enough to read'
      + (o.attached ? ', or use the attachment.' : '.') + '</div></div>');
  } else if (o.attached) {
    body.push('<div style="margin-top:12px;font-size:12.5px;color:' + SOFT + ';">'
      + 'The record is attached as a picture, exactly as the portal shows it.</div>');
  }

  const footer = fillText(o.footer || words.footer, say);
  if (footer) {
    body.push('<div style="margin-top:18px;padding-top:12px;border-top:1px solid ' + LINE + ';'
      + 'font-size:12px;color:' + SOFT + ';">' + lines(footer) + '</div>');
  }
  if (o.siteUrl) {
    body.push('<div style="margin-top:18px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  }

  const subject = fillText((o.subject && o.subject.trim()) ? o.subject : words.subject, say);

  /* Gmail threads messages that share a subject and hides whatever repeats the
     one before - the greeting and the figures came through as "..." when a
     second message went out the same day. The time it was sent is on the
     header, so no two are ever quite the same. */
  const stamp = o.dateLabel + (o.sentAt ? (' \u00b7 as at ' + o.sentAt) : '');
  /* Built to the width its own cards asked for, which on a quiet day is the
     ordinary one. */
  return { subject: subject,
           html: layout(o.orgName || 'Attendance', stamp, body, wantWidth, o.mark) };
}

/* What everybody did today, one card a person, in the order the office reads
   its names. Written by them on their own page; this only gathers it up.

   Returns null when nobody has written anything, so a quiet day sends nothing
   rather than a message saying nothing. */
/* A line written under another one carries its mark inside itself - see the
   dashboard, which writes them. Nothing here needs to know more than that. */
const TASK_SUB = '↳ ';
function taskLevel(t) { return String(t == null ? '' : t).indexOf(TASK_SUB) === 0 ? 1 : 0; }
function taskText(t) {
  const v = String(t == null ? '' : t);
  return taskLevel(v) ? v.slice(TASK_SUB.length) : v;
}
function tasksEmail(o) {
  /* A card a person, in the order they were handed over - whoever wrote
     something and whoever did not. The ones who wrote nothing used to be a
     line of names swept under the last card, which read as a footnote about
     them rather than as their own empty page. They get a card like everybody
     else now, with nothing written in it, which is the whole point.

     `silent` is still read for anything that hands the two lists over
     separately; a name in both is only drawn once. */
  const given = (o.people || []).map(function (p) {
    return { name: p.name, items: (p.items || []).filter(Boolean) };
  });
  const named = {};
  given.forEach(function (p) { named[p.name] = true; });
  (o.silent || []).forEach(function (name) {
    if (!named[name]) { given.push({ name: name, items: [] }); named[name] = true; }
  });
  const wrote = given.filter(function (p) { return p.items.length; });
  /* An empty card is drawn by the length of its list, so a card holding only
     sub-points still draws as written. */
  if (!wrote.length) return null;              // a day nobody wrote on sends nothing
  const words = DEFAULT_TEXT.tasks;
  const say = { n: wrote.length, org: o.orgName || 'Attendance', date: o.dateLabel || '' };
  const body = [];
  const intro = fillText(o.intro || words.intro, say);
  if (intro) {
    body.push('<div style="margin:0 0 16px;font-size:13.5px;line-height:1.55;">'
      + lines(intro) + '</div>');
  }
  given.forEach(function (p) {
    /* What is counted is tasks, not lines: a sub-point is more about the task
       above it, not another one. */
    const n = p.items.filter(function (t) { return !taskLevel(t); }).length;
    body.push('<div style="margin:0 0 12px;border:1px solid ' + LINE + ';border-radius:10px;overflow:hidden;">'
      + '<div style="padding:7px 12px;background:#F4F7FC;border-bottom:1px solid ' + LINE + ';'
      +   'font-size:13px;font-weight:700;color:' + INK + ';">' + esc(p.name)
      +   (n ? ('<span style="float:right;font-weight:600;color:' + SOFT + ';font-size:11.5px;">'
                 + n + (n === 1 ? ' task' : ' tasks') + '</span>') : '')
      + '</div>'
      + (n
          ? ('<ul style="margin:0;padding:9px 12px 10px 28px;font-size:13px;line-height:1.55;color:' + INK + ';">'
             + p.items.map(function (t, i) {
                 /* A line written under another one is drawn under it, not
                    beside it: the message keeps the shape it was written in. */
                 const lvl = taskLevel(t), txt = esc(taskText(t));
                 const prev = i ? taskLevel(p.items[i - 1]) : 0;
                 const next = (i + 1 < p.items.length) ? taskLevel(p.items[i + 1]) : 0;
                 if (!lvl) return '<li style="margin:0 0 3px;">' + txt + '</li>';
                 return ((lvl && !prev) ? ('<ul style="margin:3px 0 5px;padding-left:18px;'
                           + 'list-style:circle;font-size:12.5px;color:' + SOFT + ';">') : '')
                   + '<li style="margin:0 0 2px;">' + txt + '</li>'
                   + ((lvl && !next) ? '</ul>' : '');
               }).join('')
             + '</ul>')
          : ('<div style="padding:9px 12px 10px;font-size:13px;line-height:1.55;color:' + SOFT + ';">'
             + 'Nothing written today</div>'))
      + '</div>');
  });
  const footer = fillText(o.footer == null || o.footer === '' ? words.footer : o.footer, say);
  if (footer) {
    body.push('<div style="margin-top:18px;padding-top:12px;border-top:1px solid ' + LINE + ';'
      + 'font-size:12px;color:' + SOFT + ';">' + lines(footer) + '</div>');
  }
  return {
    subject: fillText(o.subject || words.subject, say),
    html: layout(o.orgName || 'Attendance', o.dateLabel || 'Work done', body, undefined, o.mark)
  };
}
function leaveEmail(o) {
  const pending = o.pending || [], unreq = o.unrequested || [];
  if (!pending.length && !unreq.length) return null;   // nothing to say: no message
  const words = DEFAULT_TEXT.leave;
  const say = { n: pending.length + unreq.length, waiting: pending.length,
                unrequested: unreq.length, org: o.orgName || 'Attendance' };
  /* The wording for the first stage is one set of words sent to several
     different people - whoever holds that stage for the person the request is
     about. {approver} is who this copy is going to, so the greeting can name
     them instead of naming whoever the words were written for. Left out when
     nobody holds the stage, so the placeholder stays visible rather than
     greeting an empty name. */
  if (o.approver) say.approver = o.approver;
  const body = [];
  /* Left blank with a first stage in use, the words fell back to the ones
     written for the final word - "the leave below is waiting for a decision",
     told to somebody whose word does not decide it. The first stage has its
     own wording to fall back on. */
  const intro = fillText(o.intro || (o.approver ? words.firstIntro : words.intro), say);
  if (intro) {
    body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
      + lines(intro) + '</div>');
  }
  if (pending.length) {
    body.push('<h3 style="font-size:14px;margin:0 0 10px;">Waiting for a decision</h3>');
    pending.forEach(function (p) { body.push(requestCard(p.req, p.links, p.heading, o.names)); });
  }
  if (unreq.length) {
    body.push('<h3 style="font-size:14px;margin:' + (pending.length ? '22px' : '0') + ' 0 4px;">Taken without a request</h3>'
      + '<div style="font-size:12.5px;color:' + SOFT + ';margin-bottom:10px;">'
      + 'Marked on the record but never approved. Rejecting removes the day.</div>');
    unreq.forEach(function (p) { body.push(requestCard(p.req, p.links, p.heading, o.names)); });
  }
  const footer = fillText(o.footer || words.footer, say);
  if (footer) {
    body.push('<div style="margin-top:18px;padding-top:12px;border-top:1px solid ' + LINE + ';'
      + 'font-size:12px;color:' + SOFT + ';">' + lines(footer) + '</div>');
  }
  if (o.siteUrl) body.push('<div style="margin-top:18px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  /* {n} everything waiting, {waiting} the requests, {unrequested} the days
     taken without one. */
  const subject = fillText((o.subject && o.subject.trim()) ? o.subject : words.subject, say);
  return {
    subject: subject,
    html: layout(o.orgName || 'Attendance', o.dateLabel || 'Leave waiting for a decision', body, undefined, o.mark)
  };
}

/* Somebody has answered for their own late arrival. The day is already
   excused on the record - this is for reading, not for deciding - so the
   message carries no buttons at all, and says plainly that nothing is being
   asked of whoever gets it. */
/* The words a person typed, as opposed to everything around them that the
   system worked out.

   Every message here is mostly bookkeeping - a name, a date, a kind, a span
   of hours - and somewhere in the middle of it sits the one line somebody
   actually wrote: why they were late, why they took the afternoon, what they
   want the office to know. Set as another grey line among grey lines it reads
   as more of the same, and it is the only part worth stopping on.

   So it gets a block of its own, in ink rather than grey, on a tint. Written
   once here because it had been written out longhand in each message and was
   already drifting - some of them quoted it, some did not, and only two of
   the six had the tint at all. */
function saidBand(text, opts) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return '';
  const o = opts || {};
  /* Typed into a textarea, so the line breaks are real and they are kept all
     the way to the server. HTML is where they died: a newline is whitespace
     and whitespace collapses, so a reason written as four numbered lines
     arrived as one long sentence with the numbers buried in it.

     The opening and the footer of these messages already did this. The band
     holding the thing the message exists to carry did not.

     Escape first and insert the breaks after, so the <br> are the only tags
     that survive: anything angled in what they wrote is already harmless by
     the time this runs. Carriage returns are folded in first, or a reason
     typed on Windows comes out double-spaced. */
  const cut = (o.max ? t.slice(0, o.max) : t).replace(/\r\n?/g, '\n');
  const said = esc(cut).replace(/\n/g, '<br>');
  const body = (o.quoted === false) ? said : ('&ldquo;' + said + '&rdquo;');
  return '<div style="margin:' + (o.margin || '8px 0 0') + ';padding:8px 11px;'
    + 'border-radius:7px;background:#FFF7DF;border-left:3px solid #E8B931;color:' + INK + ';'
    + 'font-size:13px;line-height:1.5;">' + body + '</div>';
}
/* The people a message of this kind is about, for the office's own wording to
   name. One of them is their name; several is all of them, because a message
   saying 'Aman Chandra has marked their own late arrival' while carrying four
   of them names the wrong three.

   Capped at three, because this goes in subject lines as well as openings and
   a subject that lists nine people is a subject nobody can read in a list of
   mail. Past that it counts the rest. */
function namesIn(items) {
  const out = (items || []).map(it => String((it && it.name) || '').trim()).filter(Boolean);
  if (!out.length) return '';
  if (out.length === 1) return out[0];
  if (out.length > 3) return out.slice(0, 3).join(', ') + ' and ' + (out.length - 3) + ' more';
  return out.slice(0, -1).join(', ') + ' and ' + out[out.length - 1];
}
/* What one person still owes, listed for them and sent to them alone.

   An office that wants to know who is behind has the evening message for
   that. This one exists for the person who has not opened their own page in
   a fortnight, so it carries no record, no figures and nobody else's name -
   just the days, what each one wants, and the way in. */
function remindEmail(o) {
  const items = (o.items || []).filter(Boolean);
  if (!items.length) return null;
  const words = DEFAULT_TEXT.remind;
  const say = { who: o.name || '', org: o.orgName || 'Attendance',
                n: String(items.length), date: fmtDay(o.day) };
  const body = [];
  const intro = fillText(o.intro || words.intro, say);
  if (intro) body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
    + lines(intro) + '</div>');
  const KIND = { HALF: 'Half day', SHORT: 'Short leave', THREEQ: 'Three-quarter day' };
  items.forEach(function (it) {
    let tag, said;
    if (it.job === 'form') {
      tag = KIND[it.type] || 'Full day';
      said = 'Taken on your record with no form behind it. The day is already '
           + 'counted \u2014 the form puts the reason on file.';
    } else if (it.job === 'late') {
      tag = minsSaid(it.mins) + ' late';
      said = 'In at ' + esc(clock(it.came)) + ', and nothing said about it yet.';
    } else if (it.job === 'absent') {
      /* The most expensive of the four, so it says what it costs rather than
         leaving somebody to work that out from a blank. */
      tag = 'Nothing on the record';
      said = 'Never clocked in, and no form for it. It counts as a full day '
           + 'absent until you say it was leave, or that you were here and the '
           + 'clock missed you.';
    } else {
      tag = 'A question';
      said = it.asked ? ('\u201c' + esc(String(it.asked).slice(0, 200)) + '\u201d')
                      : 'Somebody asked a question about this one.';
    }
    body.push('<div style="padding:10px 12px;margin-bottom:8px;border:1px solid ' + LINE + ';'
      + 'border-radius:10px;">'
      + '<div style="font-size:13.5px;"><b>' + esc(dateRange(it.day, it.dayTo || it.day))
      + '</b><span style="color:' + SOFT + ';"> \u00b7 ' + esc(tag) + '</span></div>'
      + '<div style="font-size:12.5px;color:' + SOFT + ';margin-top:3px;">' + said + '</div>'
      + '</div>');
  });
  if (o.siteUrl) body.push('<div style="margin-top:14px;">'
    + button(o.siteUrl, 'Open your record', 'approve') + '</div>');
  const foot = fillText(o.footer || words.footer, say).trim();
  if (foot) body.push('<div style="margin-top:16px;padding-top:12px;border-top:1px solid '
    + LINE + ';font-size:12px;color:' + SOFT + ';">' + lines(foot) + '</div>');
  const subject = fillText(o.subject || words.subject, say).trim();
  return {
    subject: subject || (items.length + ' waiting on you'),
    html: layout(o.orgName || 'Attendance',
      items.length === 1 ? 'One thing is waiting on you'
                         : (items.length + ' things are waiting on you'), body, undefined, o.mark)
  };
}
function excusedEmail(o) {
  const items = (o.items || []).filter(Boolean);
  if (!items.length) return null;
  const one = items.length === 1;
  const body = [];
  /* The office's own words where it has written any, and the ones this message
     comes with where it has not - the same bargain every other message here
     strikes. {n} is how many are being reported. */
  /* {who} and {date} reach the wording here as they already did on the other
     two messages of this kind - this one offered them to the subject line and
     nowhere else, so an office writing its own opening had no way to say who
     it was about and wrote 'Somebody'. */
  const say = { n: String(items.length), org: o.orgName || 'Attendance',
                who: namesIn(items), date: fmtDay(items[0].day) };
  const written = fillText(o.intro, say).trim();
  body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
    + (written
        ? esc(written).replace(/\n/g, '<br>')
        : ((one ? 'Somebody has marked their own late arrival as excused and said why.'
                : (items.length + ' late arrivals have been marked as excused by the people themselves.'))
           + '<br><span style="color:' + SOFT + ';">Already on the record — nothing is being asked of you. '
           + 'The mark can be changed on the day itself if it is wrong.</span>'))
    + '</div>');
  items.forEach(function (it) {
    const late = (it.late != null && it.late > 0) ? minsSaid(it.late) + ' late' : 'late';
    body.push('<div style="padding:10px 12px;margin-bottom:8px;border:1px solid ' + LINE + ';border-radius:10px;">'
      + '<div style="font-size:13.5px;"><b>' + esc(it.name) + '</b>'
      + '<span style="color:' + SOFT + ';"> · ' + esc(fmtDay(it.day)) + '</span></div>'
      + '<div style="font-size:12px;color:' + SOFT + ';margin-top:2px;">'
      /* How late is the one figure on this line that is news - the rest is
         the day restating itself - and it was set in the same grey as the
         shift times either side of it. The amber the daily card already
         puts behind a late arrival, so the two messages mark the same fact
         the same way. */
      + '<span style="background:#FFF3C4;color:#7A5200;padding:1px 5px;'
      +   'border-radius:3px;font-weight:bold;">' + esc(late) + '</span>'
      + (it.came ? (' · in ' + esc(clock(it.came))) : '')
      + (it.shift ? (' · shift ' + esc(it.shift)) : '')
      + (it.changed ? ' · changed from what they said before' : '') + '</div>'
      /* What they wrote is the whole of why this message exists - the rest is
         the record restating itself. */
      + saidBand(it.note)
      + '</div>');
  });
  if (o.siteUrl) body.push('<div style="margin-top:14px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  const foot = fillText(o.footer, say).trim();
  if (foot) body.push('<div style="margin-top:14px;font-size:12.5px;color:' + SOFT
    + ';line-height:1.6;">' + esc(foot).replace(/\n/g, '<br>') + '</div>');
  const subject = fillText(o.subject, say).trim();
  return {
    subject: subject || (one
      ? ('Late excused · ' + items[0].name + ' · ' + fmtDay(items[0].day))
      : ('Late excused · ' + items.length + ' marked')),
    html: layout(o.orgName || 'Attendance', one ? 'A late arrival answered for' : 'Late arrivals answered for', body, undefined, o.mark)
  };
}

/* Who gave the answer, picked out of the line that carries it.

   "Approved by karan Ahuja" was one even run of small grey text, and the one
   word in it anybody goes looking for - which person said yes - read exactly
   like the label in front of it. A decision is somebody's, and the person
   being told has every reason to want the name to find itself.

   Green for a yes and red for a no, which is what the card is already edged
   with two lines above: the mark is not announcing the decision a second
   time, it is agreeing with the one already on screen. The green pair is the
   one the first approver's band in requestCard already uses. */
const DEC_YES_BG = '#EAF6EE', DEC_YES_INK = '#137A3B';
const DEC_NO_BG = '#FDECEA', DEC_NO_INK = '#B3261E';
/* whoLabel returns escaped HTML and must not be escaped again. */
function decidedBySaid(who, names, yes) {
  const label = whoLabel(who, names);
  if (!label) return '';
  return ' by <span style="background:' + (yes ? DEC_YES_BG : DEC_NO_BG)
    + ';color:' + (yes ? DEC_YES_INK : DEC_NO_INK)
    + ';padding:1px 6px;border-radius:3px;font-weight:700;">' + label + '</span>';
}
/* What the person who asked is told once it is settled. Approved or not, the
   answer is short and carries the dates it was about. */
function decisionEmail(o) {
  const r = o.req || {};
  const yes = o.decision === 'approved';
  const words = DEFAULT_TEXT.decision;
  const say = { name: r.empName || '', kind: kindName(r.leaveType), dates: dateRange(r.dateFrom, r.dateTo),
                decision: yes ? 'approved' : 'not approved', org: o.orgName || 'Attendance' };
  const body = [];
  /* The answer to a correction is not the answer to leave. "Your leave has
     been approved" for a man who forgot to punch is the same mistake the
     request itself used to make, arriving a second time and to the person it
     is about. */
  const punch = r.leaveType === 'PUNCH';
  const intro = fillText(o.intro || (punch
      ? (yes ? words.introPunchYes : words.introPunchNo)
      : (yes ? words.introYes : words.introNo)), say);
  if (intro) {
    body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
      + lines(intro) + '</div>');
  }
  body.push('<div style="border:1px solid ' + LINE + ';border-left:3px solid ' + (yes ? '#137A3B' : '#B3261E')
    + ';border-radius:10px;padding:12px 14px;margin:0 0 10px;">'
    + '<div style="font-size:11.5px;color:' + SOFT + ';margin-bottom:4px;">'
    +   (yes ? 'Approved' : 'Not approved')
    +   (r.approvedBy ? decidedBySaid(r.approvedBy, o.names, yes) : '') + '</div>'
    + '<div style="font-weight:700;">' + esc(kindName(r.leaveType)) + (r.half ? (' \u00b7 ' + esc(r.half)) : '') + '</div>'
    + '<div style="color:' + SOFT + ';font-size:13px;margin-top:2px;">' + esc(dateRange(r.dateFrom, r.dateTo)) + '</div>'
    /* And the times, so the answer says what went onto the record rather than
       only that something did. A correction approved without them leaves the
       person to go and look up what they were given. */
    + (punch ? ('<div style="margin-top:9px;">' + punchTimes(r) + '</div>') : '')
    /* Their own words, on the message that answers them. */
    + saidBand(r.message, { max: 300, margin: '6px 0 0' })
    + (r.adminNote ? ('<div style="font-size:12.5px;margin-top:6px;color:' + SOFT + ';">' + esc(r.adminNote) + '</div>') : '')
    + '</div>');
  const footer = fillText(o.footer || words.footer, say);
  if (footer) {
    body.push('<div style="margin-top:16px;padding-top:12px;border-top:1px solid ' + LINE + ';'
      + 'font-size:12px;color:' + SOFT + ';">' + lines(footer) + '</div>');
  }
  if (o.siteUrl) body.push('<div style="margin-top:16px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  const subject = fillText((o.subject && o.subject.trim()) ? o.subject : words.subject, say);
  return { subject: subject, html: layout(o.orgName || 'Attendance',
    punch ? (yes ? 'Your time has been corrected' : 'Your correction was not approved')
          : (yes ? 'Your leave is approved' : 'Your leave was not approved'), body, undefined, o.mark) };
}

/* The whole month, rather than the day: the record as a picture and the same
   thing as a workbook to open in Excel. The daily message answers "who is in
   today"; this one is what gets sent on to somebody who wants the month. */
/* A word about what each sheet holds, keyed by the name on its tab. Only the
   three the workbook builds are described; anything else gets its name, a
   plain page icon and no description, because a wrong description is worse
   than none. */
const SHEET_SAID = {
  'all employees': ['\uD83D\uDCCA', 'Every day of the month, everybody side by side'],
  'performance':   ['\uD83D\uDCC8', 'Hours met, lateness and the month\u2019s score per person'],
  'leave record':  ['\uD83D\uDCC5', 'What was taken, what it was charged to, and what is left']
};
function monthEmail(o) {
  const words = DEFAULT_TEXT.month;
  const say = { month: o.monthLabel || '', org: o.orgName || 'Attendance',
                n: String(o.shown == null ? '' : o.shown), days: String(o.days == null ? '' : o.days) };
  const body = [];
  const intro = fillText(o.intro || words.intro, say);
  if (intro) {
    body.push('<div style="margin:0 0 16px;font-size:13.5px;line-height:1.55;">'
      + lines(intro) + '</div>');
  }
  /* What is in the file, stated before the picture, so it reads even where
     images are turned off. */
  const people = (o.people || []).filter(p => p && p.name);
  const facts = [];
  if (o.monthLabel) facts.push(['Month', o.monthLabel]);
  /* The head count, only where the names themselves are not below. It said
     "10 of 12" on a card, which tells a reader how many people are in the file
     and nothing about which ones - and the question actually asked of a
     monthly report is whether a particular person is in it. Where the list is
     named the card is the same fact twice, and the heading over the list says
     it better. Where no list was passed the card is the only place the count
     appears at all, so it stays. */
  if (o.shown != null && !people.length) {
    facts.push(['Employees', String(o.shown) + (o.hidden ? (' of ' + (o.shown + o.hidden)) : '')]);
  }
  if (o.days != null) facts.push(['Days', String(o.days)]);
  if (facts.length) {
    body.push('<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;margin:0 0 14px;">'
      + '<tr>' + facts.map(function (f) {
          return '<td valign="top" style="padding:0 3px;">'
            + '<div style="border:1px solid ' + LINE + ';border-radius:10px;padding:9px 6px;text-align:center;">'
            + '<div style="font-size:15px;font-weight:700;color:' + INK + ';line-height:1.2;">' + esc(f[1]) + '</div>'
            + '<div style="font-size:10.5px;font-weight:600;color:' + SOFT + ';">' + esc(f[0]) + '</div>'
            + '</div></td>';
        }).join('') + '</tr></table>');
  }
  /* No picture of the grid here. A month is too wide to read as an image in a
     message, and the workbook says the same thing properly - it is the point of
     this message, not an extra. */
  if (o.fileName) {
    /* Which sheets are in it, by the names on their tabs, each on a line of
       its own with a word about what it holds.

       It used to be one sentence - 'three sheets: All employees, Performance
       and Leave record' - which names them but leaves somebody to guess which
       one answers their question. The names still come from the file itself:
       the leave ledger and the performance reckoning are each built in a try
       of their own and can be left out, so neither the number nor the names
       are fixed, and a sheet this does not recognise gets its name and no
       description rather than a confident wrong one.

       Nothing passed at all, it falls back to the old sentence: a caller that
       does not say what is in the file cannot have it named. */
    const names = (o.sheetNames || []).map(n => String(n || '').trim()).filter(Boolean);
    const said = names.length === 1 ? 'one sheet'
      : names.length === 2 ? 'two sheets'
      : names.length === 3 ? 'three sheets'
      : (names.length + ' sheets');
    body.push('<div style="border:1px solid ' + LINE + ';border-left:3px solid ' + BLUE + ';border-radius:10px;'
      + 'padding:' + (names.length ? '13px 15px' : '11px 13px') + ';margin:0 0 10px;'
      + 'font-size:12.5px;line-height:1.5;">'
      + (names.length
          ? ('<div style="color:' + INK + ';margin:0 0 9px;"><b>' + esc(o.fileName)
             + '</b> is attached \u2014 ' + said + ':</div>'
             + '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;">'
             + names.map(function (n) {
                 const d = SHEET_SAID[n.toLowerCase()] || ['\uD83D\uDCC4', ''];
                 return '<tr>'
                   + '<td valign="top" width="26" style="padding:4px 0;font-size:15px;line-height:1.3;">'
                   +   d[0] + '</td>'
                   + '<td valign="top" style="padding:4px 0;font-size:12.5px;line-height:1.45;">'
                   +   '<b>' + esc(n) + '</b>'
                   +   (d[1] ? ('<br><span style="color:' + SOFT + ';">' + esc(d[1]) + '</span>') : '')
                   + '</td></tr>';
               }).join('')
             + '</table>')
          : ('<b>' + esc(o.fileName) + '</b> is attached \u2014 one sheet with everybody side '
             + 'by side, and one saying how they did over the month.'))
      + '</div>');
  }
  /* And who the month is about. Two columns, because a list read down a column
     is scanned for a name and a paragraph of them has to be read. */
  if (people.length) {
    const half = Math.ceil(people.length / 2);
    const column = list => '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;">'
      + list.map(function (p) {
          return '<tr><td style="padding:3px 0;font-size:12.5px;color:' + INK + ';">' + esc(p.name) + '</td>'
            + (p.shift
                ? ('<td align="right" style="padding:3px 0;font-size:11px;color:' + SOFT + ';'
                   + 'font-family:Consolas,Menlo,monospace;white-space:nowrap;">' + esc(p.shift) + '</td>')
                : '<td></td>')
            + '</tr>';
        }).join('')
      + '</table>';
    /* Capped on the way in, so say what is missing rather than letting the
       list quietly stop short. */
    const total = (o.shown != null && o.shown > people.length) ? o.shown : people.length;
    const over = total - people.length;
    const rest = [];
    if (over > 0) rest.push(over + ' more ' + (over === 1 ? 'is' : 'are') + ' in the file, not named here.');
    if (o.hidden) rest.push(o.hidden + ' more ' + (o.hidden === 1 ? 'is' : 'are')
      + ' on the books and ' + (o.hidden === 1 ? 'was' : 'were') + ' not shown this month.');
    body.push('<div style="border:1px solid ' + LINE + ';border-radius:10px;padding:13px 15px;margin:0 0 10px;">'
      + '<div style="font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;'
      +   'color:' + SOFT + ';margin:0 0 9px;">'
      +   (people.length === 1 ? 'The one person in this month'
                              : ('The ' + people.length + ' people in this month'))
      + '</div>'
      + '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;">'
      + '<tr><td valign="top" width="50%" style="padding-right:10px;">' + column(people.slice(0, half)) + '</td>'
      + (people.length > half
          ? ('<td valign="top" width="50%" style="padding-left:10px;border-left:1px solid ' + LINE + ';">'
             + column(people.slice(half)) + '</td>')
          : '<td width="50%"></td>')
      + '</tr></table>'
      + (rest.length
          ? ('<div style="font-size:11.5px;color:' + SOFT + ';margin-top:10px;padding-top:9px;'
             + 'border-top:1px solid ' + LINE + ';">' + esc(rest.join(' ')) + '</div>')
          : '')
      + '</div>');
  }
  const footer = fillText(o.footer || words.footer, say);
  if (footer) {
    body.push('<div style="margin-top:16px;padding-top:12px;border-top:1px solid ' + LINE + ';'
      + 'font-size:12px;color:' + SOFT + ';">' + lines(footer) + '</div>');
  }
  if (o.siteUrl) body.push('<div style="margin-top:16px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  const subject = fillText((o.subject && o.subject.trim()) ? o.subject : words.subject, say);
  /* Two sends of the same month are otherwise the same message word for word,
     and Gmail hides a repeat behind a "..." - which is how one arrived looking
     as though it had no content at all. The hour it went makes each one its
     own. */
  const stamp = (o.monthLabel || 'The month') + (o.sentAt ? (' \u00b7 sent ' + o.sentAt) : '');
  return { subject: subject,
           html: layout(o.orgName || 'Attendance', stamp, body, undefined, o.mark) };
}

/* The holiday reminder: what is closed, when, and how far off it is. */
function holidayEmail(o) {
  const list = o.holidays || [];
  if (!list.length) return null;
  const words = DEFAULT_TEXT.holiday;
  const first = list[0];
  const say = { name: first.name || 'Holiday', date: first.when,
                days: String(first.away == null ? '' : first.away), org: o.orgName || 'Attendance' };
  const body = [];
  const intro = fillText(o.intro || words.intro, say);
  if (intro) {
    body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
      + lines(intro) + '</div>');
  }
  list.forEach(function (h) {
    body.push('<div style="border:1px solid ' + LINE + ';border-left:3px solid #B45309;border-radius:10px;'
      + 'padding:12px 14px;margin:0 0 10px;">'
      + '<div style="font-size:15px;font-weight:700;">' + esc(h.name || 'Holiday') + '</div>'
      + '<div style="font-size:13px;color:' + SOFT + ';margin-top:3px;">' + esc(h.when)
      +   (h.away != null ? (' \u00b7 ' + (h.away === 0 ? 'today' : h.away === 1 ? 'tomorrow'
                             : ('in ' + h.away + ' days'))) : '') + '</div>'
      /* Whatever the office added about this one - which half the day is off,
         who is still in. Not quoted: it is a note about the day rather than
         somebody speaking. */
      + saidBand(h.note, { quoted: false, margin: '6px 0 0' })
      + '</div>');
  });
  const footer = fillText(o.footer || words.footer, say);
  if (footer) {
    body.push('<div style="margin-top:16px;padding-top:12px;border-top:1px solid ' + LINE + ';'
      + 'font-size:12px;color:' + SOFT + ';">' + lines(footer) + '</div>');
  }
  if (o.siteUrl) body.push('<div style="margin-top:16px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  const subject = fillText((o.subject && o.subject.trim()) ? o.subject : words.subject, say);
  return { subject: subject, html: layout(o.orgName || 'Attendance', 'A holiday is coming up', body, undefined, o.mark) };
}

/* One new request, sent as it is raised. */
function requestEmail(o) {
  const r = o.req;
  /* The same words the other leave messages take their placeholders from:
     {name} the person who asked, {approver} whoever this copy is going to for
     the first word, {org} the office. Without this the words came through with
     the braces still in them. */
  const say = { name: r.empName || '', org: o.orgName || 'Attendance',
                kind: kindName(r.leaveType), dates: dateRange(r.dateFrom, r.dateTo) };
  if (o.approver) say.approver = o.approver;
  const punch = r.leaveType === 'PUNCH';
  const words = punch ? DEFAULT_TEXT.punch : null;
  const intro = fillText(o.intro || (words ? words.intro : ''), say);
  const footer = fillText(o.footer || (words ? words.footer : ''), say);
  /* The office's own subject where it has written one on the correction tab,
     and the one this comes with where it has not - the same bargain every
     other tab strikes. */
  const said = punch ? fillText(o.subjectText || '', say).trim() : '';
  /* How many days, in the subject, because that is the number the decision
     turns on and it was only inside the message: the line said which leave,
     who, and two dates, and whoever read it in a list of mail had to count
     between them before knowing whether this was an afternoon or a fortnight.

     Last, after the dates, as one more fact separated the way the other three
     are. It reads in the order the thing happened - what, who, when, how long
     - and the line stays one kind of list rather than a list with a bracket
     on the end of it.

     dayCount is the card's own, so the subject and the card can never
     disagree, and it stays quiet where a count would mislead: a half day
     says how much it is in its own name, and a correction takes no day of
     leave at all. The office's own wording on the correction tab wins over
     the whole line, as it did before. */
  const span = dayCount(r);
  return {
    subject: said || ((punch ? 'Punch correction' : kindName(r.leaveType)) + ' · ' + r.empName
             + ' · ' + dateRange(r.dateFrom, r.dateTo)
             + (span ? ' · ' + span : '')),
    html: layout(o.orgName || 'Attendance',
      o.heading || 'A request is waiting for a decision', [
      intro ? ('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
                 + lines(intro) + '</div>') : '',
      requestCard(r, o.links, 'Raised ' + (r.createdAt ? fmtDay(String(r.createdAt).slice(0, 10)) : 'just now'), o.names),
      footer ? ('<div style="margin-top:16px;padding-top:12px;border-top:1px solid ' + LINE + ';'
                  + 'font-size:12px;color:' + SOFT + ';">' + lines(footer) + '</div>') : '',
      o.siteUrl ? ('<div style="margin-top:8px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>') : ''
    ], undefined, o.mark)
  };
}

/* The page a button opens: it states what will happen and asks once. */
function confirmPage(o) {
  const act = o.action === 'approve' ? 'Approve' : 'Reject';
  const warn = o.action === 'reject' && o.unrequested
    ? '<p style="color:#B3261E;">Rejecting removes the day from the attendance record.</p>' : '';
  return '<!doctype html><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + esc(act) + ' · Attendance</title>'
    + '<body style="margin:0;background:#F3F6FB;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:' + INK + ';">'
    + '<div style="max-width:460px;margin:40px auto;background:#fff;border:1px solid ' + LINE + ';border-radius:14px;padding:22px;">'
    + '<h2 style="margin:0 0 10px;font-size:17px;">' + esc(act) + ' this request?</h2>'
    + '<p style="color:' + SOFT + ';font-size:14px;line-height:1.5;margin:0 0 14px;">' + esc(o.summary) + '</p>'
    + warn
    + '<form method="POST" action="' + esc(o.postTo) + '">'
    /* A decision usually has a reason, and whoever it lands on should hear it.
       Who that is depends on the decision: a refusal is read by the person who
       asked, a first approver's yes by the management who give the final word,
       and a final yes by the person again. Optional in every case - an empty
       box decides it on its own, as before.

       The first approver had no box at all. Their yes arrived as a bare name,
       and anything they knew about why it should go through - that the week is
       covered, that it was agreed in person - had to be said in a separate
       mail or not at all. */
    + (function () {
        const whose = o.action === 'reject'
          ? ('A word for ' + esc(o.who || 'them') + ', if you want to give one')
          : (o.firstStage
              ? 'A word for the management with your approval, if you want to give one'
              : ('A word for ' + esc(o.who || 'them') + ' with your approval, if you want to give one'));
        const hint = o.action === 'reject' ? 'e.g. We are short-handed that week'
          : (o.firstStage ? 'e.g. The week is covered, Rahul is in' : 'e.g. Enjoy the break');
        return '<label style="display:block;font-size:12.5px;color:' + SOFT + ';margin:0 0 6px;">'
          + whose + ' (optional)</label>'
          + '<textarea name="note" rows="3" maxlength="500" placeholder="' + esc(hint) + '"'
          + ' style="width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid ' + LINE + ';'
          + 'border-radius:9px;font:inherit;font-size:13px;resize:vertical;margin-bottom:12px;"></textarea>';
      })()
    + '<button type="submit" style="border:0;border-radius:8px;padding:10px 20px;font-size:14px;font-weight:600;color:#fff;'
    + 'background:' + (o.action === 'approve' ? '#137A3B' : '#B3261E') + ';cursor:pointer;">Yes, ' + esc(act.toLowerCase()) + '</button>'
    + '</form></div></body>';
}
/* The message that carries a password link. An invitation and a forgotten
   password are the same errand with different words: the link is the point,
   and it says how long it is good for. */
function passwordEmail(o) {
  const invite = o.kind === 'invite';
  const who = o.name && o.name !== 'Admin' ? o.name : '';
  const body = [];
  body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
    + (who ? ('Dear ' + esc(who) + ',<br><br>') : '')
    + (invite
        ? ('An account has been made for you on the ' + esc(o.orgName || 'Attendance') + ' dashboard, '
           + 'signed in with <b>' + esc(o.email) + '</b>. Choose a password and it is yours.')
        : ('Somebody asked to reset the password for <b>' + esc(o.email) + '</b>. '
           + 'Choose a new one below. If it was not you, nothing has changed - ignore this message.'))
    + '</div>');
  body.push('<div style="margin:0 0 14px;">' + button(o.link, invite ? 'Set your password' : 'Choose a new password') + '</div>');
  body.push('<div style="font-size:12px;color:' + SOFT + ';line-height:1.5;">'
    + 'The link is good for ' + esc(o.goodFor) + ', and works once. '
    + 'If it has run out, ask an admin for another - or use "Forgot password?" on the sign-in card.'
    + '</div>');
  return { subject: invite ? ('Set your password · ' + (o.orgName || 'Attendance'))
                           : ('Reset your password · ' + (o.orgName || 'Attendance')),
           html: layout(o.orgName || 'Attendance', invite ? 'Welcome' : 'Password reset', body, undefined, o.mark) };
}

/* The page that link opens: two boxes and nothing else. Posted back to the
   same address, which is the only thing that can set the password. */
function passwordPage(o) {
  const field = function (id, label) {
    return '<label for="' + id + '" style="display:block;font-size:12.5px;color:' + SOFT + ';margin:0 0 5px;">'
      + esc(label) + '</label>'
      + '<input id="' + id + '" name="' + id + '" type="password" required minlength="8" autocomplete="new-password"'
      + ' style="width:100%;box-sizing:border-box;padding:10px;border:1px solid ' + LINE + ';border-radius:9px;'
      + 'font:inherit;font-size:14px;margin-bottom:12px;">';
  };
  return '<!doctype html><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>Set your password</title>'
    + '<body style="margin:0;background:#F3F6FB;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:' + INK + ';">'
    + '<div style="max-width:420px;margin:40px auto;background:#fff;border:1px solid ' + LINE + ';border-radius:14px;padding:22px;">'
    + '<h2 style="margin:0 0 6px;font-size:17px;">' + (o.invite ? 'Set your password' : 'Choose a new password') + '</h2>'
    + '<p style="color:' + SOFT + ';font-size:13.5px;line-height:1.5;margin:0 0 16px;">'
    +   'For <b>' + esc(o.email) + '</b>. At least 8 characters.</p>'
    + (o.error ? ('<p style="color:#B3261E;font-size:13px;margin:0 0 12px;">' + esc(o.error) + '</p>') : '')
    + '<form method="POST" action="' + esc(o.postTo) + '">'
    +   field('pw1', 'New password')
    +   field('pw2', 'Repeat it')
    +   '<button type="submit" style="border:0;border-radius:8px;padding:11px 20px;font-size:14px;font-weight:600;'
    +   'color:#fff;background:' + BLUE + ';cursor:pointer;width:100%;">Save the password</button>'
    + '</form></div></body>';
}

function resultPage(title, detail, ok, link) {
  return '<!doctype html><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + esc(title) + '</title>'
    + '<body style="margin:0;background:#F3F6FB;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:' + INK + ';">'
    + '<div style="max-width:460px;margin:40px auto;background:#fff;border:1px solid ' + LINE + ';border-radius:14px;padding:22px;">'
    + '<h2 style="margin:0 0 10px;font-size:17px;color:' + (ok ? '#137A3B' : '#B3261E') + ';">' + esc(title) + '</h2>'
    + '<p style="color:' + SOFT + ';font-size:14px;line-height:1.5;margin:0;">' + esc(detail) + '</p>'
    + (link ? ('<div style="margin-top:16px;">' + button(link, 'Go to the sign-in page') + '</div>') : '')
    + '</div></body>';
}

/* Somebody has moved their own hours for a day. Like the excused late mark
   this is told, not asked: it is already the measure their day is taken
   against. What the message has to carry is the thing the office would
   otherwise have to go and look up - what the hours were before. */
function shiftEmail(o) {
  const items = (o.items || []).filter(Boolean);
  if (!items.length) return null;
  const one = items.length === 1;
  const say = { n: String(items.length), org: o.orgName || 'Attendance',
                who: namesIn(items), date: fmtDay(items[0].day) };
  const body = [];
  const written = fillText(o.intro, say).trim();
  body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
    + (written
        ? esc(written).replace(/\n/g, '<br>')
        : ((one ? 'Somebody has set their own hours for a day.'
                : (items.length + ' people have set their own hours for a day.'))
           + '<br><span style="color:' + SOFT + ';">Already on the record \u2014 nothing is being '
           + 'asked of you. It is the one day only; the standing shift is untouched.</span>'))
    + '</div>');
  items.forEach(function (it) {
    body.push('<div style="padding:10px 12px;margin-bottom:8px;border:1px solid ' + LINE + ';border-radius:10px;">'
      + '<div style="font-size:13.5px;"><b>' + esc(it.name) + '</b>'
      + '<span style="color:' + SOFT + ';"> \u00b7 ' + esc(fmtDay(it.day)) + '</span></div>'
      + '<div style="font-size:13px;margin-top:6px;">'
      + (it.to ? ('<b>' + esc(it.to) + '</b>') : '<b>back to their usual hours</b>')
      + '<span style="color:' + SOFT + ';"> \u2014 '
      + (it.from ? ('was ' + esc(it.from)) : 'the day had no hours of its own before') + '</span></div>'
      + saidBand(it.note)
      + '</div>');
  });
  if (o.siteUrl) body.push('<div style="margin-top:14px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  const foot = fillText(o.footer, say).trim();
  if (foot) body.push('<div style="margin-top:14px;font-size:12.5px;color:' + SOFT
    + ';line-height:1.6;">' + esc(foot).replace(/\n/g, '<br>') + '</div>');
  const subject = fillText(o.subject, say).trim();
  return {
    subject: subject || (one
      ? ('Shift changed \u00b7 ' + items[0].name + ' \u00b7 ' + fmtDay(items[0].day))
      : ('Shift changed \u00b7 ' + items.length + ' days')),
    html: layout(o.orgName || 'Attendance', one ? 'Hours set for a day' : 'Hours set for a day', body, undefined, o.mark)
  };
}

/* Somebody has marked a day as spent out on a visit.

   The same bargain as the hours above: a visit is theirs to say, it counts the
   moment it is said, and nobody is being asked to agree to it. It was the one
   self-made mark nobody was told about at all - the day turned green on the
   grid and the office found out by looking. What this has to carry that the
   shift message does not is where they went, and that the day is credited
   rather than taken off. */
function visitEmail(o) {
  const items = (o.items || []).filter(Boolean);
  if (!items.length) return null;
  const one = items.length === 1;
  const say = { n: String(items.length), org: o.orgName || 'Attendance',
                who: namesIn(items), date: fmtDay(items[0].day) };
  const body = [];
  const written = fillText(o.intro, say).trim();
  body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
    + (written
        ? esc(written).replace(/\n/g, '<br>')
        : ((one ? 'Somebody has marked themselves out on a visit for a day.'
                : (items.length + ' people have marked themselves out on a visit.'))
           + '<br><span style="color:' + SOFT + ';">Already on the record \u2014 nothing is being '
           + 'asked of you. The day is credited as a working day.</span>'))
    + '</div>');
  items.forEach(function (it) {
    body.push('<div style="padding:10px 12px;margin-bottom:8px;border:1px solid ' + LINE + ';border-radius:10px;">'
      + '<div style="font-size:13.5px;"><b>' + esc(it.name) + '</b>'
      + '<span style="color:' + SOFT + ';"> \u00b7 ' + esc(fmtDay(it.day)) + '</span></div>'
      + '<div style="font-size:13px;margin-top:6px;">'
      + (it.detail ? ('<b>' + esc(it.detail) + '</b>') : '<b>out on a visit</b>')
      + '<span style="color:' + SOFT + ';"> \u2014 out of the building, the day credited as '
      + 'worked</span></div>'
      + saidBand(it.reason)
      + '</div>');
  });
  if (o.siteUrl) body.push('<div style="margin-top:14px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  const foot = fillText(o.footer, say).trim();
  if (foot) body.push('<div style="margin-top:14px;font-size:12.5px;color:' + SOFT
    + ';line-height:1.6;">' + esc(foot).replace(/\n/g, '<br>') + '</div>');
  const subject = fillText(o.subject, say).trim();
  return {
    subject: subject || (one
      ? ('Out on a visit \u00b7 ' + items[0].name + ' \u00b7 ' + fmtDay(items[0].day))
      : ('Out on a visit \u00b7 ' + items.length + ' days')),
    html: layout(o.orgName || 'Attendance', one ? 'A day out on a visit' : 'Days out on a visit',
                 body, undefined, o.mark)
  };
}

/* Somebody has taken a short leave or a half day out of their own working day.

   These two used to go the way all leave goes: asked for, waited on, decided.
   For a quarter of a day that is a decision costing more than the thing being
   decided, and the morning it is about is usually over before the answer comes.
   So they are told now rather than asked - the same bargain the excused late
   mark and the self-set hours strike.

   What the message has to carry is what the office would otherwise have to go
   and look up: how much of the day it costs, which half of it went, and that
   nobody had to agree to it. There are no buttons on it. The leave is already
   on the record and already counted against their casual leave. */
function partDayEmail(o) {
  const items = (o.items || []).filter(Boolean);
  if (!items.length) return null;
  const one = items.length === 1;
  /* All of them put back is a different piece of news from any of them taken,
     and the heading should not say the opposite of the message under it. */
  const allBack = items.every(function (it) { return it.removed; });
  const say = { n: String(items.length), org: o.orgName || 'Attendance',
                who: namesIn(items), date: fmtDay(items[0].day),
                kind: items[0].kindName || 'Part day' };
  const body = [];
  const written = fillText(o.intro, say).trim();
  body.push('<div style="margin:0 0 14px;font-size:13.5px;line-height:1.55;">'
    + (written
        ? esc(written).replace(/\n/g, '<br>')
        : ((allBack
              ? (one ? 'Somebody has put back part of a day they had taken off.'
                     : (items.length + ' part days have been put back.'))
              : (one ? 'Somebody has taken part of a day off.'
                     : (items.length + ' people have taken part of a day off.')))
           + '<br><span style="color:' + SOFT + ';">Already on the record \u2014 nothing is '
           + 'being asked of you. A short leave or a half day does not wait for a '
           + 'decision; the leave is counted as it reads here.</span>'))
    + '</div>');
  items.forEach(function (it) {
    const halfSaid = it.half ? (it.half === 'PM' ? 'second half' : 'first half') : '';
    body.push('<div style="padding:10px 12px;margin-bottom:8px;border:1px solid ' + LINE + ';border-radius:10px;">'
      + '<div style="font-size:13.5px;"><b>' + esc(it.name) + '</b>'
      + '<span style="color:' + SOFT + ';"> \u00b7 ' + esc(fmtDay(it.day)) + '</span></div>'
      + (it.removed
          ? ('<div style="font-size:13px;margin-top:6px;"><b>a whole working day again</b>'
             + '<span style="color:' + SOFT + ';"> \u2014 the ' + esc(String(it.kindName).toLowerCase())
             + ' they had taken is off the record, and the leave with it</span></div>')
          : ('<div style="font-size:13px;margin-top:6px;"><b>' + esc(it.kindName || '') + '</b>'
             + (halfSaid ? ('<span style="color:' + SOFT + ';"> \u00b7 ' + halfSaid + ' off</span>') : '')
             + '<span style="color:' + SOFT + ';"> \u2014 ' + esc(it.qty || '') + ' taken'
             + (it.leave ? (' from their ' + esc(it.leave === 'Sick' ? 'sick leave' : 'casual leave')) : '')
             + '</span></div>'))
      + saidBand(it.note)
      /* What they had taken for the same day before they changed their mind,
         so a second message about one day does not read as two days taken. */
      + (it.was ? ('<div style="font-size:12px;color:' + SOFT + ';margin-top:4px;">Changed from the '
                   + esc(String(it.was).toLowerCase()) + ' they had taken for this day.</div>') : '')
      + '</div>');
  });
  if (o.siteUrl) body.push('<div style="margin-top:14px;">' + button(o.siteUrl, 'Open the dashboard', 'plain') + '</div>');
  const foot = fillText(o.footer, say).trim();
  if (foot) body.push('<div style="margin-top:14px;font-size:12.5px;color:' + SOFT
    + ';line-height:1.6;">' + esc(foot).replace(/\n/g, '<br>') + '</div>');
  const subject = fillText(o.subject, say).trim();
  const head = allBack ? 'Part of a day put back' : 'Part of a day taken';
  return {
    subject: subject || (one
      ? ((allBack ? 'Part day put back \u00b7 ' : (items[0].kindName + ' taken \u00b7 '))
         + items[0].name + ' \u00b7 ' + fmtDay(items[0].day))
      : ((allBack ? 'Part days put back \u00b7 ' : 'Part days taken \u00b7 ') + items.length)),
    html: layout(o.orgName || 'Attendance', head, body, undefined, o.mark)
  };
}

module.exports = {
  conf, ready, baseUrl, send, lookup, heldTo: testRecipient,
  signAction, verifyAction, actionToken, ACTION_DAYS,
  esc, stripHtml, layout, button, kindName, dateRange, fmtDay, testRecipient,
  dailyEmail, monthEmail, leaveEmail, tasksEmail, holidayEmail, decisionEmail, requestEmail, excusedEmail,
  remindEmail, shiftEmail, visitEmail, partDayEmail, leaveRecordBlock, requestCard, confirmPage, resultPage, clock, minsSaid,
  passwordEmail, passwordPage,
  DEFAULT_TEXT, fillText
};
