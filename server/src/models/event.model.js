/**
 * Events (reunions, career days, talks) and RSVPs.
 * PostgreSQL when connected, in-memory otherwise.
 */
const crypto = require('crypto');
const db = require('../db');

// Ticket codes: 8 characters people can read out and type (no 0/O, 1/I/L).
const TICKET_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function newTicketCode() {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) out += TICKET_ALPHABET[bytes[i] % TICKET_ALPHABET.length];
  return out;
}
/** 'abcd-efgh' / 'ABCDEFGH' / a check-in link → 'ABCDEFGH', or '' when it can't be a code. */
function normaliseTicketCode(value) {
  let v = String(value || '').trim();
  const m = /[?&]code=([^&#\s]+)/i.exec(v);
  if (m) v = decodeURIComponent(m[1]);
  v = v.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[2-9A-HJKMNP-Z]{8}$/.test(v) ? v : '';
}

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);

function mapRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    title: row.title,
    description: row.description || '',
    location: row.location || '',
    onlineUrl: row.online_url ?? row.onlineUrl ?? '',
    startsAt: iso(row.starts_at ?? row.startsAt),
    endsAt: iso(row.ends_at ?? row.endsAt),
    capacity: row.capacity == null ? null : Number(row.capacity),
    createdBy: row.created_by ?? row.createdBy ?? null,
    organizerName: row.organizer_name ?? row.organizerName ?? '',
    goingCount: Number(row.going_count ?? row.goingCount ?? 0),
    groupId: (row.group_id ?? row.groupId) != null ? String(row.group_id ?? row.groupId) : null,
    groupName: row.group_name ?? row.groupName ?? null,
    createdAt: iso(row.created_at ?? row.createdAt),
    updatedAt: iso(row.updated_at ?? row.updatedAt)
  };
}

const COLUMNS = `e.id, e.title, e.description, e.location, e.online_url, e.starts_at, e.ends_at, e.capacity,
  e.created_by, e.organizer_name, e.created_at, e.updated_at, e.group_id,
  (SELECT g.name FROM member_groups g WHERE g.id = e.group_id) AS group_name,
  (SELECT COUNT(*)::int FROM event_rsvps r WHERE r.event_id = e.id) AS going_count`;

const FIELDS = { title: 'title', description: 'description', location: 'location', onlineUrl: 'online_url', startsAt: 'starts_at', endsAt: 'ends_at', capacity: 'capacity' };

class EventModel {
  constructor() {
    this.events = [];
    this.rsvps = []; // { eventId, userId, createdAt }
    this.seq = 0;
  }

  withCount(e) {
    let groupName = null;
    if (e.groupId) {
      const g = require('./group.model').groups.find((x) => x.id === String(e.groupId));
      groupName = g ? g.name : null;
    }
    return mapRow({ ...e, groupId: groupName ? e.groupId : null, groupName, goingCount: this.rsvps.filter((r) => r.eventId === e.id).length });
  }

  /** @param {{ when?: 'upcoming'|'past'|'all', limit?: number }} opts */
  async list({ when = 'upcoming', limit = 100, groupId = null } = {}) {
    const max = Math.min(Math.max(Number(limit) || 100, 1), 200);
    // An event stays "upcoming" until it ends (or 3 hours after it starts when no end is set).
    if (db.isDbConnected) {
      const endExpr = `COALESCE(e.ends_at, e.starts_at + INTERVAL '3 hours')`;
      const conds = [];
      if (when === 'past') conds.push(`${endExpr} < NOW()`);
      else if (when !== 'all') conds.push(`${endExpr} >= NOW()`);
      const params = [];
      if (groupId) { params.push(String(groupId)); conds.push(`e.group_id = $1`); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const order = when === 'past' ? 'e.starts_at DESC' : 'e.starts_at ASC';
      const res = await db.query(`SELECT ${COLUMNS} FROM events e ${where} ORDER BY ${order}, e.id LIMIT ${max}`, params);
      return res.rows.map(mapRow);
    }
    const now = Date.now();
    const end = (e) => new Date(e.endsAt || new Date(new Date(e.startsAt).getTime() + 3 * 3600e3)).getTime();
    let list = this.events.slice();
    if (groupId) list = list.filter((e) => e.groupId === String(groupId));
    if (when === 'past') list = list.filter((e) => end(e) < now).sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt));
    else if (when !== 'all') list = list.filter((e) => end(e) >= now).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
    return list.slice(0, max).map((e) => this.withCount(e));
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query(`SELECT ${COLUMNS} FROM events e WHERE e.id = $1`, [String(id)]);
      return mapRow(res.rows[0]);
    }
    const e = this.events.find((x) => x.id === String(id));
    return e ? this.withCount(e) : null;
  }

  async findByCreator(userId) {
    if (db.isDbConnected) {
      const res = await db.query(`SELECT ${COLUMNS} FROM events e WHERE e.created_by = $1 ORDER BY e.starts_at DESC`, [String(userId)]);
      return res.rows.map(mapRow);
    }
    return this.events.filter((e) => e.createdBy === String(userId)).map((e) => this.withCount(e));
  }

  async create(data) {
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO events (title, description, location, online_url, starts_at, ends_at, capacity, created_by, organizer_name, group_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [data.title, data.description || '', data.location || null, data.onlineUrl || null, data.startsAt, data.endsAt || null,
          data.capacity ?? null, data.createdBy ? String(data.createdBy) : null, data.organizerName || null, data.groupId ? String(data.groupId) : null]
      );
      return this.findById(res.rows[0].id);
    }
    const now = new Date().toISOString();
    const e = {
      id: String(++this.seq), title: data.title, description: data.description || '', location: data.location || '',
      onlineUrl: data.onlineUrl || '', startsAt: data.startsAt, endsAt: data.endsAt || null, capacity: data.capacity ?? null,
      createdBy: data.createdBy ? String(data.createdBy) : null, organizerName: data.organizerName || '', groupId: data.groupId ? String(data.groupId) : null,
      createdAt: now, updatedAt: now
    };
    this.events.push(e);
    return this.withCount(e);
  }

  async update(id, changes) {
    const keys = Object.keys(changes).filter((k) => FIELDS[k]);
    if (!keys.length) return this.findById(id);
    if (db.isDbConnected) {
      const sets = keys.map((k, i) => `${FIELDS[k]} = $${i + 2}`);
      await db.query(`UPDATE events SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, [String(id), ...keys.map((k) => (changes[k] === '' ? null : changes[k]))]);
      return this.findById(id);
    }
    const e = this.events.find((x) => x.id === String(id));
    if (!e) return null;
    keys.forEach((k) => { e[k] = changes[k]; });
    e.updatedAt = new Date().toISOString();
    return this.withCount(e);
  }

  async delete(id) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM events WHERE id = $1', [String(id)]);
      return res.rowCount > 0;
    }
    const before = this.events.length;
    this.events = this.events.filter((e) => e.id !== String(id));
    this.rsvps = this.rsvps.filter((r) => r.eventId !== String(id));
    return this.events.length < before;
  }

  /** Members going, oldest RSVP first: [{ userId, name, role, alumniId, at }]. */
  async attendees(eventId) {
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT r.user_id, r.created_at, r.checked_in_at, u.name, u.role, a.id AS alumni_id
           FROM event_rsvps r JOIN users u ON u.id = r.user_id
           LEFT JOIN alumni a ON a.user_id = r.user_id
          WHERE r.event_id = $1 ORDER BY r.created_at, r.user_id`,
        [String(eventId)]
      );
      return res.rows.map((r) => ({ userId: r.user_id, name: r.name, role: r.role, alumniId: r.alumni_id ? String(r.alumni_id) : null, at: iso(r.created_at), checkedInAt: iso(r.checked_in_at) }));
    }
    const UserModel = require('./user.model');
    const AlumniModel = require('./alumni.model');
    const out = [];
    for (const r of this.rsvps.filter((x) => x.eventId === String(eventId))) {
      const u = await UserModel.findById(r.userId).catch(() => null);
      if (!u) continue;
      const a = await AlumniModel.findByUserId(u.id).catch(() => null);
      out.push({ userId: String(u.id), name: u.name, role: u.role, alumniId: a ? String(a.id) : null, at: r.createdAt, checkedInAt: r.checkedInAt || null });
    }
    return out;
  }

  async isGoing(eventId, userId) {
    if (!userId) return false;
    if (db.isDbConnected) {
      const res = await db.query('SELECT 1 FROM event_rsvps WHERE event_id = $1 AND user_id = $2', [String(eventId), String(userId)]);
      return res.rowCount > 0;
    }
    return this.rsvps.some((r) => r.eventId === String(eventId) && r.userId === String(userId));
  }

  /** Ids of the given events the member is going to. */
  async goingIds(userId) {
    if (!userId) return new Set();
    if (db.isDbConnected) {
      const res = await db.query('SELECT event_id FROM event_rsvps WHERE user_id = $1', [String(userId)]);
      return new Set(res.rows.map((r) => String(r.event_id)));
    }
    return new Set(this.rsvps.filter((r) => r.userId === String(userId)).map((r) => r.eventId));
  }

  /**
   * RSVP, respecting capacity atomically.
   * @returns {Promise<'added'|'already'|'full'>}
   */
  async addRsvp(eventId, userId, capacity) {
    if (db.isDbConnected) {
      const res = await db.query(
        `INSERT INTO event_rsvps (event_id, user_id)
         SELECT $1, $2 WHERE $3::int IS NULL OR (SELECT COUNT(*) FROM event_rsvps WHERE event_id = $1) < $3::int
         ON CONFLICT DO NOTHING`,
        [String(eventId), String(userId), capacity ?? null]
      );
      if (res.rowCount) return 'added';
      return (await this.isGoing(eventId, userId)) ? 'already' : 'full';
    }
    if (await this.isGoing(eventId, userId)) return 'already';
    if (capacity != null && this.rsvps.filter((r) => r.eventId === String(eventId)).length >= capacity) return 'full';
    this.rsvps.push({ eventId: String(eventId), userId: String(userId), createdAt: new Date().toISOString() });
    return 'added';
  }

  async removeRsvp(eventId, userId) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM event_rsvps WHERE event_id = $1 AND user_id = $2', [String(eventId), String(userId)]);
      return res.rowCount > 0;
    }
    const before = this.rsvps.length;
    this.rsvps = this.rsvps.filter((r) => !(r.eventId === String(eventId) && r.userId === String(userId)));
    return this.rsvps.length < before;
  }

  /**
   * The member's ticket for an event they are going to, created on first use:
   * { code, checkedInAt } or null when they are not going.
   */
  async ticketFor(eventId, userId) {
    if (!userId) return null;
    if (db.isDbConnected) {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const res = await db.query(
            `UPDATE event_rsvps SET ticket_code = COALESCE(ticket_code, $3)
              WHERE event_id = $1 AND user_id = $2 RETURNING ticket_code, checked_in_at`,
            [String(eventId), String(userId), newTicketCode()]
          );
          if (!res.rowCount) return null;
          return { code: res.rows[0].ticket_code, checkedInAt: iso(res.rows[0].checked_in_at) };
        } catch (err) {
          if (err.code !== '23505') throw err; // the code was taken in this event: try another
        }
      }
      throw new Error('Could not create a ticket code.');
    }
    const r = this.rsvps.find((x) => x.eventId === String(eventId) && x.userId === String(userId));
    if (!r) return null;
    while (!r.ticketCode) {
      const code = newTicketCode();
      if (!this.rsvps.some((x) => x.eventId === r.eventId && x.ticketCode === code)) r.ticketCode = code;
    }
    return { code: r.ticketCode, checkedInAt: r.checkedInAt || null };
  }

  /**
   * Check a member in, by ticket code or by user id (the organiser picks them from the list).
   * @returns {Promise<{ status: 'checked_in'|'already'|'not_found', userId?: string, checkedInAt?: string }>}
   */
  async checkIn(eventId, { code = '', userId = '' } = {}, byUserId = null) {
    const c = normaliseTicketCode(code);
    if (!c && !userId) return { status: 'not_found' };
    if (db.isDbConnected) {
      const where = c ? 'ticket_code = $2' : 'user_id = $2';
      const found = await db.query(`SELECT user_id, checked_in_at FROM event_rsvps WHERE event_id = $1 AND ${where}`, [String(eventId), c || String(userId)]);
      if (!found.rowCount) return { status: 'not_found' };
      const row = found.rows[0];
      if (row.checked_in_at) return { status: 'already', userId: String(row.user_id), checkedInAt: iso(row.checked_in_at) };
      const res = await db.query(
        `UPDATE event_rsvps SET checked_in_at = NOW(), checked_in_by = $3
          WHERE event_id = $1 AND user_id = $2 AND checked_in_at IS NULL RETURNING checked_in_at`,
        [String(eventId), String(row.user_id), byUserId ? String(byUserId) : null]
      );
      if (!res.rowCount) return this.checkIn(eventId, { userId: row.user_id }, byUserId); // checked in a moment ago
      return { status: 'checked_in', userId: String(row.user_id), checkedInAt: iso(res.rows[0].checked_in_at) };
    }
    const r = this.rsvps.find((x) => x.eventId === String(eventId) && (c ? x.ticketCode === c : x.userId === String(userId)));
    if (!r) return { status: 'not_found' };
    if (r.checkedInAt) return { status: 'already', userId: r.userId, checkedInAt: r.checkedInAt };
    r.checkedInAt = new Date().toISOString();
    r.checkedInBy = byUserId ? String(byUserId) : null;
    return { status: 'checked_in', userId: r.userId, checkedInAt: r.checkedInAt };
  }

  /** Undo a check-in (scanned the wrong person). */
  async undoCheckIn(eventId, userId) {
    if (db.isDbConnected) {
      const res = await db.query(
        'UPDATE event_rsvps SET checked_in_at = NULL, checked_in_by = NULL WHERE event_id = $1 AND user_id = $2 AND checked_in_at IS NOT NULL',
        [String(eventId), String(userId)]
      );
      return res.rowCount > 0;
    }
    const r = this.rsvps.find((x) => x.eventId === String(eventId) && x.userId === String(userId));
    if (!r || !r.checkedInAt) return false;
    r.checkedInAt = null;
    r.checkedInBy = null;
    return true;
  }

  /** Events the member said they are going to. */
  async rsvpsOf(userId) {
    const ids = await this.goingIds(userId);
    const out = [];
    for (const id of ids) {
      const e = await this.findById(id);
      if (e) out.push({ id: e.id, title: e.title, startsAt: e.startsAt });
    }
    return out;
  }

  /** Remove a member's RSVPs and the events they organised. */
  async deleteForUser(userId) {
    const own = await this.findByCreator(userId);
    for (const e of own) await this.delete(e.id);
    if (db.isDbConnected) await db.query('DELETE FROM event_rsvps WHERE user_id = $1', [String(userId)]);
    else this.rsvps = this.rsvps.filter((r) => r.userId !== String(userId));
    return own.length;
  }
}

module.exports = new EventModel();
module.exports.EventModel = EventModel;
module.exports.normaliseTicketCode = normaliseTicketCode;
