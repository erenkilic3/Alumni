#!/usr/bin/env node
/**
 * Lists, and on request removes, the demo rows that the seeders and factories
 * put into the database (sample users, alumni, jobs, applications, announcements).
 * Real accounts are never matched: seed rows are recognised by their fixed ids
 * and emails, factory rows by their id format (prefix_timestamp_sequence_random).
 *
 * Usage:
 *   node src/db/cleanup-demo.js            # dry run: print what would be removed
 *   node src/db/cleanup-demo.js --apply    # remove it, in one transaction
 *
 * The admin account eren@alumni.edu (id 1) is always kept.
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../../../.env'), quiet: true });
require('dotenv').config({ quiet: true });
const { Pool } = require('pg');

const APPLY = process.argv.includes('--apply');

const FACTORY_ID = (prefix) => `^${prefix}_[0-9]+_[0-9]+_[a-z0-9]+$`;
const SEED_USER_IDS = ['2', '3', '4', '5', '6', '7'];
const SEED_USER_EMAILS = [
  'ayse.yilmaz@google.com', 'burak.demir@peak.com', 'mehmet@tesla.com', 'fatma@alumni.edu',
  'hakatosun@student.com', 'hakan.tosun@google.com', 'memetk3@student.com'
];
const SEED_ANNOUNCEMENT_TITLES = [
  'Annual Alumni Homecoming Weekend 2026',
  'Global Tech Mentorship Program Applications Open',
  '2026 Research Fellowship & Grant Opportunities',
  'New Digital Alumni Card & Campus Library Access'
];

function poolConfig() {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL };
  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  };
}

// Each entry selects the demo rows of one table; order matters for deletes (children first).
const TARGETS = [
  {
    table: 'applications',
    label: (r) => `${r.applicant_name} → job ${r.job_id}`,
    where: `id IN ('app-1','app-2') OR id ~ '${FACTORY_ID('app')}'
            OR user_id = ANY($1) OR job_id IN (SELECT id FROM job_postings WHERE id IN ('job-1','job-2') OR id ~ '${FACTORY_ID('job')}' OR user_id = ANY($1))`
  },
  {
    table: 'job_postings',
    label: (r) => `${r.title} (${r.company})`,
    where: `id IN ('job-1','job-2') OR id ~ '${FACTORY_ID('job')}' OR user_id = ANY($1)`
  },
  {
    table: 'alumni',
    label: (r) => `${r.name} — ${r.company || 'no company'}`,
    where: `(id IN ('1','2','3','4','5') AND avatar LIKE 'https://images.unsplash.com/%')
            OR id ~ '${FACTORY_ID('alm')}' OR user_id = ANY($1)`
  },
  {
    table: 'announcements',
    label: (r) => r.title,
    where: `title = ANY($1) OR id ~ '${FACTORY_ID('ann')}'`,
    params: (p) => [p.titles]
  },
  {
    table: 'users',
    label: (r) => `${r.name} <${r.email}> ${r.role}`,
    where: `(id = ANY($1) OR lower(email) = ANY($2) OR id ~ '${FACTORY_ID('usr')}') AND id <> '1'`,
    params: (p) => [p.userIds, p.emails]
  }
];

async function main() {
  const pool = new Pool(poolConfig());
  const client = await pool.connect();
  const params = { userIds: SEED_USER_IDS, titles: SEED_ANNOUNCEMENT_TITLES, emails: SEED_USER_EMAILS };

  try {
    // Resolve seed users by email too, so the id list catches their rows everywhere.
    const seedUsers = await client.query(
      `SELECT id FROM users WHERE (id = ANY($1) OR lower(email) = ANY($2) OR id ~ '${FACTORY_ID('usr')}') AND id <> '1'`,
      [SEED_USER_IDS, SEED_USER_EMAILS]
    );
    params.userIds = [...new Set([...SEED_USER_IDS, ...seedUsers.rows.map((r) => r.id)])];

    let total = 0;
    const found = [];
    for (const t of TARGETS) {
      const args = t.params ? t.params(params) : [params.userIds];
      const res = await client.query(`SELECT * FROM ${t.table} WHERE ${t.where}`, args);
      found.push({ ...t, rows: res.rows });
      total += res.rows.length;
      console.log(`\n${t.table}: ${res.rows.length}`);
      res.rows.forEach((r) => console.log(`  - [${r.id}] ${t.label(r)}`));
    }

    if (!total) {
      console.log('\nNo demo data found. Nothing to do.');
      return;
    }
    if (!APPLY) {
      console.log(`\nDry run: ${total} demo rows found. Re-run with --apply to remove them.`);
      return;
    }

    await client.query('BEGIN');
    for (const t of found) {
      if (!t.rows.length) continue;
      const res = await client.query(`DELETE FROM ${t.table} WHERE id = ANY($1)`, [t.rows.map((r) => r.id)]);
      console.log(`Removed ${res.rowCount} from ${t.table}`);
    }
    await client.query('COMMIT');
    console.log(`\nDone: ${total} demo rows removed.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Cleanup failed, nothing was changed:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
