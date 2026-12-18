#!/usr/bin/env node
/**
 * Fill an EMPTY scratch database with a realistic amount of data for the load test
 * (scripts/load-test.mjs): 3,000 members with directory profiles, 800 jobs, 150 events,
 * 100 announcements, 40 groups with posts. Run it after the server has created the tables.
 *
 *   LOAD_DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/alumni node scripts/load-seed.cjs
 *
 * Refuses to touch a database that already has more than a handful of users, so it can
 * never be pointed at real data by mistake.
 */
const path = require('path');
const { Client } = require(path.join(__dirname, '..', 'server', 'node_modules', 'pg'));

const url = process.env.LOAD_DATABASE_URL;
if (!url) { console.error('Set LOAD_DATABASE_URL to a scratch database.'); process.exit(2); }

(async () => {
  const db = new Client({ connectionString: url });
  await db.connect();
  const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM users');
  if (rows[0].n > 10) { console.error(`Refusing: the database already has ${rows[0].n} users.`); process.exit(2); }

  const t0 = Date.now();
  await db.query(`
    INSERT INTO users (id, name, email, role, department, email_verified, created_at)
    SELECT 'load-' || g, 'Member ' || g, 'member' || g || '@load.test',
           CASE WHEN g % 5 = 0 THEN 'STUDENT' ELSE 'ALUMNI' END,
           (ARRAY['Computer Engineering','Industrial Engineering','Architecture','Economics','Law','Medicine'])[1 + g % 6],
           TRUE, NOW() - (g || ' hours')::interval
    FROM generate_series(1, 3000) g`);
  await db.query(`
    INSERT INTO alumni (id, name, graduation_year, department, company, role, location, industry, skills, is_mentor, bio, user_id, created_at)
    SELECT 'alm-load-' || g, 'Member ' || g, 1990 + g % 35,
           (ARRAY['Computer Engineering','Industrial Engineering','Architecture','Economics','Law','Medicine'])[1 + g % 6],
           (ARRAY['Acme','Kuzey Gemi','Peak','Tesla','Google','Freelance / Independent','Turkcell','Arçelik'])[1 + g % 8],
           (ARRAY['Engineer','Manager','Analyst','Designer','Lawyer','Doctor'])[1 + g % 6],
           (ARRAY['İstanbul','Ankara','İzmir','Berlin','London','Remote'])[1 + g % 6],
           (ARRAY['Technology','Finance','Health','Manufacturing','Education'])[1 + g % 5],
           ARRAY['SQL','Python','Leadership','Design','Excel'],
           g % 7 = 0, 'Graduate number ' || g || '. Happy to help students with their first steps.',
           'load-' || g, NOW() - (g || ' hours')::interval
    FROM generate_series(1, 3000) g WHERE g % 5 <> 0`);
  await db.query(`
    INSERT INTO job_postings (id, title, company, location, type, description, requirements, posted_by, user_id, status, created_at)
    SELECT 'job-load-' || g, (ARRAY['Backend Developer','Data Analyst','Product Designer','Sales Intern','Civil Engineer'])[1 + g % 5] || ' ' || g,
           (ARRAY['Acme','Kuzey Gemi','Peak','Tesla','Google'])[1 + g % 5], 'İstanbul',
           (ARRAY['Full-Time','Part-Time','Internship','Contract'])[1 + g % 4],
           'A role for graduates who like solving real problems. ' || repeat('Details about the work. ', 10),
           ARRAY['Teamwork','English'], 'Member ' || g, 'load-' || (1 + g % 2999),
           CASE WHEN g % 6 = 0 THEN 'CLOSED' ELSE 'ACTIVE' END, NOW() - (g || ' hours')::interval
    FROM generate_series(1, 800) g`);
  await db.query(`
    INSERT INTO events (title, description, location, starts_at, ends_at, capacity, created_by, organizer_name)
    SELECT 'Event ' || g, 'Meet other graduates. ' || repeat('Programme. ', 8), 'Main hall',
           NOW() + ((g - 60) || ' days')::interval, NOW() + ((g - 60) || ' days')::interval + INTERVAL '2 hours',
           CASE WHEN g % 3 = 0 THEN 100 END, 'load-' || g, 'Member ' || g
    FROM generate_series(1, 150) g`);
  await db.query(`
    INSERT INTO announcements (id, title, content, category, priority, author, status, created_at)
    SELECT 'ann-load-' || g, 'Announcement ' || g, repeat('News for the community. ', 20), 'GENERAL', 'NORMAL', 'Alumni office', 'ACTIVE', NOW() - (g || ' days')::interval
    FROM generate_series(1, 100) g`);
  await db.query(`
    INSERT INTO member_groups (name, description, kind, created_by)
    SELECT 'Load group ' || g, 'A group for testing.', 'interest', 'load-' || g FROM generate_series(1, 40) g`);
  await db.query(`
    INSERT INTO group_posts (group_id, user_id, body)
    SELECT (SELECT id FROM member_groups ORDER BY id LIMIT 1 OFFSET (g % 40)), 'load-' || (1 + g % 2999), 'Post number ' || g
    FROM generate_series(1, 2000) g`);
  await db.query('ANALYZE');
  console.log(`Seeded in ${((Date.now() - t0) / 1000).toFixed(1)}s.`);
  await db.end();
})().catch((err) => { console.error(err); process.exit(1); });
