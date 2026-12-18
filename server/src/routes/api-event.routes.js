const express = require('express');
const router = express.Router();
const { signedIn, alumniOrAdmin, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const Events = require('../models/event.model');
const notify = require('../services/notify.service');
// Flagged posts wait for an admin instead of being published (routes/api-held.routes.js).
const holdIfFlagged = (...args) => require('./api-held.routes').holdIfFlagged(...args);
const { siteUrl } = require('../utils/site-url');

/**
 * Events and RSVPs.
 *
 *   GET    /api/events?when=upcoming|past|all     list (public); `going` is set for the signed-in member
 *   GET    /api/events/:id                         one event (public); attendees for signed-in members
 *   GET    /api/events/:id/ics                     calendar file
 *   GET    /api/calendar.ics                       subscription feed of all events
 *   POST   /api/events                             create (alumni, admin)
 *   PATCH  /api/events/:id                         change (organiser, admin); attendees are told
 *   DELETE /api/events/:id                         cancel (organiser, admin); attendees are told
 *   POST   /api/events/:id/rsvp                    I'm going (signed in)
 *   DELETE /api/events/:id/rsvp                    I'm not going any more
 *
 * Tickets and check-in at the door:
 *   GET    /api/events/:id/ticket                  my ticket { code, checkedInAt } (going members)
 *   GET    /api/events/:id/checkins                attendees with check-in times (organiser, admin); ?format=csv
 *   POST   /api/events/:id/checkins                { code } from the QR code, or { userId }   (organiser, admin)
 *   DELETE /api/events/:id/checkins/:userId        undo a check-in (organiser, admin)
 */

const createLimit = rateLimit({ name: 'event-create', windowMs: 60 * 60 * 1000, max: 20, key: (req) => String(req.user ? req.user.id : '') });

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const ended = (e) => new Date(e.endsAt || new Date(new Date(e.startsAt).getTime() + 3 * 3600e3)).getTime() < Date.now();
const canManage = (req, e) => Boolean(req.user && (isAdmin(req) || (e.createdBy && String(e.createdBy) === String(req.user.id))));

/** Check and normalise the editable fields. Returns { value } or { error }. */
function validate(body, { partial = false, current = null } = {}) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const str = (k, max) => (has(k) ? String(body[k] == null ? '' : body[k]).trim().slice(0, max) : undefined);

  const title = str('title', 200);
  if (!partial || title !== undefined) {
    if (!title || title.length < 3) return { error: 'Give the event a title (at least 3 characters).' };
    out.title = title;
  }
  const description = str('description', 5000);
  if (description !== undefined) out.description = description;
  const location = str('location', 200);
  if (location !== undefined) out.location = location;
  const onlineUrl = str('onlineUrl', 500);
  if (onlineUrl !== undefined) {
    if (onlineUrl && !/^https?:\/\/[^\s]+$/i.test(onlineUrl)) return { error: 'The online link must start with http:// or https://.' };
    out.onlineUrl = onlineUrl;
  }
  if (!partial || has('startsAt')) {
    const d = new Date(body.startsAt);
    if (!body.startsAt || Number.isNaN(d.getTime())) return { error: 'Choose when the event starts.' };
    if (d.getTime() < Date.now() - 5 * 60 * 1000) return { error: 'The start time is in the past.' };
    out.startsAt = d.toISOString();
  }
  if (has('endsAt')) {
    if (body.endsAt === '' || body.endsAt == null) out.endsAt = null;
    else {
      const d = new Date(body.endsAt);
      if (Number.isNaN(d.getTime())) return { error: 'The end time is not a valid date.' };
      out.endsAt = d.toISOString();
    }
  }
  const start = out.startsAt || (current && current.startsAt);
  const end = has('endsAt') ? out.endsAt : current && current.endsAt;
  if (start && end && new Date(end) <= new Date(start)) return { error: 'The event must end after it starts.' };
  if (has('capacity')) {
    if (body.capacity === '' || body.capacity == null) out.capacity = null;
    else {
      const n = Number(body.capacity);
      if (!Number.isInteger(n) || n < 1 || n > 100000) return { error: 'Capacity must be a whole number from 1 to 100000.' };
      out.capacity = n;
    }
  }
  if (!partial && !out.location && !out.onlineUrl) return { error: 'Add a place or an online link.' };
  return { value: out };
}

async function decorate(req, e, goingIds) {
  return {
    ...e,
    going: goingIds ? goingIds.has(e.id) : await Events.isGoing(e.id, req.user && req.user.id),
    full: e.capacity != null && e.goingCount >= e.capacity,
    ended: ended(e),
    canManage: canManage(req, e)
  };
}

router.get('/api/events', async (req, res, next) => {
  try {
    const when = ['upcoming', 'past', 'all'].includes(req.query.when) ? req.query.when : 'upcoming';
    const groupId = /^\d+$/.test(String(req.query.groupId || '')) ? String(req.query.groupId) : null;
    const list = await Events.list({ when, limit: req.query.limit, groupId });
    const goingIds = await Events.goingIds(req.user && req.user.id);
    const events = await Promise.all(list.map((e) => decorate(req, e, goingIds)));
    return res.json({ success: true, events });
  } catch (err) {
    return next(err);
  }
});

// Feedback after an event: attendees rate it 1–5 (with an optional note) once it has ended;
// the organiser and admins see the average and the notes.
//   GET /api/events/:id/feedback    { canRate, mine, summary? }
//   PUT /api/events/:id/feedback    { rating, comment }
const feedbackLimit = rateLimit({ name: 'event-feedback', windowMs: 60 * 60 * 1000, max: 30, key: (req) => String(req.user ? req.user.id : '') });
router.get('/api/events/:id/feedback', signedIn, async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    const EventMail = require('../services/event-mail.service');
    const going = await Events.isGoing(e.id, req.user.id);
    const out = { success: true, ended: ended(e), canRate: ended(e) && going, mine: going ? await EventMail.Store.feedbackOf(e.id, req.user.id) : null };
    if (canManage(req, e)) out.summary = await EventMail.Store.summary(e.id);
    return res.json(out);
  } catch (err) { return next(err); }
});
router.put('/api/events/:id/feedback', signedIn, feedbackLimit, async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    if (!ended(e)) return bad(res, 'You can rate the event once it is over.');
    if (!(await Events.isGoing(e.id, req.user.id))) return bad(res, 'Only people who went to the event can rate it.', 403);
    const rating = Number(req.body && req.body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return bad(res, 'Choose a rating from 1 to 5.');
    const comment = String((req.body && req.body.comment) || '').trim().slice(0, 1000);
    const EventMail = require('../services/event-mail.service');
    await EventMail.Store.saveFeedback(e.id, req.user.id, rating, comment);
    return res.json({ success: true, mine: { rating, comment } });
  } catch (err) { return next(err); }
});

router.get('/api/events/:id', async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    const event = await decorate(req, e);
    // Who is going is only shown to members; who has arrived only to the organiser.
    const manage = canManage(req, e);
    const attendees = req.user ? (await Events.attendees(e.id)).map((a) => (manage ? a : { ...a, checkedInAt: undefined })) : null;
    return res.json({ success: true, event, attendees });
  } catch (err) {
    return next(err);
  }
});

const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsDate = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines longer than 75 octets are folded (RFC 5545 §3.1).
const fold = (line) => {
  const out = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 75) {
    let i = 75;
    while (Buffer.byteLength(rest.slice(0, i)) > 75) i--;
    out.push(rest.slice(0, i));
    rest = ' ' + rest.slice(i);
  }
  out.push(rest);
  return out.join('\r\n');
};

/** One VEVENT block for an event. */
function vevent(req, e) {
  const url = `${siteUrl(req)}/events/${e.id}`;
  const end = e.endsAt || new Date(new Date(e.startsAt).getTime() + 2 * 3600e3).toISOString();
  return [
    'BEGIN:VEVENT',
    `UID:event-${e.id}@alumnisphere`,
    `DTSTAMP:${icsDate(e.updatedAt || e.createdAt || new Date().toISOString())}`,
    `DTSTART:${icsDate(e.startsAt)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsText(e.title)}`,
    `DESCRIPTION:${icsText([e.description, e.onlineUrl, url].filter(Boolean).join('\n\n'))}`,
    ...(e.location ? [`LOCATION:${icsText(e.location)}`] : e.onlineUrl ? [`LOCATION:${icsText(e.onlineUrl)}`] : []),
    `URL:${url}`,
    'END:VEVENT'
  ];
}

// Calendar subscription: every event from the last 60 days on; calendar apps refresh it on their own.
router.get('/api/calendar.ics', async (req, res, next) => {
  try {
    const from = Date.now() - 60 * 86400e3;
    const events = (await Events.list({ when: 'all', limit: 200 })).filter((e) => new Date(e.startsAt).getTime() >= from);
    const name = require('../services/branding.service').nameSync();
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AlumniSphere//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      `X-WR-CALNAME:${icsText(name + ' — Events')}`,
      'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
      ...events.flatMap((e) => vevent(req, e)),
      'END:VCALENDAR'
    ];
    res.setHeader('Cache-Control', 'public, max-age=900');
    res.setHeader('Content-Disposition', 'inline; filename="events.ics"');
    res.type('text/calendar; charset=utf-8');
    return res.send(lines.map(fold).join('\r\n') + '\r\n');
  } catch (err) {
    return next(err);
  }
});

router.get('/api/events/:id/ics', async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AlumniSphere//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...vevent(req, e), 'END:VCALENDAR'];
    res.setHeader('Content-Disposition', `attachment; filename="event-${e.id}.ics"`);
    res.type('text/calendar; charset=utf-8');
    return res.send(lines.map(fold).join('\r\n') + '\r\n');
  } catch (err) {
    return next(err);
  }
});

router.post('/api/events', alumniOrAdmin, createLimit, async (req, res, next) => {
  try {
    const { value, error } = validate(req.body || {});
    if (error) return bad(res, error);
    // An event can belong to a group the organiser is in; then only its members are told.
    let group = null;
    if (req.body && req.body.groupId) {
      const Groups = require('../models/group.model');
      group = await Groups.findById(req.body.groupId);
      if (!group) return bad(res, 'That group no longer exists.', 404);
      if (!isAdmin(req) && !(await Groups.roleOf(group.id, req.user.id))) return bad(res, 'Join the group to create events in it.', 403);
    }
    if (await holdIfFlagged(req, res, 'event', { value, groupId: group ? group.id : null }, [value.title, value.description, value.location])) return undefined;
    const event = await Events.create({ ...value, createdBy: req.user.id, organizerName: req.user.name, groupId: group ? group.id : null });
    if (group) await notify.groupEvent(event, group, req.user);
    else await notify.event(event, req.user);
    return res.status(201).json({ success: true, event: await decorate(req, event) });
  } catch (err) {
    return next(err);
  }
});

router.patch('/api/events/:id', signedIn, async (req, res, next) => {
  try {
    const current = await Events.findById(req.params.id);
    if (!current) return bad(res, 'Event not found.', 404);
    if (!canManage(req, current)) return bad(res, 'Only the organiser can change this event.', 403);
    const { value, error } = validate(req.body || {}, { partial: true, current });
    if (error) return bad(res, error);
    if (value.capacity != null && value.capacity < current.goingCount) {
      return bad(res, `${current.goingCount} people are already going; capacity cannot be lower than that.`);
    }
    const event = await Events.update(current.id, value);
    const moved = ['startsAt', 'endsAt', 'location', 'onlineUrl'].some((k) => k in value && (value[k] || '') !== (current[k] || ''));
    if (moved) await notify.eventChanged(event, await Events.attendees(event.id), req.user);
    return res.json({ success: true, event: await decorate(req, event) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/events/:id', signedIn, async (req, res, next) => {
  try {
    const current = await Events.findById(req.params.id);
    if (!current) return bad(res, 'Event not found.', 404);
    if (!canManage(req, current)) return bad(res, 'Only the organiser can cancel this event.', 403);
    const attendees = await Events.attendees(current.id);
    await Events.delete(current.id);
    if (!ended(current)) await notify.eventCancelled(current, attendees, req.user);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/events/:id/rsvp', signedIn, async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    if (ended(e)) return bad(res, 'This event has already taken place.', 409);
    const result = await Events.addRsvp(e.id, req.user.id, e.capacity);
    if (result === 'full') return bad(res, 'Sorry, this event is full.', 409);
    const event = await decorate(req, await Events.findById(e.id));
    return res.status(result === 'added' ? 201 : 200).json({ success: true, event });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/events/:id/rsvp', signedIn, async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    await Events.removeRsvp(e.id, req.user.id);
    const event = await decorate(req, await Events.findById(e.id));
    return res.json({ success: true, event });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------ tickets */

const realtime = require('../services/realtime.service');
const displayCode = (c) => (c ? `${c.slice(0, 4)}-${c.slice(4)}` : '');
const checkinLimit = rateLimit({ name: 'event-checkin', windowMs: 60 * 1000, max: 120, key: (req) => String(req.user ? req.user.id : '') });

router.get('/api/events/:id/ticket', signedIn, async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    const t = await Events.ticketFor(e.id, req.user.id);
    if (!t) return bad(res, "You don't have a ticket for this event. Say you're going first.", 404);
    return res.json({
      success: true,
      ticket: { code: t.code, display: displayCode(t.code), checkedInAt: t.checkedInAt, name: req.user.name, eventId: e.id, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt, location: e.location }
    });
  } catch (err) {
    return next(err);
  }
});

async function managedEvent(req, res) {
  const e = await Events.findById(req.params.id);
  if (!e) { bad(res, 'Event not found.', 404); return null; }
  if (!canManage(req, e)) { bad(res, 'Only the organiser can check people in.', 403); return null; }
  return e;
}

const csvCell = (v) => {
  const s = String(v == null ? '' : v);
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; // no formulas when opened in a spreadsheet
  return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};

router.get('/api/events/:id/checkins', signedIn, async (req, res, next) => {
  try {
    const e = await managedEvent(req, res);
    if (!e) return undefined;
    const attendees = await Events.attendees(e.id);
    const checkedIn = attendees.filter((a) => a.checkedInAt).length;
    if (req.query.format === 'csv') {
      const rows = [['Name', 'Role', 'RSVP', 'Checked in']]
        .concat(attendees.map((a) => [a.name, a.role, a.at, a.checkedInAt || '']));
      res.setHeader('Content-Disposition', `attachment; filename="event-${e.id}-attendance.csv"`);
      res.type('text/csv; charset=utf-8');
      return res.send('\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
    }
    return res.json({ success: true, event: await decorate(req, e), attendees, total: attendees.length, checkedIn });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/events/:id/checkins', signedIn, checkinLimit, async (req, res, next) => {
  try {
    const e = await managedEvent(req, res);
    if (!e) return undefined;
    const body = req.body || {};
    const code = String(body.code || '');
    const userId = String(body.userId || '');
    if (!code && !userId) return bad(res, 'Scan a ticket or type its code.');
    if (code && !Events.normaliseTicketCode(code)) return bad(res, 'That is not a valid ticket code.', 404);
    const result = await Events.checkIn(e.id, code ? { code } : { userId }, req.user.id);
    if (result.status === 'not_found') return bad(res, 'No ticket with this code for this event.', 404);
    const attendee = (await Events.attendees(e.id)).find((a) => String(a.userId) === result.userId) || null;
    if (result.status === 'checked_in') realtime.publish(result.userId, { type: 'ticket', eventId: String(e.id) });
    return res.status(result.status === 'checked_in' ? 201 : 200).json({ success: true, status: result.status, checkedInAt: result.checkedInAt, attendee });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/events/:id/checkins/:userId', signedIn, async (req, res, next) => {
  try {
    const e = await managedEvent(req, res);
    if (!e) return undefined;
    const undone = await Events.undoCheckIn(e.id, req.params.userId);
    if (!undone) return bad(res, 'This person is not checked in.', 404);
    realtime.publish(String(req.params.userId), { type: 'ticket', eventId: String(e.id) });
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
