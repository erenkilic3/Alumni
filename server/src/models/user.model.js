/**
 * User Model
 *
 * Implements persistent data management with PostgreSQL when connected,
 * with seamless in-memory fallback if the database is offline.
 * Supports full CRUD operations, filtering, and seeding.
 */

const db = require('../db');

function mapUserRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    role: row.role,
    department: row.department,
    emailVerified: row.emailVerified === true || row.email_verified === true,
    verified: Boolean(row.verifiedAt || row.verified_at),
    verifiedAt: (() => { const v = row.verifiedAt || row.verified_at || null; return v instanceof Date ? v.toISOString() : v; })(),
    verifiedMethod: row.verifiedMethod || row.verified_method || null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : (row.createdAt || row.created_at),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : (row.updatedAt || row.updated_at)
  };
}

class UserModel {
  constructor(initialUsers = null) {
    this.users = initialUsers ? [...initialUsers] : this.getSeedUsers();
  }

  /**
   * Default seed users for immediate out-of-the-box availability
   * @returns {Array<Object>}
   */
  getSeedUsers() {
    return [
      {
        id: "1",
        name: "Eren Kılıç",
        email: "eren@alumni.edu",
        role: "ADMIN",
        department: "Software Engineering",
        createdAt: new Date(Date.now() - 3600000 * 24).toISOString(),
        updatedAt: new Date(Date.now() - 3600000 * 24).toISOString()
      },
      {
        id: "2",
        name: "Ayşe Yılmaz",
        email: "ayse.yilmaz@google.com",
        role: "ALUMNI",
        department: "Computer Engineering",
        createdAt: new Date(Date.now() - 3600000 * 12).toISOString(),
        updatedAt: new Date(Date.now() - 3600000 * 12).toISOString()
      },
      {
        id: "3",
        name: "Burak Demir",
        email: "burak.demir@peak.com",
        role: "STUDENT",
        department: "Industrial Engineering",
        createdAt: new Date(Date.now() - 3600000 * 2).toISOString(),
        updatedAt: new Date(Date.now() - 3600000 * 2).toISOString()
      },
      {
        id: "4",
        name: "Mehmet Öz",
        email: "mehmet@tesla.com",
        role: "ALUMNI",
        department: "Electrical Engineering",
        createdAt: "2026-09-30T06:46:36.548Z",
        updatedAt: "2026-09-30T06:46:36.548Z"
      },
      {
        id: "5",
        name: "Fatma Kaya",
        email: "fatma@alumni.edu",
        role: "STUDENT",
        department: "Architecture",
        createdAt: "2026-09-30T06:47:18.171Z",
        updatedAt: "2026-09-30T06:47:18.171Z"
      },
      {
        id: "6",
        name: "hakan tosun",
        email: "hakatosun@student.com",
        role: "STUDENT",
        department: "doctor",
        createdAt: "2026-09-30T07:11:12.528Z",
        updatedAt: "2026-09-30T07:11:12.528Z"
      },
      {
        id: "7",
        name: "memet raşit famoushand",
        email: "memetk3@student.com",
        role: "STUDENT",
        department: "barber",
        createdAt: "2026-09-30T07:12:05.575Z",
        updatedAt: "2026-09-30T07:12:05.575Z"
      }
    ];
  }

  /**
   * CREATE: Create and insert a new user (Persistent in PostgreSQL or in-memory)
   * @param {Object} userData - User attributes { name, email, role, department }
   * @returns {Promise<Object>|Object} Created user object
   */
  async create(userData) {
    if (!userData || typeof userData !== 'object') {
      throw new Error('User data is required.');
    }

    const { name, email, role, department } = userData;

    if (!name || !name.trim()) {
      throw new Error('Name (name) is required.');
    }
    if (!email || !email.trim()) {
      throw new Error('Email (email) is required.');
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      throw new Error('Invalid email address format.');
    }

    const allowedRoles = ['ADMIN', 'ALUMNI', 'STUDENT'];
    if (role !== undefined && role !== null && String(role).trim() !== '') {
      if (!allowedRoles.includes(role.toString().toUpperCase())) {
        throw new Error(`Invalid role "${role}". Allowed roles: ${allowedRoles.join(', ')}.`);
      }
    }
    const normalizedRole = role && allowedRoles.includes(role.toString().toUpperCase())
      ? role.toString().toUpperCase()
      : 'STUDENT';
    const dept = department && department.trim() ? department.trim() : 'Belirtilmedi';

    const existingByEmail = await this.findByEmail(email.trim());
    if (existingByEmail) {
      throw new Error(`Email "${email.trim()}" is already registered.`);
    }

    if (db.isDbConnected) {
      try {
        const idRes = await db.query(
          "SELECT COALESCE(MAX(CAST(id AS INTEGER)), 0) + 1 AS next_id FROM users WHERE id ~ '^[0-9]+$'"
        );
        const newId = (idRes.rows[0].next_id || 1).toString();

        const insertRes = await db.query(
          `INSERT INTO users (id, name, email, role, department, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
           RETURNING id, name, email, role, department, email_verified AS "emailVerified", verified_at AS "verifiedAt", verified_method AS "verifiedMethod", created_at AS "createdAt", updated_at AS "updatedAt"`,
          [newId, name.trim(), email.trim().toLowerCase(), normalizedRole, dept]
        );

        const newUser = mapUserRow(insertRes.rows[0]);
        this.users.unshift(newUser);
        return newUser;
      } catch (err) {
        if (err.code === '23505') { // PostgreSQL unique violation
          throw new Error(`Email "${email}" is already registered.`);
        }
        throw err;
      }
    }

    // In-memory fallback
    const maxId = this.users.reduce((max, u) => {
      const num = parseInt(u.id, 10);
      return !isNaN(num) && num > max ? num : max;
    }, 0);
    const newId = (maxId + 1).toString();

    const newUser = {
      id: newId,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      role: normalizedRole,
      department: dept,
      emailVerified: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    this.users.unshift(newUser);
    return newUser;
  }

  /**
   * READ: Retrieve all users, optionally filtered
   * @param {Object} [filter={}] - Filter options { role, department, search }
   * @returns {Promise<Array<Object>>|Array<Object>} List of matching users
   */
  async findAll(filter = {}) {
    if (db.isDbConnected) {
      try {
        let sql = `SELECT id, name, email, role, department, email_verified AS "emailVerified", verified_at AS "verifiedAt", verified_method AS "verifiedMethod", created_at AS "createdAt", updated_at AS "updatedAt" FROM users WHERE 1=1`;
        const params = [];

        if (filter.role) {
          params.push(filter.role.toString().toUpperCase());
          sql += ` AND UPPER(role) = $${params.length}`;
        }

        if (filter.department) {
          params.push(`%${filter.department.toString().toLowerCase()}%`);
          sql += ` AND LOWER(department) LIKE $${params.length}`;
        }

        if (filter.search) {
          params.push(`%${filter.search.toString().toLowerCase()}%`);
          sql += ` AND (LOWER(name) LIKE $${params.length} OR LOWER(email) LIKE $${params.length} OR LOWER(department) LIKE $${params.length})`;
        }

        sql += ` ORDER BY CASE WHEN id ~ '^[0-9]+$' THEN CAST(id AS BIGINT) ELSE 0 END DESC, created_at DESC`;
        const res = await db.query(sql, params);
        return res.rows.map(mapUserRow);
      } catch (err) {
        console.error('Error fetching users from DB:', err.message);
      }
    }

    // In-memory fallback
    let result = [...this.users];
    if (filter.role) {
      const roleFilter = filter.role.toString().toUpperCase();
      result = result.filter(u => u.role === roleFilter);
    }
    if (filter.department) {
      const deptFilter = filter.department.toString().toLowerCase();
      result = result.filter(u =>
        u.department && u.department.toLowerCase().includes(deptFilter)
      );
    }
    if (filter.search) {
      const q = filter.search.toString().toLowerCase();
      result = result.filter(u =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.department && u.department.toLowerCase().includes(q))
      );
    }
    return result;
  }

  /**
   * READ: Find a single user by ID
   * @param {string|number} id - User ID
   * @returns {Promise<Object|null>|Object|null} User object or null if not found
   */
  async findById(id) {
    if (id === undefined || id === null) return null;
    const strId = id.toString();

    if (db.isDbConnected) {
      try {
        const res = await db.query(
          `SELECT id, name, email, role, department, email_verified AS "emailVerified", verified_at AS "verifiedAt", verified_method AS "verifiedMethod", created_at AS "createdAt", updated_at AS "updatedAt"
           FROM users WHERE id = $1`,
          [strId]
        );
        return mapUserRow(res.rows[0]);
      } catch (err) {
        console.error('Error finding user by ID:', err.message);
      }
    }

    return this.users.find(u => u.id === strId) || null;
  }

  /**
   * Read the stored password hash for a user (never exposed through the API)
   * @param {string} id
   * @returns {Promise<string|null>}
   */
  async getPasswordHash(id) {
    if (!id) return null;
    if (db.isDbConnected) {
      try {
        const res = await db.query('SELECT password_hash FROM users WHERE id = $1', [String(id)]);
        return res.rows[0] ? res.rows[0].password_hash || null : null;
      } catch (err) {
        console.error('Error reading password hash:', err.message);
        return null;
      }
    }
    return (this.passwordHashes && this.passwordHashes.get(String(id))) || null;
  }

  /**
   * Store a password hash for a user
   * @param {string} id
   * @param {string} hash
   * @returns {Promise<boolean>}
   */
  async setPasswordHash(id, hash) {
    if (!id) return false;
    if (db.isDbConnected) {
      const res = await db.query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [String(id), hash]);
      return res.rowCount > 0;
    }
    if (!this.passwordHashes) this.passwordHashes = new Map();
    this.passwordHashes.set(String(id), hash);
    return true;
  }

  /**
   * Mark a user's email address as confirmed
   * @param {string} id
   * @returns {Promise<Object|null>} the updated user
   */
  async setEmailVerified(id, verified = true) {
    if (!id) return null;
    const strId = String(id);
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE users SET email_verified = $2, updated_at = NOW() WHERE id = $1
         RETURNING id, name, email, role, department, email_verified AS "emailVerified", verified_at AS "verifiedAt", verified_method AS "verifiedMethod", created_at AS "createdAt", updated_at AS "updatedAt"`,
        [strId, Boolean(verified)]
      );
      const updated = mapUserRow(res.rows[0]);
      const idx = this.users.findIndex(u => u.id === strId);
      if (idx !== -1 && updated) this.users[idx] = updated;
      return updated;
    }
    const user = this.users.find(u => u.id === strId);
    if (!user) return null;
    user.emailVerified = Boolean(verified);
    user.updatedAt = new Date().toISOString();
    return user;
  }

  /**
   * Mark a member as a verified graduate/student, or take the mark away (method null).
   * @param {string} id
   * @param {{ method: 'admin'|'email'|null, by?: string }} opts
   */
  async setVerified(id, { method, by = null } = {}) {
    if (!id) return null;
    const strId = String(id);
    const on = Boolean(method);
    if (db.isDbConnected) {
      const res = await db.query(
        `UPDATE users SET verified_at = CASE WHEN $2 THEN COALESCE(verified_at, NOW()) ELSE NULL END,
                verified_method = $3, verified_by = $4, updated_at = NOW()
         WHERE id = $1
         RETURNING id, name, email, role, department, email_verified AS "emailVerified", verified_at AS "verifiedAt", verified_method AS "verifiedMethod", created_at AS "createdAt", updated_at AS "updatedAt"`,
        [strId, on, on ? method : null, on && by ? String(by) : null]
      );
      const updated = mapUserRow(res.rows[0]);
      const idx = this.users.findIndex(u => u.id === strId);
      if (idx !== -1 && updated) this.users[idx] = updated;
      return updated;
    }
    const user = this.users.find(u => u.id === strId);
    if (!user) return null;
    Object.assign(user, on
      ? { verified: true, verifiedAt: user.verifiedAt || new Date().toISOString(), verifiedMethod: method, verifiedBy: by ? String(by) : null }
      : { verified: false, verifiedAt: null, verifiedMethod: null, verifiedBy: null });
    user.updatedAt = new Date().toISOString();
    return user;
  }

  /**
   * Remember that a member used the site. Written at most every 10 minutes per member,
   * never awaited, never fails the request.
   */
  touchLastSeen(id) {
    if (!id) return;
    const key = String(id);
    if (!this.lastSeenWritten) this.lastSeenWritten = new Map();
    const now = Date.now();
    if (now - (this.lastSeenWritten.get(key) || 0) < 10 * 60 * 1000) return;
    this.lastSeenWritten.set(key, now);
    if (this.lastSeenWritten.size > 20000) this.lastSeenWritten.clear();
    if (db.isDbConnected) {
      db.query('UPDATE users SET last_seen_at = NOW() WHERE id = $1', [key]).catch(() => null);
      return;
    }
    const user = this.users.find((u) => u.id === key);
    if (user) user.lastSeenAt = new Date(now).toISOString();
  }

  /** id → last seen (ISO) for every member who has been seen. */
  async lastSeenMap() {
    if (db.isDbConnected) {
      const res = await db.query('SELECT id, last_seen_at FROM users WHERE last_seen_at IS NOT NULL');
      return new Map(res.rows.map((r) => [String(r.id), r.last_seen_at instanceof Date ? r.last_seen_at.toISOString() : r.last_seen_at]));
    }
    return new Map(this.users.filter((u) => u.lastSeenAt).map((u) => [String(u.id), u.lastSeenAt]));
  }

  /** Ids of verified members (for badges on lists). @returns {Promise<Set<string>>} */
  async verifiedIds() {
    if (db.isDbConnected) {
      const res = await db.query('SELECT id FROM users WHERE verified_at IS NOT NULL');
      return new Set(res.rows.map((r) => String(r.id)));
    }
    return new Set(this.users.filter((u) => u.verifiedAt).map((u) => String(u.id)));
  }

  /**
   * READ: Find a single user by email
   * @param {string} email - Email address
   * @returns {Promise<Object|null>|Object|null} User object or null if not found
   */
  async findByEmail(email) {
    if (!email) return null;
    const normalizedEmail = email.trim().toLowerCase();

    if (db.isDbConnected) {
      try {
        const res = await db.query(
          `SELECT id, name, email, role, department, email_verified AS "emailVerified", verified_at AS "verifiedAt", verified_method AS "verifiedMethod", created_at AS "createdAt", updated_at AS "updatedAt"
           FROM users WHERE LOWER(email) = LOWER($1)`,
          [normalizedEmail]
        );
        return mapUserRow(res.rows[0]);
      } catch (err) {
        console.error('Error finding user by email:', err.message);
      }
    }

    return this.users.find(u => u.email.toLowerCase() === normalizedEmail) || null;
  }

  /**
   * UPDATE: Update an existing user (Supports full PUT or partial PATCH)
   * @param {string|number} id - User ID
   * @param {Object} updateData - Updated attributes
   * @param {boolean} [isPartial=false] - True for PATCH (partial), false for PUT (full)
   * @returns {Promise<Object|null>|Object|null} Updated user or null if user not found
   */
  async update(id, updateData = {}, isPartial = false) {
    if (id === undefined || id === null) return null;
    const strId = id.toString();

    const existing = await this.findById(strId);
    if (!existing) {
      return null;
    }

    const { name, email, role, department } = updateData;

    if (!isPartial && (!name || !String(name).trim() || !email || !String(email).trim())) {
      throw new Error('PUT update requires both "name" and "email".');
    }

    if (isPartial) {
      if (name !== undefined && !String(name).trim()) {
        throw new Error('Name cannot be empty.');
      }
      if (email !== undefined && !String(email).trim()) {
        throw new Error('Email cannot be empty.');
      }
    }

    if (email !== undefined) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(String(email).trim())) {
        throw new Error('Invalid email address format.');
      }
      const existingByEmail = await this.findByEmail(String(email).trim());
      if (existingByEmail && String(existingByEmail.id) !== strId) {
        throw new Error(`Email "${String(email).trim()}" is already registered to another user.`);
      }
    }

    const allowedRoles = ['ADMIN', 'ALUMNI', 'STUDENT'];
    let updatedRole = existing.role;
    if (role !== undefined && role !== null && String(role).trim() !== '') {
      if (!allowedRoles.includes(role.toString().toUpperCase())) {
        throw new Error(`Invalid role "${role}". Allowed roles: ${allowedRoles.join(', ')}.`);
      }
      updatedRole = role.toString().toUpperCase();
    }

    const newName = name !== undefined ? name.trim() : existing.name;
    const newEmail = email !== undefined ? email.trim().toLowerCase() : existing.email;
    const newDept = department !== undefined ? department.trim() : existing.department;

    if (db.isDbConnected) {
      try {
        const res = await db.query(
          `UPDATE users
           SET name = $1, email = $2::text, role = $3, department = $4, updated_at = NOW(),
               email_verified = CASE WHEN LOWER(email) = LOWER($2::text) THEN email_verified ELSE FALSE END,
               verified_at = CASE WHEN LOWER(email) <> LOWER($2::text) AND verified_method = 'email' THEN NULL ELSE verified_at END,
               verified_method = CASE WHEN LOWER(email) <> LOWER($2::text) AND verified_method = 'email' THEN NULL ELSE verified_method END
           WHERE id = $5
           RETURNING id, name, email, role, department, email_verified AS "emailVerified", verified_at AS "verifiedAt", verified_method AS "verifiedMethod", created_at AS "createdAt", updated_at AS "updatedAt"`,
          [newName, newEmail, updatedRole, newDept, strId]
        );
        const updated = mapUserRow(res.rows[0]);

        const idx = this.users.findIndex(u => u.id === strId);
        if (idx !== -1) this.users[idx] = updated;

        return updated;
      } catch (err) {
        if (err.code === '23505') {
          throw new Error(`Email "${newEmail}" is already registered to another user.`);
        }
        throw err;
      }
    }

    // In-memory fallback
    const userIndex = this.users.findIndex(u => u.id === strId);
    if (userIndex === -1) return null;

    const updatedUser = {
      ...existing,
      name: newName,
      email: newEmail,
      role: updatedRole,
      department: newDept,
      emailVerified: newEmail === String(existing.email || '').toLowerCase() ? existing.emailVerified === true : false,
      updatedAt: new Date().toISOString()
    };
    if (newEmail !== String(existing.email || '').toLowerCase() && existing.verifiedMethod === 'email') {
      Object.assign(updatedUser, { verified: false, verifiedAt: null, verifiedMethod: null });
    }

    this.users[userIndex] = updatedUser;
    return updatedUser;
  }

  /**
   * UPDATE: Convenience helper for partial update (PATCH)
   * @param {string|number} id - User ID
   * @param {Object} patchData - Attributes to update
   * @returns {Promise<Object|null>|Object|null} Updated user or null
   */
  async patch(id, patchData) {
    return this.update(id, patchData, true);
  }

  /**
   * DELETE: Remove user from store by ID
   * @param {string|number} id - User ID to delete
   * @returns {Promise<Object|null>|Object|null} Deleted user object or null if not found
   */
  async delete(id) {
    if (id === undefined || id === null) return null;
    const strId = id.toString();

    if (db.isDbConnected) {
      try {
        const res = await db.query(
          `DELETE FROM users
           WHERE id = $1
           RETURNING id, name, email, role, department, email_verified AS "emailVerified", verified_at AS "verifiedAt", verified_method AS "verifiedMethod", created_at AS "createdAt", updated_at AS "updatedAt"`,
          [strId]
        );
        const deleted = mapUserRow(res.rows[0]);

        const idx = this.users.findIndex(u => u.id === strId);
        if (idx !== -1) this.users.splice(idx, 1);

        return deleted;
      } catch (err) {
        console.error('Error deleting user from DB:', err.message);
      }
    }

    // In-memory fallback
    const userIndex = this.users.findIndex(u => u.id === strId);
    if (userIndex === -1) return null;

    const [deletedUser] = this.users.splice(userIndex, 1);
    return deletedUser;
  }

  /**
   * COUNT: Get total user count
   * @returns {Promise<number>|number} Total number of users
   */
  async count() {
    if (db.isDbConnected) {
      try {
        const res = await db.query('SELECT COUNT(*) AS count FROM users');
        return parseInt(res.rows[0].count, 10);
      } catch (err) {
        console.error('Error counting users in DB:', err.message);
      }
    }
    return this.users.length;
  }

  /**
   * Check if user exists by ID
   * @param {string|number} id - User ID
   * @returns {Promise<boolean>|boolean} True if exists
   */
  async exists(id) {
    return (await this.findById(id)) !== null;
  }

  /**
   * RESET: Reset memory store and database back to default seed users
   * @returns {Promise<Array<Object>>|Array<Object>}
   */
  async reset() {
    if (db.isDbConnected) {
      try {
        await db.query('TRUNCATE TABLE users');
        const seedUsers = this.getSeedUsers();
        for (const u of seedUsers) {
          await db.query(
            `INSERT INTO users (id, name, email, role, department, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
             ON CONFLICT (id) DO NOTHING`,
            [u.id, u.name, u.email, u.role, u.department]
          );
        }
      } catch (err) {
        console.error('Error resetting users in DB:', err.message);
      }
    }
    this.users = this.getSeedUsers();
    return this.users;
  }

  /**
   * CLEAR: Remove all users
   * @returns {Promise<Array<Object>>|Array<Object>}
   */
  async clear() {
    if (db.isDbConnected) {
      try {
        await db.query('TRUNCATE TABLE users');
      } catch (err) {
        console.error('Error clearing users in DB:', err.message);
      }
    }
    this.users = [];
    return this.users;
  }
}

// Export singleton instance as default, along with the Class definition
const userModel = new UserModel();

module.exports = userModel;
module.exports.UserModel = UserModel;
