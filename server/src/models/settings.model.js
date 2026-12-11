/**
 * Small server settings that admins change from the site (kept in app_settings;
 * in memory without a database). Values are JSON.
 */
const db = require('../db');

const memory = new Map();

async function get(key, fallback = null) {
  if (db.isDbConnected) {
    const res = await db.query('SELECT value FROM app_settings WHERE key = $1', [key]);
    if (!res.rows[0]) return fallback;
    try { return JSON.parse(res.rows[0].value); } catch (e) { return fallback; }
  }
  return memory.has(key) ? memory.get(key) : fallback;
}

async function set(key, value) {
  if (db.isDbConnected) {
    await db.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, JSON.stringify(value)]
    );
    return value;
  }
  memory.set(key, value);
  return value;
}

module.exports = { get, set };
