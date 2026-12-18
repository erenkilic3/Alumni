/**
 * Public status page data.
 *
 * The server counts the minutes it was running, per UTC day (a beat each minute, table
 * uptime_days). A day's uptime is the minutes counted over the minutes it could have been
 * counted (the whole day, or since tracking began / until now). When the server finds at
 * start-up that it was not running for over 5 minutes, that is recorded as an incident.
 * A restart for an update takes well under a minute and does not count as one.
 */
const db = require('../db');

const DAY_MS = 864e5;
const memory = { days: new Map(), incidents: [] };
let lastBeat = 0;

const dayKey = (t) => new Date(t).toISOString().slice(0, 10);

async function beat(now = Date.now()) {
  if (now - lastBeat < 50 * 1000) return; // one count a minute, however often it is called
  lastBeat = now;
  const day = dayKey(now);
  if (db.isDbConnected) {
    await db.query(
      `INSERT INTO uptime_days (day, up_minutes, first_beat, last_beat) VALUES ($1, 1, $2, $2)
       ON CONFLICT (day) DO UPDATE SET up_minutes = uptime_days.up_minutes + 1, last_beat = EXCLUDED.last_beat`,
      [day, new Date(now)]);
    return;
  }
  const d = memory.days.get(day) || { up: 0, firstBeat: now, lastBeat: now };
  d.up += 1;
  d.lastBeat = now;
  memory.days.set(day, d);
}

async function recordIncident(startedAt, endedAt, kind = 'down') {
  if (db.isDbConnected) {
    await db.query('INSERT INTO status_incidents (started_at, ended_at, kind) VALUES ($1, $2, $3)', [new Date(startedAt), new Date(endedAt), kind]);
    return;
  }
  memory.incidents.push({ startedAt: new Date(startedAt).toISOString(), endedAt: new Date(endedAt).toISOString(), kind });
}

async function loadDays(since) {
  if (db.isDbConnected) {
    const r = await db.query('SELECT day, up_minutes, first_beat FROM uptime_days WHERE day >= $1 ORDER BY day', [dayKey(since)]);
    return r.rows.map((x) => ({ day: x.day instanceof Date ? x.day.toISOString().slice(0, 10) : String(x.day).slice(0, 10), up: x.up_minutes, firstBeat: new Date(x.first_beat).getTime() }));
  }
  return [...memory.days.entries()].filter(([d]) => d >= dayKey(since)).map(([day, v]) => ({ day, up: v.up, firstBeat: v.firstBeat }));
}

async function loadIncidents(since) {
  if (db.isDbConnected) {
    const r = await db.query('SELECT started_at, ended_at, kind FROM status_incidents WHERE ended_at >= $1 ORDER BY started_at DESC LIMIT 50', [new Date(since)]);
    return r.rows.map((x) => ({ startedAt: new Date(x.started_at).toISOString(), endedAt: new Date(x.ended_at).toISOString(), kind: x.kind }));
  }
  return memory.incidents.filter((i) => new Date(i.endedAt).getTime() >= since).reverse();
}

let cached = { at: 0, data: null };

/** @returns {Promise<object>} what /api/status shows (cached for a minute). */
async function report(now = Date.now(), { fresh = false } = {}) {
  if (!fresh && cached.data && now - cached.at < 60 * 1000) return cached.data;
  const since = now - 89 * DAY_MS;
  const rows = await loadDays(since).catch(() => []);
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const tracking = rows.length ? Math.min(...rows.map((r) => r.firstBeat)) : null;
  const days = [];
  let upSum = 0;
  let possibleSum = 0;
  for (let i = 89; i >= 0; i--) {
    const start = new Date(dayKey(now - i * DAY_MS) + 'T00:00:00Z').getTime();
    const end = Math.min(start + DAY_MS, now);
    const from = tracking ? Math.max(start, tracking) : null;
    const key = dayKey(start);
    if (!tracking || from >= end) { days.push({ day: key, uptime: null }); continue; }
    const possible = Math.max(1, Math.round((end - from) / 60000));
    const up = Math.min(possible, (byDay.get(key) || { up: 0 }).up);
    upSum += up;
    possibleSum += possible;
    days.push({ day: key, uptime: Math.round((up / possible) * 10000) / 100 });
  }
  const incidents = (await loadIncidents(since).catch(() => [])).map((x) => ({ ...x, minutes: Math.round((new Date(x.endedAt) - new Date(x.startedAt)) / 60000) }));
  const data = {
    status: db.isDbConnected ? 'operational' : 'degraded',
    database: db.isDbConnected,
    commit: process.env.GIT_COMMIT || null,
    runningSince: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    trackingSince: tracking ? new Date(tracking).toISOString() : null,
    uptime90: possibleSum ? Math.round((upSum / possibleSum) * 10000) / 100 : null,
    days,
    incidents,
    checkedAt: new Date(now).toISOString()
  };
  cached = { at: now, data };
  return data;
}

function _reset() { memory.days.clear(); memory.incidents = []; lastBeat = 0; cached = { at: 0, data: null }; }

module.exports = { beat, recordIncident, report, _reset };
