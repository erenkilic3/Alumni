const express = require('express');
const router = express.Router();
const { signedIn, alumniOrAdmin, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const Events = require('../models/event.model');
const notify = require('../services/notify.service');
const { siteUrl } = require('../utils/site-url');

/**
 * Events and RSVPs.
 *
 *   GET    /api/events?when=upcoming|past|all     list (public); `going` is set for the signed-in member
 *   GET    /api/events/:id                         one event (public); attendees for signed-in members
 *   GET    /api/events/:id/ics                     calendar file
 *   POST   /api/events                             create (alumni, admin)
 *   PATCH  /api/events/:id                         change (organiser, admin); attendees are told
 *   DELETE /api/events/:id                         cancel (organiser, admin); attendees are told
 *   POST   /api/events/:id/rsvp                    I'm going (signed in)
 *   DELETE /api/events/:id/rsvp                    I'm not going any more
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

router.get('/api/events/:id', async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    const event = await decorate(req, e);
    // Who is going is only shown to members.
    const attendees = req.user ? await Events.attendees(e.id) : null;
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

router.get('/api/events/:id/ics', async (req, res, next) => {
  try {
    const e = await Events.findById(req.params.id);
    if (!e) return bad(res, 'Event not found.', 404);
    const url = `${siteUrl(req)}/events/${e.id}`;
    const end = e.endsAt || new Date(new Date(e.startsAt).getTime() + 2 * 3600e3).toISOString();
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//AlumniSphere//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:event-${e.id}@alumnisphere`,
      `DTSTAMP:${icsDate(new Date().toISOString())}`,
      `DTSTART:${icsDate(e.startsAt)}`,
      `DTEND:${icsDate(end)}`,
      `SUMMARY:${icsText(e.title)}`,
      `DESCRIPTION:${icsText([e.description, e.onlineUrl, url].filter(Boolean).join('\n\n'))}`,
      ...(e.location ? [`LOCATION:${icsText(e.location)}`] : e.onlineUrl ? [`LOCATION:${icsText(e.onlineUrl)}`] : []),
      `URL:${url}`,
      'END:VEVENT', 'END:VCALENDAR'
    ];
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

module.exports = router;
