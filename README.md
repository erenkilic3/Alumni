# Alumni Tracking System

A modern, containerized platform designed for universities and educational institutions to maintain lifelong connections with their graduates. The system enables career tracking, mentorship opportunities, networking, job postings, and institutional analytics.

> **Live**: [http://143.198.77.124](http://143.198.77.124) • [API Docs](http://143.198.77.124/api/swagger) • [Health](http://143.198.77.124/api/health)
>
> **Documentation**: [Design System (`DESIGN.md`)](./DESIGN.md) • [Brand Kit (`brand.md`)](./brand.md) • [Layers & Outbound Services](#layers--outbound-services) • [Auth & RBAC](#authentication--authorization) • [Data Definition Document (`ddd.md`)](./ddd.md)

---

## 🚀 Key Features & Modules

- **👤 Alumni Profiles & Career Tracking**:
  - Detailed professional profiles, current company, role, industry, and skills.
  - Academic history (graduation year, department, faculty, GPA/honors).
  - LinkedIn and portfolio links, and an experience timeline (title, company, from/to, "I work here now") edited on the alumni dashboard and shown on the public profile.
  - Members upload one CV (PDF, max 5 MB) on their profile. It is attached to their applications automatically and can be opened only by the member, admins and the poster of a job they applied to.
- **🔍 Advanced Search & Directory**:
  - Filter alumni by graduation year, department, industry, current employer, or location.
- **🤝 Mentorship & Networking**:
  - Connect current students with experienced alumni mentors.
  - Mentorship requests (`/mentorship`): a member asks a mentor from their profile with a topic and a short note; the mentor accepts (which opens a conversation in Messages) or declines; either side can end it. Everyone involved is notified.
  - Referral requests (`/referrals`): a member asks a graduate to refer them for a role at the graduate's company, from the graduate's profile or from a job page, which lists the graduates who work at that company. The graduate can read the member's CV while the request is open, then agrees, marks it as referred or declines. The member can withdraw. Both sides are notified, at most 5 requests a day.
  - Notification preferences (profile page): for each kind of notification (messages, applications, saved-job reminders, mentorship, referrals, events, groups, announcements, and admin items for admins) a member chooses whether it appears in the bell and whether it is pushed to their devices. Single groups can be muted from the group page.
  - Invitations (Admin → Invitations): import members from a CSV (English or Turkish column names, comma or semicolon separated, up to 1000 rows) or invite one person. A check step shows what happens to each row: invited, new link, already a member, or an error. Invitations are emailed when a mail service is set up; otherwise the admin copies the links or downloads them as a CSV. Links are single-use, valid for 14 days, and only their hash is stored. Accepting sets a password and creates the account with the details filled in, a confirmed email and, for graduates, the verified mark.
  - Weekly summary email: on Monday mornings (Istanbul time) members with a confirmed email get a short summary in the language they use the site in: new jobs that fit them, upcoming events, activity in their groups, and messages and requests waiting for them. Nothing new means no email. It can be turned off in the profile or with the one-click link in each email; Admin → System shows the last run and can send it now.
  - Analytics (Admin → Analytics): members, active members (signed in and used the site), confirmed emails and verified graduates; jobs, applications, messages, events, group posts, mentorships, referrals and invitations for the last 7 / 30 / 90 days or 12 months against the period before; weekly charts; top companies, classes, cities and groups. Members, jobs, applications, events and invitations download as Excel-friendly CSV files, and every download is written to the audit log.
  - Sign-in security (Profile → Sign-in and security): two-step sign-in with any authenticator app (QR code or key, 6-digit codes, ten single-use recovery codes), asked after the password, Google or LinkedIn. The same panel lists where the member is signed in, with sign-out per device and "sign out everywhere else"; a password reset signs out every device. Admins without two-step sign-in are reminded on the admin page, and Admin → System lets an admin turn it off for another admin who lost their phone (audited).
  - Content-Security-Policy: every page is sent with a fresh nonce, and only scripts with it (or from Google sign-in and the map library) run; injected markup can't run code. API answers carry a policy that allows nothing. Violations are reported to Admin → System, and the browser tests fail on any. Dependencies: CI fails on high or critical `npm audit` findings, Dependabot proposes updates weekly, and CodeQL scans the code on every change.
  - Accessibility: the browser tests check every page as a visitor, a member and an admin, in light and dark theme: every control has a name in Chrome's accessibility tree, images have alt text, pages have a language, ids are unique and text meets WCAG AA contrast (4.5:1, 3:1 for large text). A failure blocks the deploy.
  - In-app messaging and meeting requests, with live updates and "Seen" under your last message once the other person has opened the conversation.
- **💼 Job & Internship Board**:
  - Alumni-exclusive and alumni-posted career opportunities.
  - Members bookmark jobs ("Saved only" filter) and get an in-app reminder two days before a saved job closes (checked hourly).
  - "Recommended for you": open jobs ranked by fit with the member's department and skills, internships for students and freshness, each with the reasons shown.
- **📅 Events & Reunions** (`/events`):
  - Alumni and admins publish events (place or online link, optional capacity); members RSVP, see who is going and add the event to Google Calendar or any calendar app (`.ics`).
  - Everyone is notified of new events; people going are notified when the time or place changes or the event is cancelled.
  - Tickets: everyone going gets a QR ticket on the event page (a code like `K7QM-2XPA` in letters too; a screenshot works). The organiser opens **Check guests in** (`/events/:id/checkin`): scanning with the phone's camera app opens the check-in link, Chrome on Android can scan inside the page, or the code can be typed or the guest picked from the list. Repeats are flagged, check-ins can be undone, and the attendance list downloads as CSV. The guest's ticket shows "Checked in" at once.
- **📰 Alumni stories** (`/stories`):
  - Graduates share news (a new job, an award, a company, a degree). An admin approves each story before it is public (a notification goes to admins; the queue is on `/stories` for them); a rejection carries a note for the author, and an edit is reviewed again. The latest three are shown under the directory, and approved stories are in the sitemap with their own share card.
- **🎓 Class pages** (`/classes`, `/classes/:year`):
  - One page per graduating year: its graduates (with a department filter), the class group and its upcoming reunions, the class's stories and a photo album. Graduates of that year start the class group with one click and add photos (resized in the browser, max 600 KB each, 40 per member per class). Photos are only served to signed-in members and can be reported or removed; class pages can be shared but are `noindex`.
- **🤝 Volunteer pool** (`/volunteers`):
  - Graduates offer their time beyond mentoring: guest talks, career chats, internships, job shadowing, project juries, workshops, with topics, online/in person and a note. Anyone can browse and filter the pool; a signed-in member's **Invite** opens a pre-written message (in the reader's language) that starts a normal conversation, so blocks and rate limits apply. Offers show on the directory card ("Volunteer"), the profile page and in the data export.
- **📋 Surveys** (`/surveys`, admins write them):
  - Single choice, several choices, a 1–5 scale and written answers; for everyone, graduates or students; optional closing date. Opening a survey notifies its audience once (a "Surveys" kind in notification preferences). Members answer once and may change their answer while it is open. Results are counts only (written answers in random order, no names); members see them after answering if the survey shares them, admins always. Anonymous surveys export without names or times; questions are locked once someone has answered. Admin actions are in the audit log.
- **🔎 Advanced directory search**: more filters for city, industry, company, skill and volunteering, five sort orders, search across every profile field that ignores case and Turkish letters ("istanbul" finds "İstanbul"), the year list taken from the profiles, and every filter kept in the URL for sharing.
- **📈 Profile completeness**: `GET /api/me/profile-score` scores eleven items worth 100 points in total (photo, title and company, bio, city, industry, skills, experience, links, confirmed email, verified graduate, mentoring or volunteering). The dashboard lists what is missing with links and updates while typing; the home page reminds graduates below 80% (can be hidden for a week); "Most complete profiles" is a directory sort order.
- **🏢 Company pages** (`/companies`, `/companies/:name`):
  - Built from where graduates say they work, so "Garanti BBVA A.Ş." and "garanti bbva" are one company (case, Turkish letters and legal suffixes ignored). Each page lists the graduates there, the company's open roles, and its departments and cities; a graduate who works there (or an admin) can add an about text and website. The directory and profile pages link to them. Pages can be shared but are `noindex`.
- **💝 Giving campaigns** (`/give`, admins open them):
  - A campaign has a story, a goal in TL, an optional end date and the school's or foundation's bank account (IBAN checked with mod-97) and/or a payment page. A donor (member or guest) picks an amount and gets a reference code (`AS-XXXXXXXX`) to write on the bank transfer; nothing is charged on the site. Admins are notified, match transfers in `/give/:id`, mark them received (the donor is notified) or cancel them, and download a CSV. Only received gifts count towards the goal and appear on the thank-you wall (or as "anonymous donor"). Campaigns with received gifts can be closed but not deleted; a deleted account's pledges are kept anonymised.
- **📨 Newsletter** (`/newsletters`, admins write issues):
  - An issue is a subject, an opening text and blocks: free text, or the latest stories, upcoming events, newest jobs or announcements (1–6 each, filled in from the site when it is sent). Admins preview the email, send themselves a test, then send it to every member with a confirmed email who hasn't turned newsletters off (a setting in notification preferences and a one-click link in each email). Sent issues are frozen and form a public archive with a web version.
- **🔗 Fill in from LinkedIn**: on the dashboard, a graduate chooses the ZIP from LinkedIn's "Get a copy of your data" (or its Profile, Positions and Skills CSVs). It is read in the browser and nothing is uploaded; title, company, city, industry, bio, skills and positions are previewed, then filled into the form (empty fields only, unless asked) for the graduate to save.
- **📱 App** (`/app`): install instructions per device and an install button; the installed app shows the unread count on its icon where supported, and has shortcuts to jobs, messages, events and stories.
- **🏫 One installation per school** (Admin → System → School branding): the site name (it replaces "AlumniSphere" on every page, in translations, API messages, emails, push notifications and the authenticator label), a footer tagline, an accent and a main colour (refused if too light to read), and a logo (PNG/JPEG/WebP, resized to 512 px in the browser; it also becomes the favicon and app icon). Stored in `app_settings`; the client server (`client/branding.js`) applies it to pages, renamed copies of the scripts and the manifest, with a 30-second cache. "Use the defaults" brings back AlumniSphere.
- **🪪 Digital alumni card** (`/card`, also in the account menu and the app's shortcuts): name, class, department, a card number and a QR code. The code holds a link to `/card/verify/<token>`, which anyone can open to see "Valid card" with only the name, class and department. The token is an HMAC of the account id, so it cannot be forged; a suspended or deleted account's card stops checking out at once. Printable at bank-card size.
- **🏅 Badges** on the card page and public profiles (members only): Mentor, Donor (non-anonymous confirmed gifts only), Door opener (referrals), Organiser, Hiring, Storyteller, Volunteer, Verified graduate. Worked out from activity on each request (`server/src/services/badges.service.js`); nothing is stored.
- **🧭 Mentor suggestions** on `/mentorship`: mentors scored by shared department, industry, skills, city, "what I want to learn" and being a few years ahead; mentors already asked, blocked or suspended are left out.
- **📆 Calendar subscription** (`/api/calendar.ics`): every event from the last 60 days on, one link for Google, Apple and Outlook calendars (offered on `/events`); calendar apps refresh it every few hours.
- **🗂 Applicant tools** on the job page (poster and admins): filter applicants by status, a private note per applicant (never shown to them), and a CSV of all applicants with formulas neutralised.
- **🛡 Content filter** (Admin → Reports): group posts, new groups, events and job posts are checked for insults (Turkish and English, with suffixes and look-alike letters) and spam signs (many links, link shorteners, spam words, all capitals). A flagged submission is not published: it waits in "Waiting for approval", where an admin approves (it is published as if just sent) or rejects (the author is told). Admins add their own words or turn the filter off; admins are never filtered.
- **⚡ Load test**: `scripts/load-test.mjs` (read-only, many virtual visitors, p50/p95/p99 per route) and `scripts/load-seed.cjs` (3,000 members, 800 jobs, 150 events into an empty scratch database). CI runs it against PostgreSQL on every deploy and reports the numbers as annotations (advisory). Indexes were added for the busiest lookups (applications per job/person, job lists, directory filters, RSVPs, group posts), and the big public lists (directory, jobs, companies, stories, newsletters, announcements, calendar) are served from a response cache (`server/src/middlewares/response-cache.js`): built once, kept compressed, answered with 304 when unchanged, and dropped the moment any write request comes in.
- **🛡️ Safety & Moderation**:
  - Members report profiles, jobs, events and conversations (reason + details; reports are confidential) and block other members. Blocking stops messages and mentorship requests in both directions; the blocked list is on `/profile`.
  - Admins get a notification for each new report and work through the **Reports** tab in `/admin` (`/admin?tab=reports`): dismiss, remove the content, or suspend the member. Repeat offenders are flagged by report count.
  - Suspended accounts are signed out everywhere and can't sign in (password or Google) until an admin lifts the suspension from the Users tab.
- **🔗 Share previews & search engines**:
  - Links shared on WhatsApp, LinkedIn, Slack, X etc. show a proper card: each job, event, announcement and profile page is served with its own title, description and Open Graph / Twitter tags (filled in server-side from the API by `client/seo.js`), plus a 1200×630 share image.
  - `/robots.txt` and `/sitemap.xml` (home, news, events, map, open jobs, upcoming events, announcements). Private pages are `noindex`; member profiles can be shared but are kept out of search engines (`noindex`, not in the sitemap). Missing jobs/events/announcements/profiles return a real 404.
- **📄 Paging**:
  - The directory, jobs, applications, announcements and admin tables show a page at a time with a "Show more" button (focus moves to the first new item).
  - List APIs (`/api/alumni`, `/api/jobs`, `/api/announcements`, `/api/applications`, `/api/users`) accept `?limit=` with `?page=` or `?offset=` (max 100) and then return a `pagination` block (`total`, `page`, `pages`, `hasMore`); without them they return the full list as before.
- **🩺 Monitoring**:
  - Server 5xx responses, crashes and JavaScript errors in visitors' browsers are recorded and grouped (one row per kind of error, with a counter, sample stack and browser). Admins get an in-app notification when a new kind appears or a resolved one comes back (at most once a day each).
  - **System** tab in `/admin`: server status (uptime, database, version, memory), errors in the last 24 hours, and the grouped list with "Mark resolved".
  - Uptime: `.github/workflows/uptime.yml` checks the health endpoint (including the database), both home page addresses and the HTTPS certificate every 10 minutes. If the site is down after three tries it opens a GitHub issue labelled `uptime` (GitHub emails the repository owner) and closes it automatically when the site is back.
- **🧾 Admin audit log**:
  - Every change an admin makes through the API (members, roles, directory records, announcements, jobs, applications, events, report decisions, suspensions) is recorded with who, what, when and from which IP, and kept for a year. Admins' personal actions as members are not logged.
  - The **Audit log** panel in `/admin` lists it newest first, with search and "Show older" paging (`GET /api/admin/audit?limit=&before=&q=`).
- **📊 Admin & Analytics Dashboard**:
  - Employment rate statistics, industry distribution charts, and user verification workflows.
- **📱 Installable app (PWA)**:
  - Add to home screen / install from the browser (manifest, app icons, shortcuts to Jobs, Messages and Events).
  - A service worker keeps the last copy of pages you have opened so they still load offline; other pages show an offline screen. API data and uploads are never cached. Requires HTTPS (works on https://alumnisphere.com.tr and the sslip.io host, not on the plain-IP address).
- **🌙 Theme Customization**:
  - Built-in Dark Mode and Light Mode support.

---

## 🛠️ Tech Stack

| Layer | Technology | Description |
| :--- | :--- | :--- |
| **Backend** | **Node.js** (Express / NestJS + TypeScript) | High-performance RESTful API with modular architecture and input validation. |
| **Database** | **PostgreSQL** | Robust relational database for managing structured alumni, career, and event data. |
| **Migrations** | **Native SQL Migrations** | Sürüm kontrollü, işlem güvenli (transactional) SQL migrasyonları (`schema_migrations`). |
| **Frontend** | **Next.js / React (TypeScript)** | Responsive, modern web interface with server-side rendering and Dark Mode support. |
| **Cache & Sessions** | **Redis** *(Optional / Recommended)* | High-speed caching for search results, session store, and rate limiting. |
| **Containerization** | **Docker & Docker Compose** | Reproducible multi-container development and production environments. |

---

<a id="brand-and-design"></a>
## 🎨 Brand & Design System

AlumniSphere's visual identity is described in [`brand.md`](./brand.md): a school-yearbook look with ivory paper (`#f6f3ec`), navy ink and actions (`#1c3557`), burgundy (`#8b2635`) and gold (`#8a6212`) accents, `Source Serif 4` headings with `Inter` body text (both self-hosted), and matching light/dark themes. The tokens live at the end of `client/public/site-chrome.css`.

- **Design System (`DESIGN.md`)**: [DESIGN.md](./DESIGN.md)
  - [Visual Direction](./DESIGN.md#1-visual-direction)
  - [Color Tokens](./DESIGN.md#2-color-tokens)
  - [Typography](./DESIGN.md#3-typography)
  - [Layout and Components](./DESIGN.md#4-layout-and-components)
- **Brand Kit (`brand.md`)**: [brand.md](./brand.md)
  - [Logo ve Ad Kullanımı](./brand.md#logo-ve-ad-kullanımı)
  - [Renk Sistemi](./brand.md#renk-sistemi)
  - [Tipografi](./brand.md#tipografi)
  - [Yerleşim, Şekil ve Hareket](./brand.md#yerleşim-şekil-ve-hareket)
- **CSS Implementation**: [`client/public/styles.css`](./client/public/styles.css)

---

## 🏛️ System Architecture

```mermaid
graph TD
    User([Web Client / Mobile Browser / API Client]) -->|HTTP / SPA Navigation :3000| Frontend[Frontend: Express Web Client & Static SPA\n:3000]
    Frontend -->|REST API Requests / JSON| Backend[Backend API: Node.js / Express\n:5001]
    User -.->|Direct API & SSR Navigation :5001| Backend

    subgraph Pipeline ["🛡️ Middleware Pipeline (:5001)"]
        Logger["Terminal Request Logger\nlogger.middleware.js\n&lt;time&gt; &lt;method&gt; &lt;route&gt; &lt;restype&gt; &lt;duration&gt;"]
        AuthMW["Auth & RBAC Middleware\nauth.middleware.js\n(Token, Roles, Ownership)"]
        Routers["Express Routers & Controllers\n(Users, Alumni, Jobs, Applications, Nested)"]
        Guardian404["404 Guardian\nReason Reporting & /404 Redirect"]
        Guardian5xx["5xx Guardian\nIncident Tracking & Error Classifier"]
        ErrorLog[("Error Log File\nlogs/error.logs (Status >= 400)")]
    end

    subgraph OutServices ["📤 Outbound Services"]
        MailSvc["📧 Mailing Service\n(SMTP / Transactional Email)"]
    end

    Backend --> Logger
    Logger --> AuthMW
    AuthMW --> Routers
    Routers -->|404 Unmapped Route| Guardian404
    Routers -->|5xx Server Error| Guardian5xx
    Routers -.->|Async Notifications| MailSvc
    Logger -.->|HTTP >= 400| ErrorLog
    Guardian5xx -.->|Persist Incident Trace| ErrorLog
    Guardian404 -->|Browser Redirect| NotFoundPage["Generic 404 View\n/404 & /not-found"]

    Routers -->|Connection Pool via pg| DB[(PostgreSQL Database\n:5432)]
    Routers -.->|In-Memory Resilient Fallback| RAMStore[(RAM Store: Users, Alumni, Jobs, Applications)]
```

---

<a id="layers--outbound-services"></a>
## 🧱 Application Layers & Outbound Services

AlumniSphere is structured into clearly separated architectural layers so presentation, request security, business logic, data persistence, and external integrations evolve independently.

```mermaid
flowchart TD
    L1["1. Presentation / View Layer\n(SPA Portals, SSR Views, Dynamic Role Nav)"] --> L2["2. Routing & Middleware Layer\n(Routes, Logger, Auth/RBAC, 404 & 5xx Guardians)"]
    L2 --> L3["3. Controller Layer\n(API & Web Controllers, Validation, Content Negotiation)"]
    L3 --> L4["4. Domain / Model & Persistence Layer\n(Models, PostgreSQL pg.Pool, Migrations, RAM Fallback)"]
    L3 -.-> L5["5. Outbound Services Layer (Out Services)\n(Mailing Service: Transactional & Notification Emails)"]
```

### 📚 Architectural Layers Summary

| Layer | Location | Responsibility |
| :--- | :--- | :--- |
| **1. Presentation / View Layer** | `client/public/`, `server/src/views/` | Delivers SPA dashboards, role-specific portals (`/profile`, `/student`, `/alumni-portal`, `/admin`), SSR views (`/homepage`, `/users`, `/announcements`, `/alumni`, `/404`), dynamic role navigation (`nav-role.js`), and Light/Dark themes (`DESIGN.md`). |
| **2. Routing & Middleware Layer** | `server/src/routes/`, `server/src/middlewares/` | Maps direct and nested URLs; executes cross-cutting concerns: request timing & error file logging (`logger.middleware.js`), Bearer token/RBAC/ownership checks (`auth.middleware.js`), 404 reason diagnosis (`guardian404.middleware.js`), and 5xx incident handling (`guardian5xx.middleware.js`). |
| **3. Controller Layer** | `server/src/controllers/` | Coordinates request parsing, input validation (e.g., job title max 120 chars, role validation), content negotiation (HTML vs JSON), model mutations, and triggers outbound services. |
| **4. Model & Data Access Layer** | `server/src/models/`, `server/src/db.js`, `server/migrations/`, `factories/`, `seeders/` | Encapsulates entity CRUD and relational queries (`users`, `alumni`, `announcements`, `job_postings`, `applications`), PostgreSQL `pg.Pool` connectivity, transactional SQL migrations, and resilient in-memory fallback. |
| **5. Outbound Services Layer (Out Services)** | External integrations (`Mailing`) | Decouples third-party and outbound side effects from core HTTP request/response flows so external delivery failures never block core API operations. |

---

### 📧 Outbound Service: Mailing

The **Mailing** outbound service handles transactional and notification emails triggered by platform events across the alumni network.

| Trigger Event | Source Endpoint | Recipient | Purpose |
| :--- | :--- | :--- | :--- |
| **Member Registration** | `POST /api/register` | New User (`users.email`) | Welcome email confirming account creation and assigned role (`STUDENT`, `ALUMNI`, `ADMIN`) |
| **Application Submitted** | `POST /api/applications` | Applicant (`applicant_email`) & Job Contact (`job_postings.contact_email`) | Confirms application receipt to candidate and notifies job poster / recruiter |
| **Application Status Update** | `PATCH /api/applications/:id` | Applicant (`applicant_email`) | Notifies candidate when status transitions (`REVIEWING`, `SHORTLISTED`, `ACCEPTED`, `REJECTED`) |
| **Urgent / Pinned Bulletin** | `POST /api/announcements` | Network Members | Broadcasts `URGENT` or pinned campus & career announcements |
| **Mentorship Request** | Directory / Student Portal | Alumni Mentor | Connects students with alumni who have `is_mentor = true` |

#### Environment Configuration (SMTP / Provider Contract)
Configure the outbound mailing transport via environment variables (compatible with SMTP servers, Nodemailer, Mailpit/MailHog for local testing, or transactional providers such as Resend / SendGrid / Postmark):

```env
MAIL_HOST=smtp.example.com
MAIL_PORT=587
MAIL_SECURE=false
MAIL_USER=noreply@alumni.edu
MAIL_PASS=your_smtp_password
MAIL_FROM="AlumniSphere <noreply@alumni.edu>"
```

- **Non-Blocking Dispatch**: Outbound emails are dispatched asynchronously after database persistence succeeds, ensuring SMTP latency does not slow down API responses.
- **Graceful Fallback**: When `MAIL_HOST` / credentials are not configured in local development, outbound email payloads can be logged safely without crashing the request pipeline.

---

## 🏗️ MVC (Model-View-Controller) Architecture

The Alumni Tracking System (AlumniSphere) is architected around the industry-standard **MVC (Model-View-Controller)** pattern. This architectural pattern strictly decouples data persistence and state management (Model), user interface and presentation (View), and routing, request dispatching, and business logic (Controller)—ensuring high maintainability, modularity, and testability.

### 🔄 MVC Components & Interaction Diagram

```mermaid
graph TD
    subgraph ViewLayer ["🖥️ VIEW (Presentation & UI Layer)"]
        HTML["client/public/index.html\n(SPA Dashboard, Modals, Metric Cards)"]
        CSS["client/public/styles.css\n(Glassmorphism, Dark/Light Mode Themes)"]
        ClientRender["client/public/app.js (Render Methods)\n(renderAlumniList, renderJobsList, renderStats)"]
        SSRUsers["server/src/views/user.view.js\n(User Management HTML Interface & CRUD Forms)"]
        SSRAnnouncements["server/src/views/announcement.view.js\n(Announcement Management Interface & CRUD)"]
        SSRAlumni["server/src/views/alumni.view.js\n(Alumni Profiles HTML Views & Directory)"]
        SSRNotFound["server/src/views/not-found.view.js\n(Generic 404 Error Page & Status Reporting)"]
        SSRSwagger["server/src/index.js: renderSwaggerUI()\n(Interactive OpenAPI / Swagger UI Interface)"]
        SSRHomepage["server/src/index.js: handleHomepage()\n(Standalone Landing & About View)"]
    end

    subgraph ControllerLayer ["⚙️ CONTROLLER & MIDDLEWARE (Routing, Business Logic & Guards)"]
        ServerCtrl["server/src/controllers/ (API & Web Handlers)\n- Users, Announcements, Alumni, Jobs, Applications\n- Nested Relational Controller\n- Stats, Health & Calculator Handlers"]
        Middlewares["server/src/middlewares/\n- Terminal Request Logger (HH.mm.ss format)\n- 404 Guardian (Reason analysis & web redirect)\n- 5xx Guardian (Exception handling & incident IDs)\n- Error Log Recorder (logs/error.logs)"]
        ClientServerCtrl["client/server.js\n- Static Asset File Server (express.static)\n- Swagger Reverse Redirect (/api/swagger)\n- SPA Fallback Route Controller (GET *)"]
        ClientEventCtrl["client/public/app.js (Event & API Handlers)\n- Dynamic Filter & Search Listeners\n- Modal & Theme State Handlers\n- Async Fetch API Dispatchers"]
    end

    subgraph ModelLayer ["🗄️ MODEL (Data & State Management)"]
        PG["PostgreSQL Database\n(pg.Pool Connection Pool)"]
        RAM_Users["In-Memory Users Store\n(inMemoryUsers Collection)"]
        RAM_Alumni["In-Memory Alumni Catalog\n(mockAlumni Collection)"]
        RAM_Jobs["In-Memory Jobs & Stats Store\n(mockJobs, Platform Metrics)"]
        ClientState["Client Reactive State\n(alumniData, activeTab, theme)"]
    end

    %% Interaction Lifecycle
    User([👤 End User / Web Browser]) -->|1. UI Interaction (Click, Input, Form Submit)| ViewLayer
    ViewLayer -->|2. Event Trigger / Async API Fetch Call| ControllerLayer
    ControllerLayer -->|3. Data Validation, Query & Mutation (CRUD)| ModelLayer
    ModelLayer -->|4. Data Result / State Update| ControllerLayer
    ControllerLayer -->|5. JSON Payload or Server-Rendered HTML| ViewLayer
    ViewLayer -->|6. DOM Re-render & Dynamic Notifications| User
```

---

### 📁 Directory, Folder & File Map (Directories, Folders & Files)

All directories, folders, and files across the repository are annotated with their designated role in the MVC architecture:

```text
Alumni/
├── client/                                  # 🖥️ [VIEW & CLIENT CONTROLLER] Frontend Client Service
│   ├── public/                              # 🎨 [VIEW] Client Presentation & Static Assets
│   │   ├── index.html                       # 📄 [VIEW] Main Single Page Application (SPA) HTML Layout
│   │   ├── register.html                    # 📝 [VIEW] Member Registration Page (54 Academic Departments & Role Selector)
│   │   ├── login.html                       # 🔑 [VIEW] Member Sign-In, Active Session Card & Demo Account Switcher
│   │   ├── admin.html                       # 🛠️ [VIEW] Admin Panel Console (5-Entity CRUD & Audit Log)
│   │   ├── profile.html                     # 👤 [VIEW] Personal Profile & Account Settings Page
│   │   ├── student.html                     # 🎓 [VIEW] Student Portal (My Applications, Quick Apply, Mentors)
│   │   ├── alumni-portal.html               # 💼 [VIEW] Alumni Portal (1:1 Graduate Profile, Mentorship & Job Postings)
│   │   ├── nav-role.js                      # 🧭 [CONTROLLER] Dynamic Role-Based Navigation Helper (GUEST, STUDENT, ALUMNI, ADMIN)
│   │   ├── styles.css                       # 🎨 [VIEW] Design System Tokens, Dark/Light Themes
│   │   └── app.js                           # ⚙️ [CONTROLLER & VIEW RENDERER] Client Logic, Auth Session & DOM Renderer
│   ├── server.js                            # ⚙️ [CONTROLLER] Frontend Web Server & Reverse Router (Port 3000)
│   ├── Dockerfile                           # 🐳 [INFRA] Frontend Container Definition (Node.js 18-alpine)
│   ├── package.json                         # 📦 [CONFIG] Frontend Dependencies (express) & Scripts
│   └── package-lock.json                    # 🔒 [CONFIG] Dependency Lockfile
├── server/                                  # ⚙️ [CONTROLLER & MODEL] Backend API & Data Service
│   ├── migrations/                          # 🗄️ [DB MIGRATIONS] Sürüm Kontrollü Native SQL Migrasyonları (UP & DOWN)
│   │   ├── 001_create_users_table.sql       # Users Tablosu DDL & Rollback
│   │   ├── 002_create_announcements_table.sql # Announcements Tablosu DDL & Rollback
│   │   ├── 003_create_alumni_table.sql      # Alumni Tablosu DDL & Rollback
│   │   ├── 004_seed_initial_data.sql        # Başlangıç Tohum (Seed) Verileri & Rollback
│   │   ├── 005_create_job_postings_table.sql # Job Postings Tablosu DDL & Rollback
│   │   └── 006_create_applications_table.sql # Applications Tablosu DDL & Rollback
│   ├── src/                                 # 📂 [CONTROLLER, MODEL & SSR VIEW] Backend Source Code
│   │   ├── db.js                            # 🗄️ [MODEL & DB] Centralized PostgreSQL Connection, Auto-DDL & Seeding
│   │   ├── db/                              # 🗄️ [DB TOOLS] Veritabanı Araçları, Migrasyon ve Tohumlama
│   │   │   ├── generate.js                  # 🛠️ [TOOL] DDL Generator
│   │   │   ├── migrate.js                   # 🔄 [RUNNER] Native SQL Migration Runner (up, down, status, reset)
│   │   │   └── seed.js                      # 🌱 [RUNNER] Database Seeding CLI Runner (clean, custom counts)
│   │   ├── factories/                       # 🏭 [FACTORIES] Nesne Yönelimli Model Fabrikaları (Mock Data)
│   │   │   ├── base.factory.js              # 🏭 BaseFactory (.make, .create, .state, sequence, random)
│   │   │   ├── user.factory.js              # 👤 UserFactory (admin, alumni, student traits)
│   │   │   ├── announcement.factory.js      # 📢 AnnouncementFactory (pinned, urgent, event, career traits)
│   │   │   ├── alumni.factory.js            # 🎓 AlumniFactory (mentor, company, gradYear traits)
│   │   │   ├── job-posting.factory.js       # 💼 JobPostingFactory (internship, fullTime, remote traits)
│   │   │   ├── application.factory.js       # 📄 ApplicationFactory (pending, reviewing, accepted traits)
│   │   │   └── index.js                     # 🏭 Barrel Export for Factories
│   │   ├── seeders/                         # 🌱 [SEEDERS] Veritabanı Tohumlayıcılar Katmanı
│   │   │   ├── user.seeder.js               # 👤 UserSeeder (Core + Factory Users)
│   │   │   ├── announcement.seeder.js       # 📢 AnnouncementSeeder (Core + Factory Announcements)
│   │   │   ├── alumni.seeder.js             # 🎓 AlumniSeeder (Core + Factory Alumni)
│   │   │   ├── job-posting.seeder.js        # 💼 JobPostingSeeder (Core + Factory Jobs)
│   │   │   ├── application.seeder.js        # 📄 ApplicationSeeder (Core + Factory Applications)
│   │   │   ├── database.seeder.js           # 🌱 DatabaseSeeder (Master Coordinator)
│   │   │   └── index.js                     # 🌱 Barrel Export for Seeders
│   │   ├── controllers/                     # ⚙️ [CONTROLLER] Application Controllers Layer
│   │   │   ├── index.js                     # ⚙️ [CONTROLLER] Barrel Export for Controllers
│   │   │   ├── user.controller.js           # ⚙️ [CONTROLLER] Web User Controller (Full CRUD with View)
│   │   │   ├── api-user.controller.js       # ⚙️ [CONTROLLER] Pure JSON REST API User Controller
│   │   │   ├── announcement.controller.js   # ⚙️ [CONTROLLER] Web Announcement Controller (Full CRUD with View)
│   │   │   ├── api-announcement.controller.js # ⚙️ [CONTROLLER] Pure JSON REST API Announcement Controller
│   │   │   ├── alumni.controller.js         # ⚙️ [CONTROLLER] Web Alumni Controller (Full CRUD with View)
│   │   │   ├── api-alumni.controller.js     # ⚙️ [CONTROLLER] Pure JSON REST API Alumni Controller
│   │   │   ├── api-job.controller.js        # ⚙️ [CONTROLLER] Pure JSON REST API Job Posting Controller
│   │   │   ├── api-application.controller.js # ⚙️ [CONTROLLER] Pure JSON REST API Application Controller
│   │   │   └── nested.controller.js         # 🪢 [CONTROLLER] Nested Relational Controller (Users, Alumni, Jobs, Applications)
│   │   ├── middlewares/                     # 🛡️ [MIDDLEWARE] Express Request Middlewares & Error Guardians
│   │   │   ├── index.js                     # 🛡️ Barrel Export for Middlewares
│   │   │   ├── auth.middleware.js           # 🔐 Auth Middleware, Token Issuance/Revocation, RBAC & Ownership Guards
│   │   │   ├── logger.middleware.js         # ⏱️ Terminal Request Logger (<time> <method> <route> <restype> <duration>) & Error Log Writer
│   │   │   ├── guardian404.middleware.js    # 🧭 404 Guardian Middleware (Descriptive Reason Reporting, JSON API & /404 Redirect)
│   │   │   └── guardian5xx.middleware.js    # 🚨 5xx Guardian Middleware (Exception Classification, Incident IDs & Diagnostics)
│   │   ├── models/                          # 🗄️ [MODEL] Data Models & Repository Layer
│   │   │   ├── index.js                     # 🗄️ [MODEL] Barrel Export for Models
│   │   │   ├── user.model.js                # 🗄️ [MODEL] Persistent PostgreSQL User Model with In-Memory Fallback
│   │   │   ├── announcement.model.js        # 🗄️ [MODEL] Persistent PostgreSQL Announcement Model with In-Memory Fallback
│   │   │   ├── alumni.model.js              # 🗄️ [MODEL] Persistent PostgreSQL Alumni Model with In-Memory Fallback
│   │   │   ├── job-posting.model.js         # 🗄️ [MODEL] Persistent PostgreSQL Job Posting Model with In-Memory Fallback (Max 120 Title Validation)
│   │   │   └── application.model.js         # 🗄️ [MODEL] Persistent PostgreSQL Application Model with In-Memory Fallback
│   │   ├── routes/                          # 🚦 [ROUTER] Application Routes Layer
│   │   │   ├── index.js                     # 🚦 [ROUTER] Barrel Export & Composite Router
│   │   │   ├── user.routes.js               # 🚦 [ROUTER] Web User Routes (/users -> UserController)
│   │   │   ├── api-user.routes.js           # 🚦 [ROUTER] REST API User Routes (/api/users -> ApiUserController)
│   │   │   ├── announcement.routes.js       # 🚦 [ROUTER] Web Announcement Routes (/announcements -> AnnouncementController)
│   │   │   ├── api-announcement.routes.js   # 🚦 [ROUTER] REST API Announcement Routes (/api/announcements -> ApiAnnouncementController)
│   │   │   ├── alumni.routes.js             # 🚦 [ROUTER] Web Alumni Routes (/alumni -> AlumniController)
│   │   │   ├── api-alumni.routes.js         # 🚦 [ROUTER] REST API Alumni Routes (/api/alumni -> ApiAlumniController)
│   │   │   ├── api-job.routes.js            # 🚦 [ROUTER] REST API Direct Job Routes (/api/jobs -> ApiJobController)
│   │   │   ├── api-application.routes.js    # 🚦 [ROUTER] REST API Direct Application Routes (/api/applications -> ApiApplicationController)
│   │   │   └── nested.routes.js             # 🪢 [ROUTER] Nested Relational Routes (/api/users/:userId/..., /api/jobs/:jobId/..., /api/applications/:applicationId/...)
│   │   ├── views/                           # 🎨 [VIEW] Server-Side Rendered Presentation Layer
│   │   │   ├── index.js                     # 🎨 [VIEW] Barrel Export for Views
│   │   │   ├── homepage.view.js             # 🎨 [VIEW] Editorial AlumniSphere Homepage HTML View (DESIGN.md v2.0.0)
│   │   │   ├── user.view.js                 # 🎨 [VIEW] User Management Dashboard HTML View (Full CRUD)
│   │   │   ├── announcement.view.js         # 🎨 [VIEW] Announcement Management Interface HTML View (Full CRUD)
│   │   │   ├── alumni.view.js               # 🎨 [VIEW] Alumni Profiles Directory HTML View (Full CRUD)
│   │   │   └── not-found.view.js            # 🎨 [VIEW] Generic 404 Not Found Page HTML View (DESIGN.md v2.0.0)
│   │   └── index.js                         # 🧠 [ROUTER & CORE SERVER] Primary API Server (Port 5001)
│   ├── Dockerfile                           # 🐳 [INFRA] Backend API Container Definition
│   ├── package.json                         # 📦 [CONFIG] Backend Dependencies, Migrations & Seed Scripts
│   └── package-lock.json                    # 🔒 [CONFIG] Dependency Lockfile
├── logs/                                    # 📋 [LOGS & OBSERVABILITY] Application Log Storage
│   └── error.logs                           # ⚠️ [LOGS] HTTP Error Logs (Status >= 400 with Timestamp, Route, Status, Duration)
├── scripts/                                 # 🧪 [TEST & AUTOMATION] Test and Automation Scripts
│   └── test-forgetting.sh                   # 🧪 [TEST] Docker Compose Persistence "The Forgetting Test" Script
├── postman/                                 # 🧪 [TEST & DOCS] API Testing Collections & Environments
│   ├── collections/                         # API Request Blueprints (CRUD test scenarios)
│   └── globals/                             # Postman Global Workspace Variables
├── DESIGN.md                                # 📐 [DOCS & DESIGN] AlumniSphere Design System (awesome-design-md spec)
├── brand.md                                 # 🎨 [DOCS & BRAND] AlumniSphere Brand Identity, Color Palette & Design Tokens
├── ddd.md                                   # 🗄️ [DOCS & SCHEMA] Data Definition Document (Veritabanı Tablo ve Şema Tanımları)
├── homepage.js                              # 📄 [CONTROLLER & SSR VIEW] Standalone Lightweight Server Script (Port 3000)
├── docker-compose.yml                       # 🐳 [INFRA] Multi-Container Orchestration (db, server, client)
├── package.json                             # 📦 [CONFIG] Root Workspace Automation Scripts
├── .env / .env.example / .example.env        # ⚙️ [CONFIG] Environment Variables (Git-ignored .env, Templates: .env.example, .example.env)
└── README.md                                # 📖 [DOCS] Architecture, MVC Blueprint & API Documentation
```

---

### 📊 MVC Role & Responsibility Matrix

| Directory / Folder / File | MVC Role | Layer | Responsibility & Scope |
| :--- | :--- | :--- | :--- |
| `server/src/models/user.model.js` | **Model (M)** | Backend | Standalone in-memory & PostgreSQL User entity repository with full CRUD operations (`create`, `findAll`, `findById`, `findByEmail`, `update`, `patch`, `delete`, `count`, `reset`). |
| `server/src/models/announcement.model.js` | **Model (M)** | Backend | Standalone in-memory & PostgreSQL Announcement repository with full CRUD operations, author/user associations (`findByUserId`), priority tags, categories, and seed bulletins. |
| `server/src/models/alumni.model.js` | **Model (M)** | Backend | Standalone in-memory & PostgreSQL Alumni repository with full CRUD operations, user link (`userId`, `findByUserId`), industry/skills filtering, and mentor flags. |
| `server/src/models/job-posting.model.js` | **Model (M)** | Backend | Standalone in-memory & PostgreSQL Job Posting repository with full CRUD operations, relational links (`userId`, `alumniId`, `findByUserId`, `findByAlumniId`). |
| `server/src/models/application.model.js` | **Model (M)** | Backend | Standalone in-memory & PostgreSQL Application repository with full CRUD operations, relational links (`jobId`, `userId`, `findByUserId`, `findByJobId`). |
| `server/src/views/user.view.js` | **View (V)** | Backend | Dedicated server-side HTML view layer (`renderUsersList`, `renderUserDetails`, `renderCreateForm`, `renderEditForm`, `escapeHtml`); renders user management dashboard and forms. |
| `server/src/views/announcement.view.js` | **View (V)** | Backend | Dedicated server-side HTML view layer (`renderAnnouncementsList`, `renderAnnouncementDetails`, `renderCreateForm`, `renderEditForm`, `escapeHtml`); renders interactive announcement interface, metrics bar, and publication forms. |
| `server/src/views/alumni.view.js` | **View (V)** | Backend | Dedicated server-side HTML view layer (`renderAlumniList`, `renderAlumniDetails`, `renderCreateForm`, `renderEditForm`, `escapeHtml`); renders alumni profiles directory and profile registration/update views. |
| `server/src/views/homepage.view.js` | **View (V)** | Backend | Editorial SSR homepage (`renderHomepage`) aligned with `DESIGN.md` & `brand.md`; renders spotlight mentor, ruled network metrics, people index, and dispatches. |
| `server/src/views/not-found.view.js` | **View (V)** | Backend | Dedicated server-side HTML view layer (`renderNotFoundPage`, `escapeHtml`); renders editorial generic 404 error page aligned with `DESIGN.md` with route context, reason, and quick navigation links. |
| `server/src/views/index.js` | **View (V)** | Backend | Barrel export for backend presentation views (`UserView`, `AnnouncementView`, `AlumniView`, `NotFoundView`, `HomepageView`). |
| `server/src/middlewares/logger.middleware.js` | **Middleware / Controller (C)** | Backend | Request lifecycle logging middleware; writes `<time> <method> <route> <restype> <duration>` to stdout and appends client/server errors (`status >= 400`) to `logs/error.logs`. |
| `server/src/middlewares/guardian404.middleware.js` | **Middleware / Controller (C)** | Backend | 404 Guardian; catches unhandled routes, diagnoses cause (missing ID, unsupported HTTP verb, unrecognized path), redirects browsers to `/404`, and returns JSON for API clients. |
| `server/src/middlewares/guardian5xx.middleware.js` | **Middleware / Controller (C)** | Backend | 5xx Guardian; centralized Express error handler classifying 503 (DB down), 504 (timeout), 502 (bad gateway), 400 (malformed JSON), generating incident tracking IDs (`inc-xxxx`), and persisting stack traces. |
| `server/src/middlewares/index.js` | **Middleware / Controller (C)** | Backend | Barrel export for middlewares (`loggerMiddleware`, `guardian404Middleware`, `guardian5xxMiddleware`, `handle404Page`). |
| `logs/error.logs` | **Infrastructure (Infra)** | Root | Persistent append-only error tracking log file capturing timestamps, HTTP methods, routes, error status codes, and durations. |
| `server/src/controllers/api-user.controller.js` | **Controller (C)** | Backend | Pure JSON RESTful API controller; handles User API CRUD workflows (`getAll`, `getById`, `create`, `update`, `patch`, `delete`, `count`) with standard HTTP status codes. |
| `server/src/controllers/api-announcement.controller.js` | **Controller (C)** | Backend | Pure JSON RESTful API controller; handles Announcement API CRUD workflows (`getAll`, `getById`, `create`, `update`, `patch`, `delete`, `count`). |
| `server/src/controllers/api-alumni.controller.js` | **Controller (C)** | Backend | Pure JSON RESTful API controller; handles Alumni API CRUD workflows (`getAll`, `getById`, `create`, `update`, `patch`, `delete`, `count`). |
| `server/src/controllers/api-job.controller.js` | **Controller (C)** | Backend | Pure JSON RESTful API controller; handles Direct Job Posting API CRUD workflows (`getAll`, `getById`, `create`, `update`, `patch`, `delete`, `count`). |
| `server/src/controllers/api-application.controller.js` | **Controller (C)** | Backend | Pure JSON RESTful API controller; handles Direct Application API CRUD workflows (`getAll`, `getById`, `create`, `update`, `patch`, `delete`, `count`). |
| `server/src/controllers/nested.controller.js` | **Controller (C)** | Backend | Pure JSON RESTful Nested Relational controller; handles parent-child associations (`/api/users/:userId/announcements`, `/api/users/:userId/alumni`, `/api/users/:userId/jobs`, `/api/users/:userId/applications`, `/api/alumni/:alumniId/user`, `/api/alumni/:alumniId/jobs`, `/api/jobs/:jobId/user`, `/api/jobs/:jobId/alumni`, `/api/jobs/:jobId/applications`, `/api/applications/:applicationId/user`, `/api/applications/:applicationId/job`). |
| `server/src/controllers/user.controller.js` | **Controller (C)** | Backend | Web controller; coordinates between `UserModel` (Data) and `UserView` (Presentation), managing full CRUD web workflows (`index`, `show`, `new`, `create`, `edit`, `update`, `delete`). |
| `server/src/controllers/announcement.controller.js` | **Controller (C)** | Backend | Web controller; coordinates between `AnnouncementModel` (Data) and `AnnouncementView` (Presentation), managing full CRUD web workflows (`index`, `show`, `new`, `create`, `edit`, `update`, `delete`). |
| `server/src/routes/api-user.routes.js` | **Router (C/R)** | Backend | Dispatches JSON REST API requests (`/api/users`, `/api/users/count`, `/api/user/:id`, `/api/users/:id`) to `ApiUserController`. |
| `server/src/routes/api-announcement.routes.js` | **Router (C/R)** | Backend | Dispatches JSON REST API requests (`/api/announcements`, `/api/announcements/count`, `/api/announcement/:id`) to `ApiAnnouncementController`. |
| `server/src/routes/api-alumni.routes.js` | **Router (C/R)** | Backend | Dispatches JSON REST API requests (`/api/alumni`, `/api/alumni/count`, `/api/alumni/:id`) to `ApiAlumniController`. |
| `server/src/routes/api-job.routes.js` | **Router (C/R)** | Backend | Dispatches JSON REST API requests (`/api/jobs`, `/api/jobs/count`, `/api/jobs/:id`) to `ApiJobController`. |
| `server/src/routes/api-application.routes.js` | **Router (C/R)** | Backend | Dispatches JSON REST API requests (`/api/applications`, `/api/applications/count`, `/api/applications/:id`) to `ApiApplicationController`. |
| `server/src/routes/nested.routes.js` | **Router (C/R)** | Backend | Dispatches relational nested REST API requests (`/api/users/:userId/...`, `/api/alumni/:alumniId/...`, `/api/jobs/:jobId/...`, `/api/applications/:applicationId/...`) to `NestedController`. |
| `server/src/routes/user.routes.js` | **Router (C/R)** | Backend | Defines the full CRUD web routes (`/users`, `/users/new`, `/users/:id`, `/users/:id/edit`) mapped to `UserController`. |
| `server/src/routes/announcement.routes.js` | **Router (C/R)** | Backend | Defines the full CRUD web routes (`/announcements`, `/announcements/new`, `/announcements/:id`, `/announcements/:id/edit`) mapped to `AnnouncementController`. |
| `server/src/routes/index.js` | **Router (C/R)** | Backend | Central barrel router mounting user, announcement, alumni, job, application, and nested relational route modules. |
| `server/src/index.js` (Data Entities) | **Model (M)** | Backend | PostgreSQL connection pool (`pg.Pool`), in-memory catalogs (`mockAlumni`, `mockJobs`), and metric calculation aggregators. |
| `client/public/app.js` (State Variables) | **Model (M)** | Frontend | Client-side reactive state model (`alumniData`, `activeTab`, `alumni_theme`, modal form states). |
| `client/public/index.html` | **View (V)** | Frontend | Primary user interface template: Navbar, live status pills, hero section, statistics counter cards, search/filter bars, tab views, modal dialogues, and toast notifications. |
| `client/public/styles.css` | **View (V)** | Frontend | Visual styling system: CSS variable design tokens for Dark/Light modes, glassmorphism backdrop blurs, responsive CSS Grid layouts, and animations. |
| `client/public/app.js` (Render Methods) | **View (V)** | Frontend | Dynamic DOM rendering logic: `renderAlumniList()`, `renderJobsList()`, `renderStats()`, `showNotification()`, `openModal()`, `closeModal()`. |
| `server/src/index.js` (SSR Templates) | **View (V)** | Backend | Server-side rendered HTML templates: `renderSwaggerUI()` (Swagger UI view), `handleHomepage()`, `handleSum()`. |
| `server/src/index.js` (Server & Mounting) | **Controller (C)** | Backend | Central application entry point; initializes Express, middleware, mounts routes, serves OpenAPI specification, and handles errors. |
| `client/server.js` | **Controller (C)** | Frontend | Express web server; static file delivery (`express.static`), health monitoring (`/api/health`), documentation redirection (`/api/swagger`), and SPA fallback routing (`GET *`). |
| `client/public/app.js` (Event & Fetch) | **Controller (C)** | Frontend | Event interception (`keyup`, `change`, `submit`, `click`), form input validation, and asynchronous backend communication via `fetch()`. |
| `homepage.js` | **Controller & SSR View** | Root | Standalone server script (`npm run homepage`) serving `/homepage`, `/api/users`, and `/api/health` endpoints with embedded HTML views. |
| `docker-compose.yml` | **Infrastructure (Infra)** | DevOps | Orchestrates Model (PostgreSQL), Controller (Node.js API), and View (Frontend Client) in isolated container networks. |

---

### 🧠 In-Depth Layer Breakdown

#### 1. Model (M) - Data, Entities & State Management
The Model layer oversees business entities, validation rules, data stores, and persistence mechanisms:
- **Database Persistence (PostgreSQL Connection Pool)**:
  - Managed via `pg.Pool` inside `server/src/index.js`.
  - Maps relational entities; defines relationships between `USERS`, `ALUMNI_PROFILES`, `CAREER_HISTORIES`, and `JOB_POSTINGS`.
- **Resilient In-Memory Data Models (RAM Store)**:
  - Ensures continuous availability during testing or before the database container is initialized:
    - **User Model (`server/src/models/user.model.js`)**: Encapsulates all User CRUD operations (`create`, `findAll`, `findById`, `findByEmail`, `update`, `patch`, `delete`, `count`, `reset`, `clear`), automatic ID sequencing, validation, role constraints, and ISO timestamps.
    - **Alumni Model (`mockAlumni`)**: Graduation year, company, role, industry, technical skills array (`skills`), avatar, bio, and mentorship status (`isMentor`).
    - **Job Model (`mockJobs`)**: Opportunity title, company, location, employment type, poster, and application deadline.
- **Client-Side Reactive State (Client State)**:
  - `client/public/app.js` holds active filtering state, `alumniData` cache, current tab selection, and user theme preferences in `localStorage`.

#### 2. View (V) - Presentation & User Interface Layer
The View layer delivers an interactive, modern, and accessible user experience:
- **Single Page Application (SPA) Views**:
  - `client/public/index.html`: Structured with semantic HTML5 elements. Features live architecture status pills (API, PostgreSQL, Docker), responsive hero section, multi-criteria filters, tab navigation, and registration modals.
  - `client/public/styles.css`: Crafted with CSS Custom Properties, sleek glassmorphism effects, Dark / Light mode color schemes, and micro-animations.
- **Client-Side Dynamic DOM Rendering**:
  - `client/public/app.js`: Consumes API JSON payloads and dynamically generates DOM nodes using `renderAlumniList()`, `renderJobsList()`, and `renderStats()`.
- **Server-Side Rendered (SSR) Views**:
  - `server/src/views/user.view.js`: Dedicated server-side HTML view layer for `/users` and browser `/api/users` featuring inline edit (`✏️ Edit` via PUT/PATCH) and delete (`🗑️ Delete` via DELETE) controls, live alert notices, and a user registration form.
  - `server/src/views/announcement.view.js`: Interactive bulletin board with priority badges, status filters, and publication forms.
  - `server/src/views/alumni.view.js`: Alumni profiles directory, graduate cards, and search filters.
  - `server/src/views/not-found.view.js`: Responsive Generic 404 error page (`renderNotFoundPage`) with animated badge, route/method context, explanatory failure reason, and quick return links.
  - `renderSwaggerUI()`: Embedded Swagger UI client presenting the OpenAPI 3.0 specification (`/api/swagger`).
  - `handleHomepage()` & `handleSum()`: Dedicated server-rendered HTML presentation pages.

#### 3. Controller (C) - Routing, Business Logic & Request Dispatching
The Controller layer handles client requests, enforces input validation, mutates or queries Models, and formats output views:
- **Dedicated User Controllers (`server/src/controllers/`)**:
  - **`ApiUserController` (`server/src/controllers/api-user.controller.js`)**:
    - `getAll`: Retrieves all users in JSON, supporting query filters (`role`, `department`, `search`).
    - `getById`: Returns a single user by ID as JSON (`200 OK`) or `404 Not Found`.
    - `create`: Validates payload (`name`, `email`), delegates to `UserModel.create()`, and returns `201 Created` with the new user object.
    - `update`: Handles full updates (`PUT`) and partial updates (`PATCH`), returning updated user JSON.
    - `delete`: Deletes a user by ID and returns remaining user count.
    - `count`: Quick endpoint returning current user count.
  - **`UserController` (`server/src/controllers/user.controller.js`)**:
    - `index`: Renders the full interactive HTML management dashboard (`renderUsersPage`).
    - `show`: Displays single user details page.
    - `create`: Processes HTML form submissions (`POST /users`), re-rendering with alerts.
    - `update`: Handles web updates via modal prompts or PUT/PATCH requests.
    - `delete`: Handles web deletion via inline action buttons.
- **Dedicated Announcement & Alumni Controllers**:
  - `ApiAnnouncementController` & `AnnouncementController`: Full CRUD for university and career bulletins.
  - `ApiAlumniController` & `AlumniController`: Alumni profiles, mentor status, graduation search.
- **Dedicated Job & Application Controllers**:
  - `ApiJobController` (`server/src/controllers/api-job.controller.js`): Job posting CRUD, enforcing title length limit (≤ 120 chars) and company name validation.
  - `ApiApplicationController` (`server/src/controllers/api-application.controller.js`): Job application lifecycle management, resume links, and status transitions.
  - `NestedController` (`server/src/controllers/nested.controller.js`): Relational nested endpoints linking users, alumni, jobs, and applications.
- **Frontend Web Server Controller (`client/server.js`)**:
  - Serves static assets via `express.static`, redirects documentation traffic to the API server, and forwards unknown routes to `index.html` for client-side routing.
- **Client Event Controllers (`client/public/app.js`)**:
  - Attaches event listeners (`keyup`, `change`, `submit`, `click`) to trigger filter recalculations, modal toggles, theme switching, and asynchronous `fetch()` API calls.

#### 4. Middleware & Guardian Layer (Cross-Cutting Concerns & Resiliency)
The Middleware layer intercepts requests and responses to provide observability, security, and graceful error handling:
- **Terminal Request Logger (`server/src/middlewares/logger.middleware.js`)**:
  - Intercepts every incoming HTTP transaction and measures round-trip duration using high-precision process timers (`process.hrtime.bigint()`).
  - Emits formatted log output on the terminal: `<time> <method> <route> <restype> <duration>` (e.g. `10.20.30 POST /user 201 18ms`).
  - Automatically identifies error responses (status codes ≥ 400) and persists them to `logs/error.logs`.
- **404 Guardian Middleware (`server/src/middlewares/guardian404.middleware.js`)**:
  - Catches unmatched routes and diagnoses the root cause of the 404 (e.g. unrecognized path, unsupported HTTP method, missing sub-resource ID).
  - Web browser requests are redirected to `/404?route=...&reason=...` to display the generic 404 page.
  - REST API clients receive structured JSON with error classification, reason, and documentation links.
- **5xx Guardian Middleware (`server/src/middlewares/guardian5xx.middleware.js`)**:
  - Express global 4-parameter error handler `(err, req, res, next)`.
  - Classifies server exceptions: 503 for PostgreSQL connection failures/pool exhaustion, 504 for network/gateway timeouts, 502 for bad gateway, 400 for malformed JSON bodies, and 500 for general exceptions.
  - Generates unique incident IDs (`inc-xxxx-xxxx`) to correlate production logs with user reports without leaking raw stack traces.
- **Persistent Error Log Storage (`logs/error.logs`)**:
  - Non-blocking append-only error log file created automatically upon the first error occurrence.

---

### 🔁 End-to-End MVC Request Lifecycle Examples

#### Scenario 1: Alumni Search & Filter Flow
1. **View**: User types `"Google"` into the search bar or selects `"Computer Engineering"` from the department dropdown.
2. **Client Controller (`app.js`)**: Captures the `keyup` or `change` event and dispatches an asynchronous `GET /api/alumni?search=google&department=...` request.
3. **Backend Controller (`server/src/index.js`)**: Intercepts the route and extracts query parameters from `req.query`.
4. **Model (`mockAlumni` / PostgreSQL)**: Filters records based on query parameters and returns the matched entities.
5. **Backend Controller**: Formats the filtered records as JSON and responds with HTTP status 200.
6. **Client Controller / View (`app.js`)**: Receives the JSON response, passes it to `renderAlumniList()`, and injects dynamically formatted HTML cards into `#alumniGrid`.

#### Scenario 2: In-Memory User Creation & Mutation (CRUD Flow)
1. **View (`renderUsersPage`)**: User completes the form (Name, Email, Role, Department) and clicks "Save & Submit".
2. **Controller (`handleCreateUser`)**: Receives the `POST /api/users` request and validates `name` and `email` fields.
3. **Model (`inMemoryUsers`)**: Constructs a new user record and prepends it to the in-memory array.
4. **Controller -> View**: Based on request headers, returns a JSON object (for asynchronous SPA calls) or re-renders the HTML table with a green success banner (`alert-success`).

---

## 🗄️ Database Schema Concept (PostgreSQL)

```mermaid
erDiagram
    USERS ||--o{ ALUMNI_PROFILES : has
    USERS {
        uuid id PK
        string email
        string password_hash
        string role "ADMIN | ALUMNI | STUDENT"
        boolean is_verified
        timestamp created_at
    }

    ALUMNI_PROFILES ||--o{ CAREER_HISTORIES : tracks
    ALUMNI_PROFILES {
        uuid id PK
        uuid user_id FK
        string first_name
        string last_name
        string graduation_year
        string department
        string current_company
        string current_role
        string linkedin_url
        text bio
    }

    CAREER_HISTORIES {
        uuid id PK
        uuid profile_id FK
        string company_name
        string position
        date start_date
        date end_date
        boolean is_current
    }

    USERS ||--o{ JOB_POSTINGS : posts
    JOB_POSTINGS {
        uuid id PK
        uuid posted_by FK
        string title
        string company
        string location
        text description
        timestamp deadline
    }
```

---

## 🐳 Docker Setup & Quick Start

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (includes Docker Engine & Docker Compose)

### 1. Clone & Configure Environment
```bash
git clone https://github.com/your-username/Alumni.git
cd Alumni
cp .env.example .env
```

### 2. Run with Docker Compose
Start the backend, frontend, and PostgreSQL database with a single command:

```bash
docker compose up --build
```

### 3. Service Endpoints
- **Frontend App**: [http://localhost:3000](http://localhost:3000)
- **Backend API**: [http://localhost:5001/api](http://localhost:5001/api)
- **Swagger API Documentation**: [http://localhost:5001/api/swagger](http://localhost:5001/api/swagger)
- **User Management Interface**: [http://localhost:5001/api/users](http://localhost:5001/api/users)
- **System Health Check**: [http://localhost:5001/api/health](http://localhost:5001/api/health)
- **PostgreSQL Database**: `localhost:5432`

### 4. Production (Live)
The app runs on a DigitalOcean Droplet and is publicly available at:

- **Web App**: [http://143.198.77.124](http://143.198.77.124)
- **Server Homepage**: [http://143.198.77.124/homepage](http://143.198.77.124/homepage)
- **Swagger API Documentation**: [http://143.198.77.124/api/swagger](http://143.198.77.124/api/swagger)
- **System Health Check**: [http://143.198.77.124/api/health](http://143.198.77.124/api/health)

#### CI/CD pipeline

```
push to main ─▶ CI ─────────────────────────────────────────────▶ Release ─▶ Smoke test ─▶ live
               ├ static checks (JS syntax, JSON, workflow lint)    │            │
               ├ API tests · in-memory store                       │ unhealthy  │ failing
               ├ API tests · PostgreSQL 16                         ▼            ▼
               ├ browser tests (headless Chrome)                 automatic rollback to the
               └ Docker images build                             previous release
```

- **CI** ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) runs on every pull request and as the first stage of every deploy. Nothing is released unless every job passes.
- **Release** ([`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)): over SSH, fast-forwards the Droplet checkout, rebuilds the `server` and `client` containers (the database and its volume are untouched) and waits until `/api/health` reports the new commit with the database connected. If it doesn't, the previous commit is restored automatically.
- **Smoke test**: 8 checks against the public site on both addresses (health, home, news, events, public APIs, manifest). A failure also rolls back.
- The run page shows a summary of what is live; the deployment appears under the repository's **production** environment. Manual run: **Actions → Deploy → Run workflow**. Changes to Markdown files only don't trigger a deploy.

### 5. Tests & Maintenance

```bash
cd server
npm test                                   # API tests on the in-memory store
TEST_DATABASE_URL=postgres://… npm test    # the same tests against a scratch PostgreSQL database
npm run db:cleanup-demo                    # list leftover demo/seed rows (dry run)
npm run db:cleanup-demo -- --apply         # remove them in one transaction
```

Browser (end-to-end) tests, from the repository root (needs Node 22+ and Google Chrome; ports 3000 and 5001 must be free):

```bash
npm run test:e2e                           # set CHROME_PATH if Chrome is not in a standard location
```

They start the API (in-memory store, no real email) and the web client, then drive headless Chrome through the main flows: language switch, announcements, applying to a job with notifications and status changes, messaging, email verification, data export and account deletion, the admin charts, and phone-width layout. Failure screenshots go to `e2e/artifacts/`.

The API tests boot the real server and cover security headers, CORS, sign-up and login, token tampering and logout, rate limiting, role-based access, alumni messaging, and the job application rules (no duplicate, closed or self applications).

### 6. Backups

[`.github/workflows/backup.yml`](./.github/workflows/backup.yml) runs every night at 02:00 UTC (or on demand from **Actions → Backup → Run workflow**):

- A `pg_dump` is written on the Droplet to `/opt/alumni/backups/alumni-<date>.sql.gz` and kept for 14 days.
- Every new dump is restore-tested straight away ([`scripts/restore-test.sh`](./scripts/restore-test.sh)): it is loaded into a throwaway database on the Droplet, every table is compared with production (row counts within 5%), and the current API image is started on the copy and asked for the directory, jobs and announcements. A dump that doesn't restore fails the workflow, so a broken backup is noticed the next morning, not on the day it is needed.
- If the repository secret `BACKUP_PASSPHRASE` is set, an AES-256 encrypted copy is also stored as a workflow artifact for 30 days, so a backup survives even if the Droplet is lost. The repository is public, so dumps are never uploaded unencrypted.

Restore (on the Droplet, from `/opt/alumni`):

```bash
# from an off-site copy: decrypt first
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in alumni-<date>.sql.gz.enc -out alumni-<date>.sql.gz

# load it into a fresh database (stop the API first so nothing writes meanwhile)
docker compose stop server
docker compose exec -T db sh -c 'dropdb -U "${POSTGRES_USER:-postgres}" --force "${POSTGRES_DB:-${POSTGRES_USER:-postgres}}" && createdb -U "${POSTGRES_USER:-postgres}" "${POSTGRES_DB:-${POSTGRES_USER:-postgres}}"'
gunzip -c backups/alumni-<date>.sql.gz | docker compose exec -T db sh -c 'psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-${POSTGRES_USER:-postgres}}" -v ON_ERROR_STOP=1'
docker compose start server
```

### 7. HTTPS

[`.github/workflows/https.yml`](./.github/workflows/https.yml) (**Actions → HTTPS → Run workflow**) gets a free Let's Encrypt certificate and serves the site at the hostnames in `SITE_HOSTS` (now `alumnisphere.com.tr`, with `www` redirecting to it), or at names you enter (`sslip` = `https://<ip-with-dashes>.sslip.io`). Every name's DNS A record must point only at the Droplet. The live addresses are https://alumnisphere.com.tr (main), https://143-198-77-124.sslip.io and http://143.198.77.124:

- The existing nginx site is not edited; HTTPS is added in its own server block, and `http://<ip>` keeps working.
- It checks the site before and after, and rolls back if anything fails. Running it again is safe.
- Certificates renew automatically (certbot timer). `PUBLIC_URL` is set in `/opt/alumni/.env` so email links use the HTTPS address.
- If the Droplet has a DigitalOcean cloud firewall, allow inbound TCP 443.

### 8. Staging

A test copy of the site runs at `https://staging-143-198-77-124.sslip.io`. Pushing to the `staging` branch runs CI and deploys that branch there (`.github/workflows/staging.yml`, `docker-compose.staging.yml`): its own containers, database and ports on the same Droplet, demo data, no outgoing email, a banner on every page and hidden from search engines. Memory is capped and staging refuses to start if the Droplet is short on memory, so production keeps priority. Actions → Staging → Run workflow → `stop` frees the memory (the staging database is kept).

### 9. Live updates, push notifications and graduate verification

- **Live updates.** Signed-in pages hold one request to `GET /api/me/live` open. The server answers the moment a message or notification arrives for that member, or after about 25 s with nothing, and the page asks again. New messages appear in an open conversation and the bell count updates without a reload. This uses long polling rather than WebSockets or an event stream because every request completes normally, so nginx buffering can't delay it. The connection pauses while the tab is hidden. State is held in the API process, which runs as a single process.
- **Push notifications (Web Push).** Members turn them on from the bell panel or from **Profile → Notifications on this device**. Every notification and every new message is then pushed to their subscribed browsers and phones, even when the site is closed. Pushes are in the member's language, and the service worker doesn't show one while the site is open and focused.
  - The protocol (VAPID and aes128gcm encryption) is implemented with Node's `crypto`, with no extra dependency.
  - The key pair is generated once and kept in the `app_settings` table. You can supply your own pair with `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.
  - Only the browser vendors' push services are contacted (Google, Mozilla, Apple, Microsoft).
  - Push needs HTTPS: it works on `https://alumnisphere.com.tr` and `https://<ip-with-dashes>.sslip.io`, not on `http://<ip>`. On iPhone and iPad the site must first be added to the Home Screen (iOS 16.4 or later).
- **Graduate verification.** Members ask from their profile with their graduation year, department and optionally a student number. Admins approve or reject them in **Admin → Verifications**, or verify someone directly from the users table. Verified members get a badge in the directory and on their profile, and the directory has a **Verified only** filter.
  - When an admin lists the school's email domains in that tab, members who confirm an address on one of those domains are verified automatically. `SCHOOL_EMAIL_DOMAINS` adds more domains from the environment.
  - An email-based verification is removed if the member changes to an address outside those domains.
- **Groups** (`/groups`). Communities for a graduating class, a department, a city or an interest. Alumni and admins create them, any member can join, and members post. Other members are notified of new posts, and the posts show up live for anyone who has the group open.
  - A group can have its own events (**Plan an event** on the group page, or `/events?group=<id>`). Only the group's members are notified about them.
  - The creator owns the group and can edit it or delete posts. If the owner leaves, the longest-standing member takes over. Admins can do everything an owner can.
  - Groups and posts can be reported, and data export and account deletion cover them.

---

## 🗄️ Veritabanı Tabloları ve Şema Dokümantasyonu (Data Definition Document - DDD)

AlumniSphere veritabanı şeması, varlık-ilişki diyagramı (ERD), veri tipleri ve kısıtlamalarının eksiksiz teknik detayları için **[ddd.md](file:///Users/erenkilic/repo/Alumni/ddd.md)** dokümanını inceleyebilirsiniz.

### 📊 Varlık İlişki Diyagramı (ERD)

```mermaid
erDiagram
    USERS ||--o| ALUMNI : "ilişkilendirilebilir (opsiyonel)"
    USERS ||--o{ ANNOUNCEMENTS : "oluşturabilir / yönetebilir"
    USERS ||--o{ JOB_POSTINGS : "yayınlar / yönetir"
    ALUMNI ||--o{ JOB_POSTINGS : "tavsiye eder / paylaşır"
    USERS {
        VARCHAR id PK "Benzersiz kullanıcı ID"
        VARCHAR name "Ad Soyad"
        VARCHAR email UK "E-posta (Benzersiz)"
        VARCHAR role "Rol (ADMIN, ALUMNI, STUDENT)"
        VARCHAR department "Bölüm"
    }
    ANNOUNCEMENTS {
        VARCHAR id PK "Benzersiz duyuru ID"
        VARCHAR title "Duyuru başlığı"
        TEXT content "İçerik"
        VARCHAR category "Kategori (EVENT, CAREER, ACADEMIC, GENERAL)"
        VARCHAR priority "Öncelik (NORMAL, HIGH, URGENT)"
        BOOLEAN is_pinned "Başa tutturuldu mu?"
        VARCHAR status "Durum (ACTIVE, ARCHIVED, DRAFT)"
    }
    ALUMNI {
        VARCHAR id PK "Benzersiz mezun ID"
        VARCHAR name "Mezun Ad Soyad"
        INTEGER graduation_year "Mezuniyet yılı"
        VARCHAR department "Bölüm"
        VARCHAR company "Şirket / Kurum"
        VARCHAR role "Mevcut pozisyon"
        BOOLEAN is_mentor "Mentorluk veriyor mu?"
    }
    JOB_POSTINGS {
        VARCHAR id PK "Benzersiz iş ilanı ID"
        VARCHAR title "Pozisyon unvanı"
        VARCHAR company "Şirket / Kurum"
        VARCHAR location "Lokasyon (Remote / Şehir)"
        VARCHAR type "İstihdam türü (Full-Time, Internship)"
        TEXT description "İş tanımı ve sorumluluklar"
        VARCHAR posted_by "İlan veren kullanıcı"
        DATE deadline "Son başvuru tarihi"
        VARCHAR status "Yayın durumu (ACTIVE, CLOSED)"
    }
```

### 📋 Tablo Özeti (Database Tables)

| Tablo Adı | Birincil Anahtar (PK) | Tekil Alanlar (Unique) | Açıklama | Detaylı Dokümantasyon |
| :--- | :--- | :--- | :--- | :--- |
| **`users`** | `id (VARCHAR)` | `email (VARCHAR)` | Sistem kullanıcıları (`ADMIN`, `ALUMNI`, `STUDENT`), roller ve bölümler | [ddd.md#1-users-tablosu](file:///Users/erenkilic/repo/Alumni/ddd.md#1-users-tablosu) |
| **`announcements`** | `id (VARCHAR)` | — | Etkinlik, kariyer ve akademik duyurular, öncelikler ve pinleme | [ddd.md#2-announcements-tablosu](file:///Users/erenkilic/repo/Alumni/ddd.md#2-announcements-tablosu) |
| **`alumni`** | `id (VARCHAR)` | — | Mezun profilleri, çalıştıkları şirketler, unvanlar, yetenekler ve mentorluk | [ddd.md#3-alumni-tablosu](file:///Users/erenkilic/repo/Alumni/ddd.md#3-alumni-tablosu) |
| **`job_postings`** | `id (VARCHAR)` | — | Mezun ve partner şirket kariyer fırsatları, staj ve tam zamanlı iş ilanları | [ddd.md#4-job_postings-tablosu](file:///Users/erenkilic/repo/Alumni/ddd.md#4-job_postings-tablosu) |

> [!TIP]
> **Docker Volume Persistence & "The Forgetting Test"**: Veritabanı verileri `docker-compose.yml` içinde tanımlanan `pgdata:/var/lib/postgresql/data` yerel adlandırılmış biriminde (named volume) saklanır. `docker compose down` ve `docker compose up` işlemlerinde veriler kaybolmaz. Bu davranışı test etmek için `npm run test:forgetting` komutunu çalıştırabilirsiniz.

---

## 🔄 Veritabanı Migrasyonları (Native SQL Migrations)

AlumniSphere, şema sürümlerini ve başlangıç tohum verilerini üçüncü parti ağır ORM paketlerine ihtiyaç duymadan **Native SQL Migrations** mimarisiyle yönetir.

- **Sürüm Kontrolü**: `server/migrations/` altında `001_...`, `002_...` gibi sıralı SQL dosyaları barındırılır.
- **Çift Yönlü (UP / DOWN)**: Her migrasyon dosyası hem tabloyu oluşturan `-- UP` hem de geri alan `-- DOWN` SQL blokları içerir.
- **İşlem Güvenliği (Transactional)**: Her migrasyon `BEGIN` ... `COMMIT` / `ROLLBACK` blokları içinde atomik olarak uygulanır.
- **Durum Takibi**: Uygulanan migrasyonlar veritabanında `schema_migrations` tablosunda saklanır.

### 💻 Migrasyon Komutları (CLI Scripts)

```bash
# Bekleyen tüm migrasyonları sırayla uygula (UP)
npm run migrate
# veya
npm run migrate:up

# En son uygulanan migrasyonu geri al (DOWN / Rollback)
npm run migrate:down

# Migrasyonların mevcut durumunu listele (APPLIED / PENDING tablosu)
npm run migrate:status

# Tüm migrasyonları sıfırdan geri alıp tekrar uygula (RESET)
npm run migrate:reset
```

---

## 🏭 Veri Fabrikaları ve Tohumlama (Factories & Seeding)

AlumniSphere, testler ve geliştirme ortamı için gerçekçi mock verileri üreten nesne yönelimli **Factory Pattern** ve **Database Seeders** mimarisine sahiptir.

- **Fabrikalar (`server/src/factories/`)**:
  - `UserFactory`: Gerçekçi kullanıcılar, roller (`.admin()`, `.alumni()`, `.student()`) ve bölüm filtreleri.
  - `AnnouncementFactory`: Öncelik (`.urgent()`, `.high()`), kategori (`.event()`, `.career()`) ve pinleme (`.pinned()`).
  - `AlumniFactory`: Şirket (`.inCompany()`), mentorluk (`.mentor()`), mezuniyet yılı (`.graduatedIn()`) ve yetenekler.
- **Tohumlayıcılar (`server/src/seeders/`)**:
  - `UserSeeder`, `AnnouncementSeeder`, `AlumniSeeder` ve tümünü yöneten `DatabaseSeeder`.

### 💻 Tohumlama Komutları (CLI Scripts)

```bash
# Temel verileri ve varsayılan fabrika kayıtlarını (+10 user, +8 ann, +10 alumni) ekle
npm run seed
# veya
npm run db:seed

# Mevcut tabloları temizleyip (TRUNCATE) baştan sıfır tohum verisi oluştur
npm run seed:fresh

# Özel sayıda dinamik kayıt oluştur
node server/src/db/seed.js --users=30 --alumni=25 --announcements=15
```

---

## 🛡️ Middlewares, Error Guardians & Observability

AlumniSphere implements an enterprise-grade middleware pipeline designed for high availability, zero unhandled crash policy, automated diagnostics, and transparent request observability.

```mermaid
flowchart LR
    Req[Incoming HTTP Request] --> Logger[Terminal Request Logger\nlogger.middleware.js]
    Logger --> Router{Express Routing Engine}
    Router -->|Matched Route| Controller[API / Web Controller]
    Router -->|Unmatched Route| G404[404 Guardian\nguardian404.middleware.js]
    Controller -->|Success 2xx/3xx| Res[Client Response]
    Controller -->|Client Error 4xx| LogFile[("logs/error.logs\n(Status >= 400)")]
    Controller -->|Unhandled Exception| G5xx[5xx Guardian\nguardian5xx.middleware.js]
    G404 -->|Browser Request| Page404["Generic 404 View\n(/404 & /not-found)"]
    G404 -->|API / JSON Request| Res
    G404 -.-> LogFile
    G5xx -.->|Append Incident Trace| LogFile
    G5xx -->|Structured JSON / HTML| Res
```

### 1. ⏱️ Terminal Request Logger Middleware (`logger.middleware.js`)
Intercepts every incoming HTTP request and calculates real execution latency using high-resolution timers (`process.hrtime.bigint()`):
- **Output Format**: `<time> <method> <route> <restype> <duration>`
- **Live Terminal Samples**:
  ```text
  10.20.30 POST /user 201 18ms
  10.25.14 GET /api/alumni 200 12ms
  10.33.02 POST /api/jobs 400 4ms
  10.40.15 GET /api/non-existent-route 404 2ms
  10.55.20 GET /unknown-page 302 3ms
  ```
- **Error Interception**: If `res.statusCode >= 400`, the logger asynchronously appends the record to `logs/error.logs`.

### 2. 🧭 404 Guardian Middleware & Generic 404 Page (`guardian404.middleware.js`)
Replaces generic, uninformative 404 messages with intelligent root-cause diagnosis and content-negotiated responses:
- **Intelligent Reason Reporting**:
  - **Unrecognized API Endpoint**: Informs the client that the route is not registered and points to `/api/swagger`.
  - **Unsupported HTTP Verb**: Informs the client when a collection endpoint does not accept a specific method (e.g. `PUT /api/users`).
  - **Missing Resource ID**: Differentiates missing endpoints from valid collections where a specific record ID was not found.
  - **Invalid Web Page**: Suggests navigation return paths.
- **Smart Content Negotiation & Generic 404 View**:
  - **Web Browsers**: Automatically redirected (`302`) to `/404?route=<route>&method=<method>&reason=<reason>`, rendering the dedicated SSR Generic 404 page ([`server/src/views/not-found.view.js`](file:///Users/erenkilic/repo/Alumni/server/src/views/not-found.view.js)) styled with responsive glassmorphism cards and quick return links.
  - **REST API Clients**: Direct JSON response with HTTP 404:
    ```json
    {
      "success": false,
      "status": 404,
      "error": "Not Found",
      "reason": "Unrecognized API endpoint: 'GET /api/unknown' is not registered in the API routing table. Refer to /api/swagger for available endpoints.",
      "message": "Unrecognized API endpoint: 'GET /api/unknown' is not registered in the API routing table. Refer to /api/swagger for available endpoints.",
      "method": "GET",
      "route": "/api/unknown",
      "timestamp": "2026-11-11T10:25:21.000Z",
      "documentation": "/api/swagger"
    }
    ```
- **Dedicated Generic 404 Endpoints**: Both `GET /404` and `GET /not-found` are available directly for testing and custom error redirects.

### 3. 🚨 5xx Guardian Middleware (`guardian5xx.middleware.js`)
A centralized 4-parameter Express error handler `(err, req, res, next)` designed to prevent unhandled service crashes and classify internal errors:
- **Error Classification**:
  - `503 Service Unavailable`: PostgreSQL connection failures (`ECONNREFUSED`, `57P01`, pool exhaustion).
  - `504 Gateway Timeout`: Upstream socket or network timeouts (`ETIMEDOUT`, `ESOCKETTIMEDOUT`).
  - `502 Bad Gateway`: Upstream proxy or gateway invalid response.
  - `400 Bad Request`: Malformed JSON payloads in request body.
  - `500 Internal Server Error`: Standard unhandled application exceptions.
- **Incident Tracking IDs (`incidentId`)**:
  - Every server failure receives a unique incident code (e.g. `inc-1731310383000-a1b2c3d4`).
  - Internal stack traces are scrubbed from production responses to prevent security leaks, while full diagnostics are recorded in `logs/error.logs`.

### 4. 📋 Persistent Error Logging (`logs/error.logs`)
- Real-time logging of all HTTP errors (status codes ≥ 400).
- Handled safely via `writeErrorLog()`: automatically checks for directory existence, creates `logs/` recursively if missing, and appends without blocking request execution.

---

<a id="authentication--authorization"></a>
## 🔐 Authentication, Authorization & User-Specific Portals

AlumniSphere provides a complete token-based authentication flow, role-based access control (**RBAC**) across `ADMIN`, `ALUMNI`, and `STUDENT` roles (see full permission matrix in [`ddd.md`](./ddd.md)), dynamic role-driven navigation, and dedicated user portals.

### 1. Auth Middleware & Guards (`server/src/middlewares/auth.middleware.js`)
- **`authMiddleware`**: Mounted globally in `server/src/index.js`; extracts Bearer tokens (`Authorization: Bearer <token>`, `x-auth-token`, query, or body), validates against the revocation set, resolves `req.user` via `UserModel`, and attaches `req.auth` without blocking public routes.
- **`requireAuth`**: Protects authenticated endpoints (returns `401 Unauthorized` JSON for API clients or redirects browser HTML requests to `/login` when missing/revoked).
- **`requireRole(...roles)`**: Enforces role checks (`ADMIN`, `ALUMNI`, `STUDENT`), returning `403 Forbidden` with `requiredRoles` and `currentRole` if unauthorized.
- **`requireOwnershipOrAdmin(paramKey)`**: Allows access only to `ADMIN` users or the owner matching `req.params[paramKey] === req.user.id`.
- **Token Revocation**: `POST /api/logout` revokes the active token via `revokeToken()`, immediately rejecting subsequent protected requests with `401`.

### 2. Auth & Admin API Endpoints

| Method | Endpoint | Guard | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/register` | Public | Register a new `STUDENT`, `ALUMNI`, or `ADMIN` account (auto-links 1:1 `alumni` profile for `ALUMNI` role) and issue Bearer token |
| `POST` | `/api/login` | Public | Authenticate by email & password, returning `{ token, user, alumniProfile }` |
| `POST` | `/api/logout` | Public | End active session and revoke the presented Bearer token |
| `GET` | `/api/me` / `/api/auth/me` | `requireAuth` | Return currently authenticated user profile and linked `alumniProfile` |
| `POST` | `/api/admin/assign-me` | Public (Dev) | Assign `ADMIN` role to the current account (default: `Eren Kılıç`) and issue an `ADMIN` Bearer token |
| `GET` | `/api/admin/overview` | `requireRole('ADMIN')` | Aggregated counts and live records across `users`, `alumni`, `announcements`, `jobs`, and `applications` |

### 3. Dynamic Role-Based Navigation (`client/public/nav-role.js`)
Navigation menu items and action buttons adapt automatically based on the signed-in user's role stored in `localStorage` (`alumni_auth_user`):

| Role | Visible Navigation & Portals | Role-Gated Actions |
| :--- | :--- | :--- |
| **`GUEST`** | `Directory`, `Opportunities`, `Login`, `Register` | Read-only browsing |
| **`STUDENT`** | `Directory`, `Opportunities`, `Applications`, `Student Portal` (`/student`), `My Profile` (`/profile`), `Announcements` | Submit & withdraw own applications |
| **`ALUMNI`** | `Directory`, `Opportunities`, `Applications`, `Alumni Portal` (`/alumni-portal`), `My Profile` (`/profile`), `Announcements` | Manage 1:1 graduate profile, toggle mentorship, publish jobs |
| **`ADMIN`** | `Directory`, `Opportunities`, `Applications`, `Platform`, `Admin` (`/admin`), `My Profile` (`/profile`), `Users`, `Announcements`, `API Docs` | Full CRUD across all 5 entities & role assignment |

### 4. Dedicated Auth & User-Specific Pages
Accessible on both the Frontend (`http://localhost:3000`) and Backend (`http://localhost:5001`):
- **`/register`** ([`client/public/register.html`](./client/public/register.html)): Role selector, 54 academic departments grouped by faculty, password validation, and conditional graduate profile fields.
- **`/login`** ([`client/public/login.html`](./client/public/login.html)): Email/password sign-in, active session card with `Logout`, and one-click demo account switcher.
- **`/profile`** ([`client/public/profile.html`](./client/public/profile.html)): Personal account settings (`PATCH /api/users/:id`), activity counts, and role portal shortcut.
- **`/student`** ([`client/public/student.html`](./client/public/student.html)): Student Portal for tracking/withdrawing applications, quick-applying to open roles, and discovering mentors.
- **`/alumni-portal`** ([`client/public/alumni-portal.html`](./client/public/alumni-portal.html)): Alumni Portal for managing the linked 1:1 graduate profile, mentorship status, and posted jobs.
- **`/admin`** ([`client/public/admin.html`](./client/public/admin.html)): Multi-entity Admin Panel (`Users & Roles`, `Alumni & Mentors`, `Announcements`, `Job Postings`, `Applications`) with live audit log.

---

## 📖 API Documentation (Swagger / OpenAPI)

All RESTful API endpoints across the project are defined according to the OpenAPI 3.0 standard and exposed via an interactive, modern **Swagger UI** interface for seamless in-browser testing and schema inspection.

- **Swagger UI (Interactive Interface)**: [http://localhost:5001/api/swagger](http://localhost:5001/api/swagger)
- **OpenAPI JSON Schema**: [http://localhost:5001/api/swagger?format=json](http://localhost:5001/api/swagger?format=json) or [http://localhost:5001/api/swagger.json](http://localhost:5001/api/swagger.json)

### Available API Endpoints

| Method | Endpoint | Controller | View / Handler | Description |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/swagger` | Native | Swagger UI | Interactive Swagger UI interface and OpenAPI specification |
| `GET` | `/api/swagger?format=json` | Native | OpenAPI JSON | Raw OpenAPI 3.0.3 JSON schema |
| `GET` | `/api/health` | Native | JSON | Server and database JSON health status report |
| `GET` | `/users` | `UserController` | `UserView.renderUsersList` | **Read All**: Interactive User Management Dashboard (Web UI / HTML SSR) |
| `GET` | `/users/new` | `UserController` | `UserView.renderCreateForm` | **Create Form**: Dedicated Add User HTML Form View |
| `POST` | `/users` | `UserController` | `UserView.renderUsersList` | **Create Action**: Process user creation and re-render dashboard view |
| `GET` | `/users/{id}` | `UserController` | `UserView.renderUserDetails` | **Read One**: Single user profile card HTML view |
| `GET` | `/users/{id}/edit` | `UserController` | `UserView.renderEditForm` | **Update Form**: Dedicated Edit User HTML Form View (prefilled) |
| `POST` / `PUT` / `PATCH` | `/users/{id}` | `UserController` | `UserView.renderUserDetails` | **Update Action**: Process user update and render updated profile view |
| `POST` / `DELETE` | `/users/{id}/delete` | `UserController` | `UserView.renderUsersList` | **Delete Action**: Process user deletion and re-render dashboard view |
| `GET` | `/announcements` | `AnnouncementController` | `AnnouncementView.renderAnnouncementsList` | **Read All**: Interactive Announcement Management Interface (Web UI / HTML SSR) |
| `GET` | `/announcements/new` | `AnnouncementController` | `AnnouncementView.renderCreateForm` | **Create Form**: Dedicated Add Announcement HTML Form View |
| `POST` | `/announcements` | `AnnouncementController` | `AnnouncementView.renderAnnouncementsList` | **Create Action**: Process announcement publication and persist in PostgreSQL |
| `GET` | `/announcements/{id}` | `AnnouncementController` | `AnnouncementView.renderAnnouncementDetails` | **Read One**: Single announcement detail view HTML page |
| `GET` | `/announcements/{id}/edit` | `AnnouncementController` | `AnnouncementView.renderEditForm` | **Update Form**: Dedicated Edit Announcement HTML Form View (prefilled) |
| `POST` / `PUT` / `PATCH` | `/announcements/{id}` | `AnnouncementController` | `AnnouncementView.renderAnnouncementDetails` | **Update Action**: Process announcement update in PostgreSQL and render updated view |
| `POST` / `DELETE` | `/announcements/{id}/delete` | `AnnouncementController` | `AnnouncementView.renderAnnouncementsList` | **Delete Action**: Process announcement deletion from PostgreSQL |
| `GET` | `/alumni` | `AlumniController` | `AlumniView.renderAlumniList` | **Read All**: Interactive Alumni Profiles Dashboard (Web UI / HTML SSR with PostgreSQL) |
| `GET` | `/alumni/new` | `AlumniController` | `AlumniView.renderCreateForm` | **Create Form**: Dedicated Add Alumni HTML Form View |
| `POST` | `/alumni` | `AlumniController` | `AlumniView.renderAlumniList` | **Create Action**: Process alumni profile creation and persist in PostgreSQL |
| `GET` | `/alumni/{id}` | `AlumniController` | `AlumniView.renderAlumniDetails` | **Read One**: Single alumni profile card HTML view |
| `GET` | `/alumni/{id}/edit` | `AlumniController` | `AlumniView.renderEditForm` | **Update Form**: Dedicated Edit Alumni HTML Form View (prefilled) |
| `POST` / `PUT` / `PATCH` | `/alumni/{id}` | `AlumniController` | `AlumniView.renderAlumniDetails` | **Update Action**: Process alumni profile update in PostgreSQL |
| `POST` / `DELETE` | `/alumni/{id}/delete` | `AlumniController` | `AlumniView.renderAlumniList` | **Delete Action**: Process alumni profile deletion from PostgreSQL |
| `GET` | `/api/users` | `ApiUserController` | JSON | List all users from PostgreSQL (`role`, `department`, `search`) |
| `POST` | `/api/users` | `ApiUserController` | JSON | Create a new user in PostgreSQL (JSON API) |
| `GET` | `/api/users/count` | `ApiUserController` | JSON | Get total count of registered users |
| `GET` | `/api/user/{id}` | `ApiUserController` | JSON | Query a specific user by ID |
| `PUT` | `/api/user/{id}` | `ApiUserController` | JSON | Fully update user attributes (`name`, `email`, `role`, `department`) |
| `PATCH` | `/api/user/{id}` | `ApiUserController` | JSON | Partially update user attributes |
| `DELETE` | `/api/users/{id}` | `ApiUserController` | JSON | Delete a user from PostgreSQL by ID |
| `GET` | `/api/announcements` | `ApiAnnouncementController` | JSON | List all announcements from PostgreSQL (`category`, `priority`, `search`) |
| `POST` | `/api/announcements` | `ApiAnnouncementController` | JSON | Publish a new announcement in PostgreSQL (JSON API) |
| `GET` | `/api/announcements/count` | `ApiAnnouncementController` | JSON | Get total count of registered announcements |
| `GET` | `/api/announcement/{id}` | `ApiAnnouncementController` | JSON | Query a specific announcement by ID |
| `PUT` | `/api/announcement/{id}` | `ApiAnnouncementController` | JSON | Fully update announcement attributes (`title`, `content`, `category`, etc.) |
| `PATCH` | `/api/announcement/{id}` | `ApiAnnouncementController` | JSON | Partially update announcement attributes |
| `DELETE` | `/api/announcement/{id}` | `ApiAnnouncementController` | JSON | Delete an announcement from PostgreSQL by ID |
| `GET` | `/api/alumni` | `ApiAlumniController` | JSON | Filter and list alumni profiles from PostgreSQL (`search`, `department`, `year`, `mentorOnly`) |
| `POST` | `/api/alumni` | `ApiAlumniController` | JSON | Register a new alumni profile in PostgreSQL |
| `GET` | `/api/alumni/count` | `ApiAlumniController` | JSON | Get total count of alumni in PostgreSQL |
| `GET` | `/api/alumni/{id}` | `ApiAlumniController` | JSON | Query specific alumni profile by ID |
| `PUT` | `/api/alumni/{id}` | `ApiAlumniController` | JSON | Fully update alumni profile in PostgreSQL |
| `PATCH` | `/api/alumni/{id}` | `ApiAlumniController` | JSON | Partially update alumni profile in PostgreSQL |
| `DELETE` | `/api/alumni/{id}` | `ApiAlumniController` | JSON | Delete an alumni profile from PostgreSQL by ID |
| `GET` | `/api/stats` | Native | JSON | Platform statistics (total alumni, employment rate, industry breakdown) |
| `GET` | `/api/jobs` | `ApiJobController` | JSON | Career and internship opportunities list (`type`, `company`, `location`, `search`) |
| `POST` | `/api/jobs` | `ApiJobController` | JSON | Create job posting (validates title max 120 chars, company required) |
| `GET` | `/api/jobs/count` | `ApiJobController` | JSON | Total count of registered job postings |
| `GET` | `/api/jobs/{id}` | `ApiJobController` | JSON | Query specific job posting by ID |
| `PUT` | `/api/jobs/{id}` | `ApiJobController` | JSON | Fully update job posting attributes |
| `PATCH` | `/api/jobs/{id}` | `ApiJobController` | JSON | Partially update job posting attributes |
| `DELETE` | `/api/jobs/{id}` | `ApiJobController` | JSON | Delete a job posting from PostgreSQL |
| `GET` | `/api/applications` | `ApiApplicationController` | JSON | List all applications from PostgreSQL (`jobId`, `userId`, `status`) |
| `POST` | `/api/applications` | `ApiApplicationController` | JSON | Submit new job application with resume and cover letter |
| `GET` | `/api/applications/count` | `ApiApplicationController` | JSON | Total count of submitted applications |
| `GET` | `/api/applications/{id}` | `ApiApplicationController` | JSON | Query specific application by ID |
| `PATCH` | `/api/applications/{id}/status`| `ApiApplicationController` | JSON | Update application status (`PENDING`, `REVIEWING`, `ACCEPTED`, `REJECTED`) |
| `DELETE` | `/api/applications/{id}` | `ApiApplicationController` | JSON | Withdraw or remove application |
| `GET` | `/404` | `guardian404Middleware` | `NotFoundView.renderNotFoundPage` | Generic 404 Page (HTML SSR; returns JSON with `?format=json` or `Accept: application/json`) |
| `GET` | `/not-found` | `guardian404Middleware` | `NotFoundView.renderNotFoundPage` | Alias route for `/404` Generic Not Found page |
| `GET` | `/sum` | Native | Form / JSON | Calculate sum of two numbers (`?number1=X&number2=Y`) or interactive form |
| `GET` | `/homepage` | Native | HTML | Standalone landing page and about view |

#### Testing with cURL:
```bash
# Retrieve Swagger UI HTML
curl -i http://localhost:5001/api/swagger

# Retrieve OpenAPI JSON schema
curl -s http://localhost:5001/api/swagger?format=json | jq .
```

---

## 🗺️ Development Roadmap

- [ ] **Phase 1: Environment & Architecture Setup**
  - Set up repository structure (`client/`, `server/`).
  - Configure `docker-compose.yml` with Node.js and PostgreSQL.
  - Set up Prisma ORM with initial schema migrations.
- [ ] **Phase 2: Authentication & Core APIs**
  - Implement JWT-based auth (Register, Login, Role-based guards).
  - CRUD operations for Alumni profiles and career histories.
- [ ] **Phase 3: Frontend & Dark Mode UI**
  - Build responsive dashboards with a toggleable Dark / Light theme.
  - Implement searchable alumni directory with filters.
- [ ] **Phase 4: Features & Networking**
  - Job board and mentorship request workflows.
  - Event management and RSVP system.
- [ ] **Phase 5: Deployment & CI/CD**
  - Production Docker builds and automated test suites.
