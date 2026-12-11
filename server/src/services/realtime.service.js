/**
 * Live updates for signed-in members, delivered by long polling.
 *
 * A page asks `GET /api/me/live?cursor=…`; the request is held open until something
 * happens for that member (a new message, a new notification) or until it times out,
 * then the page asks again. Long polling is used instead of a socket or an event
 * stream because every request finishes normally, so proxies in front of the API
 * (nginx buffers streamed responses) cannot delay or cut it.
 *
 * State lives in this process: the API runs as one process. Each member keeps a short
 * list of recent events so a page that reconnects a moment late still gets them; a
 * cursor from before a restart is answered with `reset`, and the page reloads its counts.
 */
const crypto = require('crypto');

const BOOT = crypto.randomBytes(4).toString('hex');
const KEEP = 50;                 // recent events kept per member
const KEEP_MS = 5 * 60 * 1000;   // and for at most this long
const MAX_WAITERS_PER_USER = 10; // open tabs per member

let seq = 0;
const recent = new Map();   // userId -> [{ seq, at, event }]
const waiters = new Map();  // userId -> Set<waiter>

const waitMs = () => {
  const n = Number(process.env.LIVE_WAIT_MS);
  return Number.isFinite(n) && n >= 0 ? n : 25000;
};

function cursorNow() { return `${BOOT}.${seq}`; }

function parseCursor(raw) {
  const m = /^([0-9a-f]{8})\.(\d+)$/.exec(String(raw || ''));
  if (!m) return null;
  return { boot: m[1], seq: Number(m[2]) };
}

function trim(list) {
  const cutoff = Date.now() - KEEP_MS;
  while (list.length && (list.length > KEEP || list[0].at < cutoff)) list.shift();
}

function eventsAfter(userId, after) {
  const list = recent.get(userId);
  if (!list) return [];
  trim(list);
  return list.filter((e) => e.seq > after).map((e) => e.event);
}

function wake(userId) {
  const set = waiters.get(userId);
  if (!set) return;
  for (const w of Array.from(set)) w.flush();
}

/**
 * Send an event to one member, or to several.
 * @param {string|string[]} userIds
 * @param {{ type: string }} event
 */
function publish(userIds, event) {
  const ids = (Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).map(String);
  for (const id of new Set(ids)) {
    const list = recent.get(id) || [];
    list.push({ seq: ++seq, at: Date.now(), event });
    trim(list);
    recent.set(id, list);
    wake(id);
  }
}

/** Send an event to every member with a page open right now. */
function publishToConnected(event, { exceptUserId = null } = {}) {
  const ids = Array.from(waiters.keys()).filter((id) => !exceptUserId || id !== String(exceptUserId));
  if (ids.length) publish(ids, event);
}

/**
 * Express handler: answers with { cursor, events, reset? } as soon as there is
 * something to say, or with no events after the wait time.
 */
function handle(req, res) {
  const userId = String(req.user.id);
  res.set('Cache-Control', 'no-store');
  const given = parseCursor(req.query.cursor);

  // First call, or a cursor from before a restart: hand out a fresh cursor.
  if (!given || given.boot !== BOOT) {
    return res.json({ success: true, cursor: cursorNow(), events: [], reset: Boolean(given) });
  }
  const ready = eventsAfter(userId, given.seq);
  if (ready.length) return res.json({ success: true, cursor: cursorNow(), events: ready });

  let set = waiters.get(userId);
  if (!set) { set = new Set(); waiters.set(userId, set); }
  // Too many open tabs: drop the oldest wait (it answers empty and asks again later).
  if (set.size >= MAX_WAITERS_PER_USER) set.values().next().value.flush();

  let done = false;
  const waiter = {
    flush() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      set.delete(waiter);
      if (!set.size) waiters.delete(userId);
      if (res.writableEnded || res.destroyed) return;
      res.json({ success: true, cursor: cursorNow(), events: eventsAfter(userId, given.seq) });
    }
  };
  const timer = setTimeout(() => waiter.flush(), waitMs());
  set.add(waiter);
  req.on('close', () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    set.delete(waiter);
    if (!set.size) waiters.delete(userId);
  });
  return undefined;
}

function connectedCount() { return waiters.size; }

/** Forget a member's queued events (account deleted). */
function forget(userId) {
  recent.delete(String(userId));
  wake(String(userId));
}

module.exports = { publish, publishToConnected, handle, connectedCount, forget };
