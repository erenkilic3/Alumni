/**
 * Groups: communities for a graduating class, a department, a city or an interest.
 * Members join freely; members post; the creator (owner) and admins manage the group.
 * PostgreSQL when connected, in-memory otherwise.
 */
const db = require('../db');

const KINDS = ['class', 'department', 'city', 'interest'];
const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);

function mapGroup(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: row.name,
    description: row.description || '',
    kind: row.kind || 'interest',
    classYear: (row.class_year ?? row.classYear) != null ? Number(row.class_year ?? row.classYear) : null,
    createdBy: row.created_by ?? row.createdBy ?? null,
    memberCount: Number(row.member_count ?? row.memberCount ?? 0),
    postCount: Number(row.post_count ?? row.postCount ?? 0),
    lastActivityAt: iso(row.last_activity_at ?? row.lastActivityAt),
    createdAt: iso(row.created_at ?? row.createdAt),
    updatedAt: iso(row.updated_at ?? row.updatedAt)
  };
}

function mapPost(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    groupId: String(row.group_id ?? row.groupId),
    userId: row.user_id ?? row.userId ?? null,
    authorName: row.author_name ?? row.authorName ?? 'Former member',
    authorRole: row.author_role ?? row.authorRole ?? null,
    authorAlumniId: row.author_alumni_id ?? row.authorAlumniId ?? null,
    body: row.body,
    createdAt: iso(row.created_at ?? row.createdAt)
  };
}

const GROUP_COLUMNS = `g.id, g.name, g.description, g.kind, g.class_year, g.created_by, g.created_at, g.updated_at,
  (SELECT COUNT(*)::int FROM group_members m WHERE m.group_id = g.id) AS member_count,
  (SELECT COUNT(*)::int FROM group_posts p WHERE p.group_id = g.id) AS post_count,
  GREATEST(g.created_at, (SELECT MAX(p.created_at) FROM group_posts p WHERE p.group_id = g.id)) AS last_activity_at`;

const POST_COLUMNS = `p.id, p.group_id, p.user_id, p.body, p.created_at, u.name AS author_name, u.role AS author_role,
  (SELECT a.id FROM alumni a WHERE a.user_id = p.user_id LIMIT 1) AS author_alumni_id`;

class GroupModel {
  constructor() {
    this.groups = [];
    this.members = []; // { groupId, userId, role, joinedAt }
    this.posts = [];
    this.seq = 0;
    this.postSeq = 0;
  }

  /* ---------------------------------------------------------------- memory helpers */
  memGroup(g) {
    const posts = this.posts.filter((p) => p.groupId === g.id);
    const last = posts.reduce((m, p) => (p.createdAt > m ? p.createdAt : m), g.createdAt);
    return mapGroup({ ...g, memberCount: this.members.filter((m) => m.groupId === g.id).length, postCount: posts.length, lastActivityAt: last });
  }

  async memPost(p) {
    const UserModel = require('./user.model');
    const AlumniModel = require('./alumni.model');
    const u = p.userId ? await UserModel.findById(p.userId).catch(() => null) : null;
    const a = p.userId ? await AlumniModel.findByUserId(p.userId).catch(() => null) : null;
    return mapPost({ ...p, authorName: u ? u.name : 'Former member', authorRole: u ? u.role : null, authorAlumniId: a ? a.id : null });
  }

  /* ---------------------------------------------------------------- groups */

  /** @param {{ q?: string, kind?: string, userId?: string, mineOnly?: boolean }} opts */
  async list({ q = '', kind = '', userId = null, mineOnly = false } = {}) {
    const query = String(q || '').trim().toLowerCase().slice(0, 100);
    const k = KINDS.includes(kind) ? kind : '';
    if (db.isDbConnected) {
      const params = [];
      const where = [];
      if (query) { params.push(`%${query}%`); where.push(`(LOWER(g.name) LIKE $${params.length} OR LOWER(COALESCE(g.description, '')) LIKE $${params.length})`); }
      if (k) { params.push(k); where.push(`g.kind = $${params.length}`); }
      if (mineOnly && userId) { params.push(String(userId)); where.push(`EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = g.id AND m.user_id = $${params.length})`); }
      const res = await db.query(`SELECT ${GROUP_COLUMNS} FROM member_groups g ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY member_count DESC, last_activity_at DESC NULLS LAST, g.id DESC LIMIT 200`, params);
      return res.rows.map(mapGroup);
    }
    let list = this.groups.map((g) => this.memGroup(g));
    if (query) list = list.filter((g) => g.name.toLowerCase().includes(query) || g.description.toLowerCase().includes(query));
    if (k) list = list.filter((g) => g.kind === k);
    if (mineOnly && userId) list = list.filter((g) => this.members.some((m) => m.groupId === g.id && m.userId === String(userId)));
    return list.sort((a, b) => b.memberCount - a.memberCount || String(b.lastActivityAt).localeCompare(String(a.lastActivityAt)) || Number(b.id) - Number(a.id));
  }

  async findById(id) {
    if (!/^\d+$/.test(String(id))) return null;
    if (db.isDbConnected) {
      const res = await db.query(`SELECT ${GROUP_COLUMNS} FROM member_groups g WHERE g.id = $1`, [String(id)]);
      return mapGroup(res.rows[0]);
    }
    const g = this.groups.find((x) => x.id === String(id));
    return g ? this.memGroup(g) : null;
  }

  /** The group of a graduating class: one linked to the year, else a class group with the year in its name. */
  async findForClass(year) {
    const y = Number(year);
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT ${GROUP_COLUMNS} FROM member_groups g
          WHERE g.class_year = $1 OR (g.class_year IS NULL AND g.kind = 'class' AND g.name ~ ('(^|[^0-9])' || $2 || '([^0-9]|$)'))
          ORDER BY (g.class_year IS NULL), g.id LIMIT 1`,
        [y, String(y)]
      );
      return mapGroup(res.rows[0]);
    }
    const re = new RegExp('(^|[^0-9])' + y + '([^0-9]|$)');
    const g = this.groups.find((x) => x.classYear === y) || this.groups.find((x) => x.classYear == null && x.kind === 'class' && re.test(x.name));
    return g ? this.memGroup(g) : null;
  }

  async nameTaken(name, exceptId = null) {
    const n = String(name).trim().toLowerCase();
    if (db.isDbConnected) {
      const res = await db.query('SELECT id FROM member_groups WHERE LOWER(name) = $1 AND ($2::bigint IS NULL OR id <> $2::bigint)', [n, exceptId ? String(exceptId) : null]);
      return res.rows.length > 0;
    }
    return this.groups.some((g) => g.name.toLowerCase() === n && g.id !== String(exceptId));
  }

  /** Create a group; the creator joins as its owner. */
  async create({ name, description, kind, createdBy, classYear = null }) {
    if (db.isDbConnected) {
      const res = await db.query(
        'INSERT INTO member_groups (name, description, kind, created_by, class_year) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [name, description || '', kind, createdBy ? String(createdBy) : null, classYear]
      );
      const id = res.rows[0].id;
      if (createdBy) await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING", [id, String(createdBy)]);
      return this.findById(id);
    }
    const now = new Date().toISOString();
    const g = { id: String(++this.seq), name, description: description || '', kind, classYear, createdBy: createdBy ? String(createdBy) : null, createdAt: now, updatedAt: now };
    this.groups.push(g);
    if (createdBy) this.members.push({ groupId: g.id, userId: String(createdBy), role: 'owner', joinedAt: now });
    return this.memGroup(g);
  }

  async update(id, { name, description, kind }) {
    const changes = {};
    if (name !== undefined) changes.name = name;
    if (description !== undefined) changes.description = description;
    if (kind !== undefined) changes.kind = kind;
    const keys = Object.keys(changes);
    if (!keys.length) return this.findById(id);
    if (db.isDbConnected) {
      const sets = keys.map((k, i) => `${k} = $${i + 2}`);
      await db.query(`UPDATE member_groups SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, [String(id), ...keys.map((k) => changes[k])]);
      return this.findById(id);
    }
    const g = this.groups.find((x) => x.id === String(id));
    if (!g) return null;
    Object.assign(g, changes, { updatedAt: new Date().toISOString() });
    return this.memGroup(g);
  }

  async delete(id) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM member_groups WHERE id = $1', [String(id)]);
      return res.rowCount > 0;
    }
    const before = this.groups.length;
    this.groups = this.groups.filter((g) => g.id !== String(id));
    this.members = this.members.filter((m) => m.groupId !== String(id));
    this.posts = this.posts.filter((p) => p.groupId !== String(id));
    return this.groups.length < before;
  }

  /* ---------------------------------------------------------------- membership */

  /** 'owner' | 'member' | null */
  async roleOf(groupId, userId) {
    if (!userId) return null;
    if (db.isDbConnected) {
      const res = await db.query('SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2', [String(groupId), String(userId)]);
      return res.rows[0] ? res.rows[0].role : null;
    }
    const m = this.members.find((x) => x.groupId === String(groupId) && x.userId === String(userId));
    return m ? m.role : null;
  }

  async myGroupIds(userId) {
    if (!userId) return new Set();
    if (db.isDbConnected) {
      const res = await db.query('SELECT group_id FROM group_members WHERE user_id = $1', [String(userId)]);
      return new Set(res.rows.map((r) => String(r.group_id)));
    }
    return new Set(this.members.filter((m) => m.userId === String(userId)).map((m) => m.groupId));
  }

  async join(groupId, userId) {
    if (db.isDbConnected) {
      const res = await db.query("INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING", [String(groupId), String(userId)]);
      return res.rowCount > 0;
    }
    if (this.members.some((m) => m.groupId === String(groupId) && m.userId === String(userId))) return false;
    this.members.push({ groupId: String(groupId), userId: String(userId), role: 'member', joinedAt: new Date().toISOString() });
    return true;
  }

  /** Leave; an owner who leaves hands the group to the longest-standing member. */
  async leave(groupId, userId) {
    const role = await this.roleOf(groupId, userId);
    if (!role) return false;
    if (db.isDbConnected) {
      await db.query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [String(groupId), String(userId)]);
    } else {
      this.members = this.members.filter((m) => !(m.groupId === String(groupId) && m.userId === String(userId)));
    }
    if (role === 'owner') await this.promoteOldest(groupId);
    return true;
  }

  async promoteOldest(groupId) {
    if (db.isDbConnected) {
      await db.query(`UPDATE group_members SET role = 'owner' WHERE group_id = $1 AND user_id =
        (SELECT user_id FROM group_members WHERE group_id = $1 ORDER BY joined_at ASC LIMIT 1)
        AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = $1 AND role = 'owner')`, [String(groupId)]);
      return;
    }
    if (this.members.some((m) => m.groupId === String(groupId) && m.role === 'owner')) return;
    const next = this.members.filter((m) => m.groupId === String(groupId)).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))[0];
    if (next) next.role = 'owner';
  }

  /** Members, owners first then by join date: [{ userId, name, role, memberRole, alumniId, joinedAt }]. */
  async members_(groupId, { limit = 500 } = {}) {
    const max = Math.min(Math.max(Number(limit) || 500, 1), 1000);
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT m.user_id, m.role AS member_role, m.joined_at, u.name, u.role, (u.verified_at IS NOT NULL) AS verified,
           (SELECT a.id FROM alumni a WHERE a.user_id = m.user_id LIMIT 1) AS alumni_id
         FROM group_members m JOIN users u ON u.id = m.user_id
         WHERE m.group_id = $1 ORDER BY (m.role = 'owner') DESC, m.joined_at ASC LIMIT ${max}`, [String(groupId)]);
      return res.rows.map((r) => ({ userId: String(r.user_id), name: r.name, role: r.role, memberRole: r.member_role, verified: Boolean(r.verified), alumniId: r.alumni_id ? String(r.alumni_id) : null, joinedAt: iso(r.joined_at) }));
    }
    const UserModel = require('./user.model');
    const AlumniModel = require('./alumni.model');
    const list = this.members.filter((m) => m.groupId === String(groupId))
      .sort((a, b) => (b.role === 'owner') - (a.role === 'owner') || a.joinedAt.localeCompare(b.joinedAt)).slice(0, max);
    const out = [];
    for (const m of list) {
      const u = await UserModel.findById(m.userId).catch(() => null);
      if (!u) continue;
      const a = await AlumniModel.findByUserId(m.userId).catch(() => null);
      out.push({ userId: m.userId, name: u.name, role: u.role, memberRole: m.role, verified: Boolean(u.verifiedAt), alumniId: a ? String(a.id) : null, joinedAt: m.joinedAt });
    }
    return out;
  }

  async memberIds(groupId) {
    if (db.isDbConnected) {
      const res = await db.query('SELECT user_id FROM group_members WHERE group_id = $1', [String(groupId)]);
      return res.rows.map((r) => String(r.user_id));
    }
    return this.members.filter((m) => m.groupId === String(groupId)).map((m) => m.userId);
  }

  /* ---------------------------------------------------------------- posts */

  /** Newest first; `before` is a post id for "show older". */
  async posts_(groupId, { before = null, limit = 20 } = {}) {
    const max = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const b = before && /^\d+$/.test(String(before)) ? String(before) : null;
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT ${POST_COLUMNS} FROM group_posts p LEFT JOIN users u ON u.id = p.user_id
         WHERE p.group_id = $1 AND ($2::bigint IS NULL OR p.id < $2::bigint) ORDER BY p.id DESC LIMIT ${max + 1}`, [String(groupId), b]);
      const rows = res.rows.map(mapPost);
      return { posts: rows.slice(0, max), more: rows.length > max };
    }
    const list = this.posts.filter((p) => p.groupId === String(groupId) && (!b || Number(p.id) < Number(b)))
      .sort((x, y) => Number(y.id) - Number(x.id));
    const page = await Promise.all(list.slice(0, max).map((p) => this.memPost(p)));
    return { posts: page, more: list.length > max };
  }

  async findPost(postId) {
    if (!/^\d+$/.test(String(postId))) return null;
    if (db.isDbConnected) {
      const res = await db.query(`SELECT ${POST_COLUMNS} FROM group_posts p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [String(postId)]);
      return mapPost(res.rows[0]);
    }
    const p = this.posts.find((x) => x.id === String(postId));
    return p ? this.memPost(p) : null;
  }

  async addPost(groupId, userId, body) {
    if (db.isDbConnected) {
      const res = await db.query('INSERT INTO group_posts (group_id, user_id, body) VALUES ($1, $2, $3) RETURNING id', [String(groupId), String(userId), body]);
      return this.findPost(res.rows[0].id);
    }
    const p = { id: String(++this.postSeq), groupId: String(groupId), userId: String(userId), body, createdAt: new Date().toISOString() };
    this.posts.push(p);
    return this.memPost(p);
  }

  async deletePost(postId) {
    if (db.isDbConnected) {
      const res = await db.query('DELETE FROM group_posts WHERE id = $1', [String(postId)]);
      return res.rowCount > 0;
    }
    const before = this.posts.length;
    this.posts = this.posts.filter((p) => p.id !== String(postId));
    return this.posts.length < before;
  }

  /** A member's posts in a time window (rate limiting). */
  async recentPostCount(userId, minutes = 60) {
    const since = new Date(Date.now() - minutes * 60000);
    if (db.isDbConnected) {
      const res = await db.query('SELECT COUNT(*)::int AS n FROM group_posts WHERE user_id = $1 AND created_at > $2', [String(userId), since]);
      return res.rows[0].n;
    }
    return this.posts.filter((p) => p.userId === String(userId) && new Date(p.createdAt) > since).length;
  }

  /** New posts by others in a member's groups since a date: [{ groupId, name, count }], busiest first. */
  async newPostsFor(userId, since) {
    const uid = String(userId);
    if (db.isDbConnected) {
      const res = await db.query(
        `SELECT g.id, g.name, COUNT(p.id)::int AS n
           FROM group_members m JOIN member_groups g ON g.id = m.group_id
           JOIN group_posts p ON p.group_id = g.id AND p.created_at > $2 AND p.user_id <> $1
          WHERE m.user_id = $1 GROUP BY g.id, g.name ORDER BY n DESC, g.name LIMIT 10`,
        [uid, since]
      );
      return res.rows.map((r) => ({ groupId: String(r.id), name: r.name, count: r.n }));
    }
    const out = [];
    for (const gid of await this.myGroupIds(uid)) {
      const count = this.posts.filter((p) => p.groupId === String(gid) && p.userId !== uid && new Date(p.createdAt) > new Date(since)).length;
      if (!count) continue;
      const g = await this.findById(gid);
      if (g) out.push({ groupId: String(gid), name: g.name, count });
    }
    return out.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 10);
  }

  /* ---------------------------------------------------------------- account data */

  async exportFor(userId) {
    const uid = String(userId);
    const ids = await this.myGroupIds(uid);
    const groups = [];
    for (const id of ids) {
      const g = await this.findById(id);
      if (g) groups.push({ id: g.id, name: g.name, role: await this.roleOf(id, uid) });
    }
    let posts;
    if (db.isDbConnected) {
      const res = await db.query('SELECT p.body, p.created_at, g.name FROM group_posts p JOIN member_groups g ON g.id = p.group_id WHERE p.user_id = $1 ORDER BY p.id', [uid]);
      posts = res.rows.map((r) => ({ group: r.name, body: r.body, at: iso(r.created_at) }));
    } else {
      posts = this.posts.filter((p) => p.userId === uid).map((p) => ({ group: (this.groups.find((g) => g.id === p.groupId) || {}).name, body: p.body, at: p.createdAt }));
    }
    return { groups, posts };
  }

  /** Account deletion: their posts and memberships go; groups they own pass to another member. */
  async deleteForUser(userId) {
    const uid = String(userId);
    const owned = [];
    if (db.isDbConnected) {
      const res = await db.query("SELECT group_id FROM group_members WHERE user_id = $1 AND role = 'owner'", [uid]);
      owned.push(...res.rows.map((r) => String(r.group_id)));
      await db.query('DELETE FROM group_posts WHERE user_id = $1', [uid]);
      await db.query('DELETE FROM group_members WHERE user_id = $1', [uid]);
      await db.query('UPDATE member_groups SET created_by = NULL WHERE created_by = $1', [uid]);
    } else {
      owned.push(...this.members.filter((m) => m.userId === uid && m.role === 'owner').map((m) => m.groupId));
      this.posts = this.posts.filter((p) => p.userId !== uid);
      this.members = this.members.filter((m) => m.userId !== uid);
      this.groups.forEach((g) => { if (g.createdBy === uid) g.createdBy = null; });
    }
    for (const id of owned) await this.promoteOldest(id);
  }
}

module.exports = new GroupModel();
module.exports.KINDS = KINDS;
