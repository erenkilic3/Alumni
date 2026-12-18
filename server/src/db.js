const { Pool } = require('pg');
require('dotenv').config({ quiet: true });

// Determine connection configuration
function createPool() {
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    const requiresSsl = /sslmode=require/i.test(dbUrl) || process.env.DB_SSL === 'true';
    return new Pool({
      connectionString: dbUrl,
      ...(requiresSsl ? { ssl: { rejectUnauthorized: false } } : {})
    });
  }

  return new Pool({
    user: process.env.DB_USER || 'alumni_admin',
    password: process.env.DB_PASSWORD || 'alumni_secure_password',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    database: process.env.DB_NAME || 'alumni_db',
    ...(process.env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: false } } : {})
  });
}

let pool = createPool();
let isDbConnected = false;
const connectHooks = [];

// Run callbacks (e.g. cache warm-up) every time the database (re)connects.
function onConnect(cb) {
  connectHooks.push(cb);
  if (isDbConnected) Promise.resolve().then(cb).catch(() => {});
}

async function runConnectHooks() {
  for (const cb of connectHooks) {
    try { await cb(); } catch (err) { console.error('❌ Database connect hook failed:', err.message); }
  }
}

// Query helper with error logging
async function query(text, params) {
  if (!isDbConnected) {
    throw new Error('Database is not connected');
  }
  return pool.query(text, params);
}

// Connect and retry with localhost if db hostname fails (useful for running outside docker)
async function connectDb() {
  try {
    const client = await pool.connect();
    isDbConnected = true;
    client.release();
    console.log('✅ Connected to PostgreSQL database successfully');
    await initDb();
    await runConnectHooks();
    return true;
  } catch (err) {
    // If running on host machine with DATABASE_URL pointing to "db:5432", try localhost
    if (err.message && (err.message.includes('getaddrinfo ENOTFOUND db') || err.message.includes('ENOTFOUND'))) {
      try {
        console.log('ℹ️ Attempting fallback to localhost:5432 for PostgreSQL...');
        pool = new Pool({
          user: process.env.DB_USER || 'alumni_admin',
          password: process.env.DB_PASSWORD || 'alumni_secure_password',
          host: 'localhost',
          port: parseInt(process.env.DB_PORT || '5432', 10),
          database: process.env.DB_NAME || 'alumni_db',
        });
        watchPool(pool);
        const client = await pool.connect();
        isDbConnected = true;
        client.release();
        console.log('✅ Connected to PostgreSQL on localhost successfully');
        await initDb();
        await runConnectHooks();
        return true;
      } catch (fallbackErr) {
        isDbConnected = false;
        console.log('ℹ️ PostgreSQL not immediately reachable:', fallbackErr.message);
        scheduleReconnect();
        return false;
      }
    }
    isDbConnected = false;
    console.log('ℹ️ PostgreSQL not immediately reachable, using fallback in-memory seed store:', err.message);
    scheduleReconnect();
    return false;
  }
}

// In production the API never serves data from memory: keep retrying until Postgres is back.
let reconnectTimer = null;
function scheduleReconnect() {
  if (process.env.NODE_ENV !== 'production' || reconnectTimer) return;
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    console.log('ℹ️ Retrying PostgreSQL connection...');
    await connectDb();
  }, 5000);
}

function watchPool(p) {
  p.on('error', (err) => {
    console.error('❌ PostgreSQL connection error:', err.message);
    isDbConnected = false;
    scheduleReconnect();
  });
}
watchPool(pool);

function shouldSeedDemoData() {
  if (process.env.SEED_DEMO_DATA === 'true') return true;
  if (process.env.SEED_DEMO_DATA === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

// Initialize tables and seed initial records ONLY if empty
async function initDb() {
  if (!isDbConnected) return;

  try {
    // 1. Users Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        role VARCHAR(50) DEFAULT 'STUDENT',
        department VARCHAR(255) DEFAULT 'Belirtilmedi',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    // Hashed passwords (scrypt). Accounts without a hash cannot sign in with a password.
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT');
    // Set once the member opens the confirmation link sent to their address.
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN DEFAULT FALSE');
    // Graduate verification mark (who verified, how): see the verification_requests table below.
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ');
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_by VARCHAR(255)');
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_method VARCHAR(20)');
    // When the member last used the site (updated at most every 10 minutes); for activity reports.
    await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ');
    // What each member wants to hear about, and where (bell, push): see notification-prefs.model.js.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS notification_prefs (
        user_id VARCHAR(255) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        prefs JSONB NOT NULL DEFAULT '{}',
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('ALTER TABLE notification_prefs ADD COLUMN IF NOT EXISTS digest_sent_at TIMESTAMPTZ');
    // Signed-in devices (one row per sign-in), listed in the profile and revocable one by one.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS sessions (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        method VARCHAR(20) DEFAULT 'password',
        ip VARCHAR(64),
        user_agent VARCHAR(400),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL,
        revoked_at TIMESTAMPTZ
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id)');
    // Two-step sign-in (TOTP secret sealed with AES-GCM, hashed recovery codes) and the
    // "signed out everywhere" time: tokens issued before it no longer work.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_security (
        user_id VARCHAR(255) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        totp_secret TEXT,
        totp_pending TEXT,
        totp_enabled_at TIMESTAMPTZ,
        recovery JSONB NOT NULL DEFAULT '[]',
        last_step BIGINT,
        sessions_valid_after TIMESTAMPTZ,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // 2. Announcements Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS announcements (
        id VARCHAR(255) PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        content TEXT NOT NULL,
        category VARCHAR(50) DEFAULT 'GENERAL',
        priority VARCHAR(50) DEFAULT 'NORMAL',
        author VARCHAR(255) DEFAULT 'Alumni Staff',
        user_id VARCHAR(255),
        is_pinned BOOLEAN DEFAULT FALSE,
        status VARCHAR(50) DEFAULT 'ACTIVE',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        CONSTRAINT fk_announcements_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );
    `);

    // 3. Alumni Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS alumni (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        graduation_year INTEGER NOT NULL,
        department VARCHAR(255) NOT NULL,
        company VARCHAR(255) DEFAULT 'Freelance / Independent',
        role VARCHAR(255) DEFAULT 'Specialist',
        location VARCHAR(255) DEFAULT 'Remote',
        industry VARCHAR(255) DEFAULT 'Technology',
        skills TEXT[] DEFAULT '{}',
        avatar TEXT,
        is_mentor BOOLEAN DEFAULT FALSE,
        bio TEXT,
        user_id VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        CONSTRAINT fk_alumni_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );
    `);

    // 4. Job Postings Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS job_postings (
        id VARCHAR(255) PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        company VARCHAR(255) NOT NULL,
        location VARCHAR(255) DEFAULT 'Remote',
        type VARCHAR(50) DEFAULT 'Full-Time',
        description TEXT NOT NULL,
        requirements TEXT[] DEFAULT '{}',
        salary_range VARCHAR(100),
        contact_email VARCHAR(255),
        posted_by VARCHAR(255) DEFAULT 'Alumni Career Network',
        user_id VARCHAR(255),
        alumni_id VARCHAR(255),
        deadline DATE,
        status VARCHAR(50) DEFAULT 'ACTIVE',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        CONSTRAINT fk_job_postings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT fk_job_postings_alumni FOREIGN KEY (alumni_id) REFERENCES alumni(id) ON DELETE SET NULL
      );
    `);

    // 5. Applications Table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS applications (
        id VARCHAR(255) PRIMARY KEY,
        job_id VARCHAR(255) NOT NULL,
        user_id VARCHAR(255) NOT NULL,
        applicant_name VARCHAR(255) NOT NULL,
        applicant_email VARCHAR(255) NOT NULL,
        resume_url TEXT,
        cover_letter TEXT,
        status VARCHAR(50) DEFAULT 'PENDING',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        CONSTRAINT fk_applications_job FOREIGN KEY (job_id) REFERENCES job_postings(id) ON DELETE CASCADE,
        CONSTRAINT fk_applications_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    // 6. Messages from members to alumni ("Ask for advice" / "Connect")
    // Databases created by older versions lack columns added since; bring them up to date.
    const addColumns = [
      ['announcements', 'user_id', 'VARCHAR(255)'],
      ['alumni', 'user_id', 'VARCHAR(255)'],
      ['alumni', 'avatar', 'TEXT'],
      ['alumni', 'bio', 'TEXT'],
      ['alumni', 'is_mentor', 'BOOLEAN DEFAULT FALSE'],
      ['job_postings', 'user_id', 'VARCHAR(255)'],
      ['job_postings', 'alumni_id', 'VARCHAR(255)'],
      ['job_postings', 'deadline', 'DATE'],
      ['job_postings', 'status', "VARCHAR(50) DEFAULT 'ACTIVE'"],
      ['applications', 'resume_url', 'TEXT'],
      ['applications', 'cover_letter', 'TEXT']
    ];
    for (const [table, column, type] of addColumns) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${type}`);
    }
    await pool.query('CREATE INDEX IF NOT EXISTS idx_alumni_user_id ON alumni (user_id)');

    await pool.query(`
      CREATE TABLE IF NOT EXISTS contact_requests (
        id VARCHAR(255) PRIMARY KEY,
        alumni_id VARCHAR(255) NOT NULL,
        from_user_id VARCHAR(255) NOT NULL,
        from_name VARCHAR(255) NOT NULL,
        from_email VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        is_read BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        CONSTRAINT fk_contact_alumni FOREIGN KEY (alumni_id) REFERENCES alumni(id) ON DELETE CASCADE,
        CONSTRAINT fk_contact_user FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_contact_requests_alumni ON contact_requests (alumni_id, created_at DESC)');
    // Conversations: the first message lives in contact_requests, replies here.
    await pool.query('ALTER TABLE contact_requests ADD COLUMN IF NOT EXISTS sender_unread BOOLEAN DEFAULT FALSE');
    await pool.query('ALTER TABLE contact_requests ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ DEFAULT NOW()');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS contact_replies (
        id VARCHAR(64) PRIMARY KEY,
        contact_id VARCHAR(255) NOT NULL REFERENCES contact_requests(id) ON DELETE CASCADE,
        from_user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_contact_replies_contact ON contact_replies (contact_id, created_at)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_contact_requests_from ON contact_requests (from_user_id)');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id BIGSERIAL PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type VARCHAR(50) NOT NULL,
        data JSONB NOT NULL DEFAULT '{}'::jsonb,
        link TEXT,
        read_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC)');
    // Events organised by alumni or admins, and who is going.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS events (
        id BIGSERIAL PRIMARY KEY,
        title VARCHAR(200) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        location VARCHAR(200),
        online_url TEXT,
        starts_at TIMESTAMPTZ NOT NULL,
        ends_at TIMESTAMPTZ,
        capacity INTEGER,
        created_by VARCHAR(255) REFERENCES users(id) ON DELETE CASCADE,
        organizer_name VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_events_starts ON events (starts_at)');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS event_rsvps (
        event_id BIGINT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (event_id, user_id)
      );
    `);
    // 11. Groups (class, department, city or interest communities), their members and posts.
    // Named member_groups because GROUPS is an SQL keyword.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS member_groups (
        id BIGSERIAL PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        description TEXT,
        kind VARCHAR(20) NOT NULL DEFAULT 'interest',
        created_by VARCHAR(255) REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_name ON member_groups (LOWER(name))');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS group_members (
        group_id BIGINT NOT NULL REFERENCES member_groups(id) ON DELETE CASCADE,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role VARCHAR(10) NOT NULL DEFAULT 'member',
        joined_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (group_id, user_id)
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members (user_id)');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS group_posts (
        id BIGSERIAL PRIMARY KEY,
        group_id BIGINT NOT NULL REFERENCES member_groups(id) ON DELETE CASCADE,
        user_id VARCHAR(255) REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_group_posts_group ON group_posts (group_id, id DESC)');
    await pool.query('ALTER TABLE events ADD COLUMN IF NOT EXISTS group_id BIGINT REFERENCES member_groups(id) ON DELETE SET NULL');
    // A group can be the community of one graduating class (shown on /classes/:year).
    await pool.query('ALTER TABLE member_groups ADD COLUMN IF NOT EXISTS class_year INTEGER');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_groups_class_year ON member_groups (class_year) WHERE class_year IS NOT NULL');

    // Event tickets: each RSVP gets a code shown as a QR code; organisers check people in with it.
    await pool.query('ALTER TABLE event_rsvps ADD COLUMN IF NOT EXISTS ticket_code VARCHAR(16)');
    await pool.query('ALTER TABLE event_rsvps ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ');
    await pool.query('ALTER TABLE event_rsvps ADD COLUMN IF NOT EXISTS checked_in_by VARCHAR(255)');
    await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS uniq_event_ticket ON event_rsvps (event_id, ticket_code) WHERE ticket_code IS NOT NULL');

    // Read receipts: when each side last opened the conversation.
    await pool.query('ALTER TABLE contact_requests ADD COLUMN IF NOT EXISTS owner_read_at TIMESTAMPTZ');
    await pool.query('ALTER TABLE contact_requests ADD COLUMN IF NOT EXISTS sender_read_at TIMESTAMPTZ');

    // Alumni stories: graduates share news (a new job, an award); an admin approves them before they are public.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS stories (
        id BIGSERIAL PRIMARY KEY,
        user_id VARCHAR(255) REFERENCES users(id) ON DELETE CASCADE,
        alumni_id VARCHAR(255),
        author_name VARCHAR(255) NOT NULL,
        category VARCHAR(20) NOT NULL DEFAULT 'CAREER',
        title VARCHAR(160) NOT NULL,
        body TEXT NOT NULL,
        status VARCHAR(12) NOT NULL DEFAULT 'PENDING',
        review_note TEXT,
        reviewed_by VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        published_at TIMESTAMPTZ
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_stories_status ON stories (status, published_at DESC)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_stories_user ON stories (user_id)');

    // Class photos: the yearbook of each graduating class, visible to signed-in members.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS class_photos (
        id BIGSERIAL PRIMARY KEY,
        class_year INTEGER NOT NULL,
        user_id VARCHAR(255) REFERENCES users(id) ON DELETE CASCADE,
        uploader_name VARCHAR(255),
        caption VARCHAR(200) NOT NULL DEFAULT '',
        mime VARCHAR(20) NOT NULL,
        data BYTEA NOT NULL,
        width INTEGER,
        height INTEGER,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_class_photos_year ON class_photos (class_year, id DESC)');

    // Volunteer pool: graduates who offer to speak, host interns, sit on a jury…
    await pool.query(`
      CREATE TABLE IF NOT EXISTS volunteer_offers (
        alumni_id VARCHAR(255) PRIMARY KEY REFERENCES alumni(id) ON DELETE CASCADE,
        user_id VARCHAR(255) REFERENCES users(id) ON DELETE CASCADE,
        kinds TEXT[] NOT NULL DEFAULT '{}',
        topics TEXT NOT NULL DEFAULT '',
        availability VARCHAR(12) NOT NULL DEFAULT 'BOTH',
        note TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // Surveys: admins ask, members answer once (and may change their answer while it is open).
    await pool.query(`
      CREATE TABLE IF NOT EXISTS surveys (
        id BIGSERIAL PRIMARY KEY,
        title VARCHAR(200) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        questions JSONB NOT NULL DEFAULT '[]'::jsonb,
        audience VARCHAR(12) NOT NULL DEFAULT 'ALL',
        anonymous BOOLEAN NOT NULL DEFAULT TRUE,
        results_public BOOLEAN NOT NULL DEFAULT TRUE,
        status VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
        closes_at TIMESTAMPTZ,
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        opened_at TIMESTAMPTZ,
        closed_at TIMESTAMPTZ
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS survey_responses (
        survey_id BIGINT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        answers JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (survey_id, user_id)
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_survey_responses_user ON survey_responses (user_id)');

    // Company pages are built from profiles; this keeps what people wrote about the company.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS company_profiles (
        slug VARCHAR(120) PRIMARY KEY,
        name VARCHAR(200) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        website TEXT NOT NULL DEFAULT '',
        updated_by VARCHAR(255),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // Donation campaigns: pledges are paid by bank transfer with a reference code; admins confirm them.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS campaigns (
        id BIGSERIAL PRIMARY KEY,
        title VARCHAR(160) NOT NULL,
        summary VARCHAR(300) NOT NULL DEFAULT '',
        story TEXT NOT NULL DEFAULT '',
        goal_amount NUMERIC(14,2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'TRY',
        ends_at TIMESTAMPTZ,
        status VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
        bank_name VARCHAR(120) NOT NULL DEFAULT '',
        account_name VARCHAR(160) NOT NULL DEFAULT '',
        iban VARCHAR(40) NOT NULL DEFAULT '',
        payment_url TEXT NOT NULL DEFAULT '',
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS donations (
        id BIGSERIAL PRIMARY KEY,
        campaign_id BIGINT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        user_id VARCHAR(255) REFERENCES users(id) ON DELETE SET NULL,
        donor_name VARCHAR(160),
        donor_email VARCHAR(255),
        amount NUMERIC(14,2) NOT NULL,
        anonymous BOOLEAN NOT NULL DEFAULT FALSE,
        message VARCHAR(300) NOT NULL DEFAULT '',
        reference VARCHAR(16) NOT NULL UNIQUE,
        status VARCHAR(12) NOT NULL DEFAULT 'PLEDGED',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        confirmed_at TIMESTAMPTZ,
        confirmed_by VARCHAR(255)
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_donations_campaign ON donations (campaign_id, status)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_donations_user ON donations (user_id)');

    // Newsletters: admins compose an issue from text and live sections; sent issues are archived on the site.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS newsletters (
        id BIGSERIAL PRIMARY KEY,
        subject VARCHAR(200) NOT NULL,
        intro TEXT NOT NULL DEFAULT '',
        lang VARCHAR(2) NOT NULL DEFAULT 'tr',
        blocks JSONB NOT NULL DEFAULT '[]'::jsonb,
        snapshot JSONB,
        status VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
        recipients INTEGER NOT NULL DEFAULT 0,
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        sent_at TIMESTAMPTZ
      );
    `);

    // Mentorship requests from members to alumni mentors.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS mentorships (
        id BIGSERIAL PRIMARY KEY,
        mentor_user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        mentee_user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        alumni_id VARCHAR(255),
        topic VARCHAR(40) NOT NULL DEFAULT 'OTHER',
        message TEXT NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
        note TEXT,
        conversation_id VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW(),
        responded_at TIMESTAMPTZ,
        ended_at TIMESTAMPTZ
      );
    `);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_mentorship_open ON mentorships (mentor_user_id, mentee_user_id) WHERE status IN ('PENDING', 'ACCEPTED')`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_mentorships_mentee ON mentorships (mentee_user_id)');
    // Referral requests: a member asks a graduate to refer them for a job at the graduate's company.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS referrals (
        id BIGSERIAL PRIMARY KEY,
        requester_user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        referrer_user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        alumni_id VARCHAR(255),
        job_id VARCHAR(255),
        company VARCHAR(200) NOT NULL,
        job_title VARCHAR(200) NOT NULL,
        job_url VARCHAR(500),
        message TEXT NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
        note TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        decided_at TIMESTAMPTZ
      );
    `);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_referral_open ON referrals (referrer_user_id, requester_user_id, lower(job_title), lower(company)) WHERE status IN ('PENDING', 'ACCEPTED')`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_referrals_requester ON referrals (requester_user_id)');
    // Invitations an admin sent (one by one or from a CSV import); the link holds a random token, only its hash is kept.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS invitations (
        id BIGSERIAL PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        name VARCHAR(120) NOT NULL,
        role VARCHAR(16) NOT NULL DEFAULT 'ALUMNI',
        department VARCHAR(120),
        graduation_year INTEGER,
        company VARCHAR(200),
        job_title VARCHAR(200),
        token_hash VARCHAR(64) NOT NULL UNIQUE,
        batch_id VARCHAR(40),
        invited_by VARCHAR(255),
        email_status VARCHAR(20),
        sent_count INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        last_sent_at TIMESTAMPTZ DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL,
        accepted_at TIMESTAMPTZ,
        accepted_user_id VARCHAR(255),
        revoked_at TIMESTAMPTZ
      );
    `);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_invitation_open ON invitations (lower(email)) WHERE accepted_at IS NULL AND revoked_at IS NULL`);
    // Jobs a member bookmarked; reminded_at is set once a deadline reminder was sent.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS saved_jobs (
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        job_id VARCHAR(255) NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        reminded_at TIMESTAMPTZ,
        PRIMARY KEY (user_id, job_id)
      );
    `);
    // Extra profile details kept apart from the alumni row: links and work experience.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS profile_extras (
        alumni_id VARCHAR(255) PRIMARY KEY REFERENCES alumni(id) ON DELETE CASCADE,
        linkedin_url TEXT,
        website_url TEXT,
        experience JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    // One CV (PDF) per member, shared only with posters of jobs they applied to.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS cvs (
        user_id VARCHAR(255) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        filename VARCHAR(200) NOT NULL,
        size INTEGER NOT NULL,
        data BYTEA NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    // Error monitoring: server 5xx and browser errors, grouped by fingerprint.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS error_groups (
        fingerprint CHAR(40) PRIMARY KEY,
        source VARCHAR(10) NOT NULL,
        message TEXT NOT NULL,
        route TEXT,
        method VARCHAR(10),
        status INTEGER,
        sample_stack TEXT,
        user_agent TEXT,
        count INTEGER NOT NULL DEFAULT 1,
        first_seen TIMESTAMPTZ DEFAULT NOW(),
        last_seen TIMESTAMPTZ DEFAULT NOW(),
        notified_at TIMESTAMPTZ,
        resolved_at TIMESTAMPTZ
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_error_groups_last ON error_groups (last_seen DESC)');
    await pool.query(`DELETE FROM error_groups WHERE last_seen < NOW() - INTERVAL '90 days'`);
    // Admin audit log: every change an admin makes, kept for a year.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS audit_log (
        id BIGSERIAL PRIMARY KEY,
        actor_user_id VARCHAR(255),
        actor_name TEXT,
        action VARCHAR(80) NOT NULL,
        target_type VARCHAR(40),
        target_id VARCHAR(255),
        summary TEXT NOT NULL,
        details JSONB,
        ip VARCHAR(64),
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at DESC, id DESC)');
    await pool.query(`DELETE FROM audit_log WHERE created_at < NOW() - INTERVAL '365 days'`);
    // Moderation: member reports, member-to-member blocks, account suspensions.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS reports (
        id BIGSERIAL PRIMARY KEY,
        reporter_user_id VARCHAR(255) REFERENCES users(id) ON DELETE SET NULL,
        target_type VARCHAR(20) NOT NULL,
        target_id VARCHAR(255) NOT NULL,
        target_user_id VARCHAR(255) REFERENCES users(id) ON DELETE SET NULL,
        target_label TEXT,
        reason VARCHAR(30) NOT NULL,
        details TEXT,
        status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
        resolution VARCHAR(20),
        admin_note TEXT,
        handled_by VARCHAR(255),
        handled_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_report_open ON reports (reporter_user_id, target_type, target_id) WHERE status = 'OPEN'`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status, created_at DESC)');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS blocks (
        blocker_user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        blocked_user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (blocker_user_id, blocked_user_id)
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks (blocked_user_id)');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS suspensions (
        user_id VARCHAR(255) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        reason TEXT,
        by_user_id VARCHAR(255),
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS avatars (
        alumni_id VARCHAR(255) PRIMARY KEY REFERENCES alumni(id) ON DELETE CASCADE,
        mime VARCHAR(32) NOT NULL,
        data BYTEA NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // 7. Logged-out session tokens (kept until they would have expired anyway)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS revoked_tokens (
        token_hash CHAR(64) PRIMARY KEY,
        expires_at TIMESTAMPTZ NOT NULL
      );
    `);
    await pool.query('DELETE FROM revoked_tokens WHERE expires_at < NOW()');

    // 8. Small server settings that must survive restarts (e.g. the Web Push key pair)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key VARCHAR(80) PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // 9. Browsers that asked for push notifications
    await pool.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id BIGSERIAL PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        lang VARCHAR(5) DEFAULT 'en',
        user_agent TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        last_success_at TIMESTAMPTZ
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions (user_id)');

    // 10. Graduate verification: requests members send, and the verified mark on the account
    await pool.query(`
      CREATE TABLE IF NOT EXISTS verification_requests (
        id BIGSERIAL PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        graduation_year INTEGER,
        department VARCHAR(255),
        student_number VARCHAR(64),
        note TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        decided_by VARCHAR(255),
        decided_at TIMESTAMPTZ,
        decision_note TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_verif_status ON verification_requests (status, created_at DESC)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_verif_user ON verification_requests (user_id)');

    // 11. Posts the content filter held back until an admin approves them.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS held_content (
        id BIGSERIAL PRIMARY KEY,
        kind VARCHAR(20) NOT NULL,
        user_id VARCHAR(255) REFERENCES users(id) ON DELETE CASCADE,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        reason VARCHAR(20) NOT NULL,
        why TEXT,
        status VARCHAR(10) NOT NULL DEFAULT 'PENDING',
        result_id VARCHAR(255),
        decided_by VARCHAR(255),
        decided_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_held_status ON held_content (status, created_at DESC)');

    // Every email handed to the mail provider (provider id, so delivery can be checked later)
    // and the addresses mail must not go to any more (bounced, or marked as spam).
    await pool.query(`
      CREATE TABLE IF NOT EXISTS email_log (
        id BIGSERIAL PRIMARY KEY,
        provider VARCHAR(20) NOT NULL,
        provider_id VARCHAR(100),
        email VARCHAR(255) NOT NULL,
        category VARCHAR(80),
        status VARCHAR(20) NOT NULL DEFAULT 'sent',
        checks INTEGER NOT NULL DEFAULT 0,
        checked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_email_log_pending ON email_log (status, created_at)').catch(() => {});
    await pool.query('CREATE INDEX IF NOT EXISTS idx_email_log_email ON email_log (email, category, created_at DESC)').catch(() => {});
    // Public status page: minutes the server was up each day (UTC), and outages it noticed.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS uptime_days (
        day DATE PRIMARY KEY,
        up_minutes INTEGER NOT NULL DEFAULT 0,
        first_beat TIMESTAMPTZ DEFAULT NOW(),
        last_beat TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS status_incidents (
        id BIGSERIAL PRIMARY KEY,
        started_at TIMESTAMPTZ NOT NULL,
        ended_at TIMESTAMPTZ NOT NULL,
        kind VARCHAR(20) NOT NULL DEFAULT 'down'
      );
    `);
    // Event emails already sent (reminder the day before, "how was it?" after), and the answers.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS event_mails (
        event_id BIGINT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind VARCHAR(12) NOT NULL,
        sent_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (event_id, user_id, kind)
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS event_feedback (
        event_id BIGINT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (event_id, user_id)
      );
    `);
    // Passkeys: sign in with the phone's or computer's lock (WebAuthn). Public keys only.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS passkeys (
        id BIGSERIAL PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        credential_id VARCHAR(1400) NOT NULL UNIQUE,
        public_key JSONB NOT NULL,
        alg INTEGER NOT NULL,
        sign_count BIGINT NOT NULL DEFAULT 0,
        transports VARCHAR(120),
        backed_up BOOLEAN DEFAULT FALSE,
        name VARCHAR(80) NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        last_used_at TIMESTAMPTZ
      );
    `);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys (user_id)').catch(() => {});
    // Devices (browser + system) a member has signed in from; a new one gets an email.
    await pool.query(`
      CREATE TABLE IF NOT EXISTS known_devices (
        user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        label VARCHAR(80) NOT NULL,
        first_seen TIMESTAMPTZ DEFAULT NOW(),
        last_seen TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (user_id, label)
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS email_suppressions (
        email VARCHAR(255) PRIMARY KEY,
        reason VARCHAR(20) NOT NULL,
        detail TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    // 12. The job poster's private note on an applicant (never shown to the applicant).
    await pool.query('ALTER TABLE applications ADD COLUMN IF NOT EXISTS poster_note TEXT');

    // 13. Indexes for the busiest lookups (job lists, applications per job/person, directory filters, RSVPs).
    const indexes = [
      'CREATE INDEX IF NOT EXISTS idx_applications_job ON applications (job_id, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_applications_user ON applications (user_id, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_jobs_status_created ON job_postings (status, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_jobs_user ON job_postings (user_id)',
      'CREATE INDEX IF NOT EXISTS idx_alumni_year ON alumni (graduation_year)',
      'CREATE INDEX IF NOT EXISTS idx_alumni_department ON alumni (department)',
      'CREATE INDEX IF NOT EXISTS idx_alumni_mentor ON alumni (is_mentor) WHERE is_mentor = TRUE',
      'CREATE INDEX IF NOT EXISTS idx_alumni_company_lower ON alumni (LOWER(company))',
      'CREATE INDEX IF NOT EXISTS idx_event_rsvps_user ON event_rsvps (user_id)',
      'CREATE INDEX IF NOT EXISTS idx_events_created_by ON events (created_by)',
      'CREATE INDEX IF NOT EXISTS idx_group_posts_user ON group_posts (user_id, created_at DESC)',
      'CREATE INDEX IF NOT EXISTS idx_mentorships_mentor ON mentorships (mentor_user_id, status)',
      'CREATE INDEX IF NOT EXISTS idx_announcements_created ON announcements (created_at DESC)'
    ];
    for (const sql of indexes) {
      // One failing index (e.g. a column an old database lacks) must not stop the server from starting.
      await pool.query(sql).catch((err) => console.warn('⚠️ Index skipped:', sql.split(' ON ')[0], err.message));
    }

    // Demo data is only for local development; production starts empty.
    if (!shouldSeedDemoData()) {
      console.log('✅ PostgreSQL schema verified (demo data seeding disabled).');
      return;
    }

    // Seed Users if table is empty
    const usersCountRes = await pool.query('SELECT COUNT(*) AS count FROM users');
    if (parseInt(usersCountRes.rows[0].count, 10) === 0) {
      console.log('🌱 Seeding initial users into PostgreSQL...');
      const seedUsers = [
        { id: "1", name: "Eren Kılıç", email: "eren@alumni.edu", role: "ADMIN", department: "Software Engineering" },
        { id: "2", name: "Ayşe Yılmaz", email: "ayse.yilmaz@google.com", role: "ALUMNI", department: "Computer Engineering" },
        { id: "3", name: "Burak Demir", email: "burak.demir@peak.com", role: "STUDENT", department: "Industrial Engineering" },
        { id: "4", name: "Mehmet Öz", email: "mehmet@tesla.com", role: "ALUMNI", department: "Electrical Engineering" },
        { id: "5", name: "Fatma Kaya", email: "fatma@alumni.edu", role: "STUDENT", department: "Architecture" },
        { id: "6", name: "hakan tosun", email: "hakatosun@student.com", role: "STUDENT", department: "doctor" },
        { id: "7", name: "memet raşit famoushand", email: "memetk3@student.com", role: "STUDENT", department: "barber" }
      ];

      for (const u of seedUsers) {
        await pool.query(
          `INSERT INTO users (id, name, email, role, department, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
           ON CONFLICT (id) DO NOTHING`,
          [u.id, u.name, u.email, u.role, u.department]
        );
      }
    }

    // Seed Announcements if table is empty
    const annCountRes = await pool.query('SELECT COUNT(*) AS count FROM announcements');
    if (parseInt(annCountRes.rows[0].count, 10) === 0) {
      console.log('🌱 Seeding initial announcements into PostgreSQL...');
      const seedAnnouncements = [
        {
          id: "1",
          title: "Annual Alumni Homecoming Weekend 2026",
          content: "Join us this October for the annual Homecoming Reunion! Connect with fellow graduates, network with university faculty, and celebrate campus milestones. Registration is free for all registered alumni members.",
          category: "EVENT",
          priority: "HIGH",
          author: "Alumni Relations Office",
          isPinned: true,
          status: "ACTIVE"
        },
        {
          id: "2",
          title: "Global Tech Mentorship Program Applications Open",
          content: "We are recruiting senior engineering and product alumni to mentor graduating students. The 6-month program pairs industry leaders with ambitious undergraduates.",
          category: "CAREER",
          priority: "URGENT",
          author: "Career Development Center",
          isPinned: true,
          status: "ACTIVE"
        },
        {
          id: "3",
          title: "2026 Research Fellowship & Grant Opportunities",
          content: "Applications are now invited for international postgraduate research grants in Sustainable Energy and Artificial Intelligence. Early submission deadline is November 15.",
          category: "ACADEMIC",
          priority: "NORMAL",
          author: "Office of Academic Affairs",
          isPinned: false,
          status: "ACTIVE"
        },
        {
          id: "4",
          title: "New Digital Alumni Card & Campus Library Access",
          content: "Alumni Sphere members can now generate digital alumni IDs to access university research libraries and athletic facilities worldwide.",
          category: "GENERAL",
          priority: "NORMAL",
          author: "Alumni Relations Office",
          isPinned: false,
          status: "ACTIVE"
        }
      ];

      for (const a of seedAnnouncements) {
        await pool.query(
          `INSERT INTO announcements (id, title, content, category, priority, author, is_pinned, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
           ON CONFLICT (id) DO NOTHING`,
          [a.id, a.title, a.content, a.category, a.priority, a.author, a.isPinned, a.status]
        );
      }
    }

    // Alumni are NOT auto-seeded: the directory only shows real profiles
    // (created by alumni sign-ups or by admins).

    // Seed Job Postings if table is empty
    const jobsCountRes = await pool.query('SELECT COUNT(*) AS count FROM job_postings');
    if (parseInt(jobsCountRes.rows[0].count, 10) === 0) {
      console.log('🌱 Seeding initial job postings into PostgreSQL...');
      const seedJobs = [
        {
          id: "job-1",
          title: "Junior Backend Developer (Node.js / PostgreSQL)",
          company: "Peak Tech",
          location: "Remote / Istanbul",
          type: "Full-Time",
          description: "We are seeking a junior backend engineer to join our high-growth platform team working on scalable REST APIs and PostgreSQL databases.",
          requirements: ["Node.js", "PostgreSQL", "Express", "Docker", "Git"],
          salaryRange: "$40,000 - $55,000",
          contactEmail: "careers@peaktech.example.com",
          postedBy: "Burak Demir",
          deadline: "2026-10-15",
          status: "ACTIVE"
        },
        {
          id: "job-2",
          title: "Data Science Intern",
          company: "FinAnalytica",
          location: "Hybrid (Ankara)",
          type: "Internship",
          description: "Join our financial analytics lab to assist senior data scientists in predictive modeling, statistical reporting, and dashboard creation.",
          requirements: ["Python", "Pandas", "SQL", "Data Visualization", "Machine Learning Basics"],
          salaryRange: "Paid Internship",
          contactEmail: "interns@finanalytica.example.com",
          postedBy: "Selin Öztürk",
          deadline: "2026-11-01",
          status: "ACTIVE"
        }
      ];

      for (const j of seedJobs) {
        await pool.query(
          `INSERT INTO job_postings (id, title, company, location, type, description, requirements, salary_range, contact_email, posted_by, deadline, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
           ON CONFLICT (id) DO NOTHING`,
          [j.id, j.title, j.company, j.location, j.type, j.description, j.requirements, j.salaryRange, j.contactEmail, j.postedBy, j.deadline, j.status]
        );
      }
    }

    // Seed Applications if table is empty
    const appCountRes = await pool.query('SELECT COUNT(*) AS count FROM applications');
    if (parseInt(appCountRes.rows[0].count, 10) === 0) {
      console.log('🌱 Seeding initial applications into PostgreSQL...');
      const seedApps = [
        {
          id: "app-1",
          jobId: "job-1",
          userId: "3",
          applicantName: "Burak Demir",
          applicantEmail: "burak.demir@peak.com",
          resumeUrl: "https://storage.alumni.edu/resumes/burak_demir_cv.pdf",
          coverLetter: "I have 2 years of experience with Node.js and PostgreSQL. Excited to apply for the Junior Backend role.",
          status: "REVIEWING"
        },
        {
          id: "app-2",
          jobId: "job-2",
          userId: "5",
          applicantName: "Fatma Kaya",
          applicantEmail: "fatma@alumni.edu",
          resumeUrl: "https://storage.alumni.edu/resumes/fatma_kaya_portfolio.pdf",
          coverLetter: "Eager to contribute to predictive data models and statistical research dashboards.",
          status: "PENDING"
        }
      ];

      for (const a of seedApps) {
        await pool.query(
          `INSERT INTO applications (id, job_id, user_id, applicant_name, applicant_email, resume_url, cover_letter, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
           ON CONFLICT (id) DO NOTHING`,
          [a.id, a.jobId, a.userId, a.applicantName, a.applicantEmail, a.resumeUrl, a.coverLetter, a.status]
        );
      }
    }

    console.log('✅ PostgreSQL schema verified and ready for persistent storage.');
  } catch (err) {
    console.error('❌ Error initializing PostgreSQL schema:', err.message);
  }
}

module.exports = {
  get pool() { return pool; },
  get isDbConnected() { return isDbConnected; },
  query,
  connectDb,
  initDb,
  onConnect,
  shouldSeedDemoData
};
