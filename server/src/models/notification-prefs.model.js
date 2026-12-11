/**
 * Notification preferences: for each kind of notification, whether a member wants
 * it in the bell (inApp) and as a push notification on their devices (push), plus
 * groups they muted. Anything not stored means "on".
 *
 * Stored as one JSON object per member:
 *   { categories: { events: { inApp: true, push: false }, ... }, mutedGroups: ['12'] }
 * PostgreSQL when connected, in-memory otherwise; reads are cached briefly because
 * every notification checks them.
 */
const db = require('../db');

/** Category → notification types. Admin-only categories are shown only to admins. */
const CATEGORIES = {
  messages: { types: ['message'], inAppLocked: true },
  applications: { types: ['application_status', 'application_received'] },
  jobs: { types: ['job_deadline'] },
  mentorship: { types: ['mentorship_request', 'mentorship_accepted', 'mentorship_declined', 'mentorship_ended'] },
  referrals: { types: ['referral_request', 'referral_accepted', 'referral_referred', 'referral_declined'] },
  events: { types: ['event', 'event_changed', 'event_cancelled'] },
  groups: { types: ['group_post', 'group_event'] },
  announcements: { types: ['announcement'] },
  admin: { types: ['report_filed', 'verification_request', 'system_error'], adminOnly: true }
};
// Account notices (verification outcome) are always delivered.
const CATEGORY_OF = {};
for (const [key, c] of Object.entries(CATEGORIES)) for (const t of c.types) CATEGORY_OF[t] = key;

const CHANNELS = ['inApp', 'push'];
const CACHE_MS = 30 * 1000;
const MAX_MUTED_GROUPS = 500;

function normalise(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const categories = {};
  for (const key of Object.keys(CATEGORIES)) {
    const c = (src.categories && src.categories[key]) || {};
    categories[key] = {
      inApp: CATEGORIES[key].inAppLocked ? true : c.inApp !== false,
      push: c.push !== false
    };
  }
  const mutedGroups = Array.isArray(src.mutedGroups)
    ? [...new Set(src.mutedGroups.map(String).filter((g) => /^\d+$/.test(g)))].slice(0, MAX_MUTED_GROUPS)
    : [];
  return { categories, mutedGroups };
}

class NotificationPrefsModel {
  constructor() {
    this.store = new Map(); // memory mode
    this.cache = new Map(); // userId → { at, prefs }
  }

  async get(userId) {
    const id = String(userId);
    const hit = this.cache.get(id);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.prefs;
    let raw = null;
    if (db.isDbConnected) {
      try {
        const res = await db.query('SELECT prefs FROM notification_prefs WHERE user_id = $1', [id]);
        raw = res.rows[0] ? res.rows[0].prefs : null;
      } catch (err) {
        return normalise(null); // table not ready yet: everything on
      }
    } else {
      raw = this.store.get(id) || null;
    }
    const prefs = normalise(raw);
    this.cache.set(id, { at: Date.now(), prefs });
    if (this.cache.size > 5000) this.cache.delete(this.cache.keys().next().value);
    return prefs;
  }

  /**
   * Merge a change: { categories: { events: { push: false } }, mutedGroups: [...] }.
   * Unknown categories and channels are ignored. @returns the full preferences
   */
  async update(userId, change = {}) {
    const current = await this.get(userId);
    const next = { categories: JSON.parse(JSON.stringify(current.categories)), mutedGroups: current.mutedGroups.slice() };
    const cats = change && typeof change.categories === 'object' ? change.categories : {};
    for (const [key, c] of Object.entries(cats)) {
      if (!CATEGORIES[key] || !c || typeof c !== 'object') continue;
      for (const ch of CHANNELS) if (typeof c[ch] === 'boolean') next.categories[key][ch] = c[ch];
    }
    if (Array.isArray(change.mutedGroups)) next.mutedGroups = change.mutedGroups;
    const prefs = normalise(next);
    await this.save(userId, prefs);
    return prefs;
  }

  async setGroupMuted(userId, groupId, muted) {
    const current = await this.get(userId);
    const set = new Set(current.mutedGroups);
    if (muted) set.add(String(groupId)); else set.delete(String(groupId));
    return this.update(userId, { mutedGroups: [...set] });
  }

  async save(userId, prefs) {
    const id = String(userId);
    if (db.isDbConnected) {
      await db.query(
        `INSERT INTO notification_prefs (user_id, prefs, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (user_id) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = NOW()`,
        [id, JSON.stringify(prefs)]
      );
    } else {
      this.store.set(id, prefs);
    }
    this.cache.set(id, { at: Date.now(), prefs });
  }

  /** Should this member get a notification of `type` on `channel` ('inApp' | 'push')? */
  async allows(userId, type, channel, data = {}) {
    const key = CATEGORY_OF[type];
    if (!key) return true;
    const prefs = await this.get(userId);
    if (key === 'groups' && data && data.groupId && prefs.mutedGroups.includes(String(data.groupId))) return false;
    return prefs.categories[key][channel] !== false;
  }

  /** Members who turned off `type` on `channel` (for notifications that go to everyone). */
  async optedOut(type, channel) {
    const key = CATEGORY_OF[type];
    if (!key || (channel === 'inApp' && CATEGORIES[key].inAppLocked)) return [];
    if (db.isDbConnected) {
      try {
        const res = await db.query(
          `SELECT user_id FROM notification_prefs WHERE prefs->'categories'->$1->>$2 = 'false'`,
          [key, channel]
        );
        return res.rows.map((r) => String(r.user_id));
      } catch (err) {
        return [];
      }
    }
    return [...this.store.entries()].filter(([, p]) => p.categories[key] && p.categories[key][channel] === false).map(([id]) => id);
  }

  async deleteForUser(userId) {
    const id = String(userId);
    this.cache.delete(id);
    this.store.delete(id);
    if (db.isDbConnected) await db.query('DELETE FROM notification_prefs WHERE user_id = $1', [id]).catch(() => null);
  }
}

module.exports = new NotificationPrefsModel();
module.exports.CATEGORIES = CATEGORIES;
module.exports.CATEGORY_OF = CATEGORY_OF;
module.exports.normalise = normalise;
