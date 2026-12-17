const express = require('express');
const router = express.Router();
const db = require('../db');
const { signedIn, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const AlumniModel = require('../models/alumni.model');
const Groups = require('../models/group.model');
const Events = require('../models/event.model');
const Stories = require('../models/story.model');

/**
 * Class pages: everything about one graduating year in one place.
 *
 *   GET    /api/classes                       years with graduates: [{ year, count, photoCount }]
 *   GET    /api/classes/:year                 the class: graduates, departments, its group and events, stories
 *   POST   /api/classes/:year/group           create the class group (graduates of that year, admins)
 *   GET    /api/classes/:year/photos          the class yearbook (signed-in members)
 *   POST   /api/classes/:year/photos          { image: data URL, caption, width, height }  (graduates of that year, admins)
 *   GET    /api/class-photos/:id              the image (signed-in members)
 *   DELETE /api/class-photos/:id              (uploader, admin)
 *
 * Photos stay inside the network: they are only served to signed-in members.
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const MAX_BYTES = 600 * 1024;
const MAX_PHOTOS_PER_MEMBER = 40;
const uploadLimit = rateLimit({ name: 'class-photo', windowMs: 60 * 60 * 1000, max: 30, key: (req) => String(req.user ? req.user.id : '') });
const groupLimit = rateLimit({ name: 'class-group', windowMs: 60 * 60 * 1000, max: 5, key: (req) => String(req.user ? req.user.id : '') });

const memory = { photos: [], seq: 0 };

const SIGNATURES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP'
};

function parseImage(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!match) return { error: 'Upload a JPEG, PNG or WebP image.' };
  const data = Buffer.from(match[2], 'base64');
  if (!data.length) return { error: 'The image is empty.' };
  if (data.length > MAX_BYTES) return { error: 'The image is too large (max 600 KB after resizing).' };
  if (!SIGNATURES[match[1]](data)) return { error: "That file doesn't look like a real image." };
  return { mime: match[1], data };
}

function parseYear(value) {
  const y = Number(value);
  const now = new Date().getFullYear();
  return /^\d{4}$/.test(String(value)) && y >= 1900 && y <= now + 6 ? y : null;
}

/** Graduates of the year (and admins) can add photos and start the class group. */
async function belongs(req, year) {
  if (!req.user) return false;
  if (isAdmin(req)) return true;
  const profile = await AlumniModel.findByUserId(req.user.id).catch(() => null);
  return Boolean(profile && Number(profile.graduationYear) === Number(year));
}

const card = (a) => ({
  id: a.id, name: a.name, department: a.department, company: a.company || '', role: a.role || '',
  location: a.location || '', avatar: a.avatar || null, isMentor: Boolean(a.isMentor)
});

async function photoCounts() {
  if (db.isDbConnected) {
    const res = await db.query('SELECT class_year, COUNT(*)::int AS n FROM class_photos GROUP BY class_year');
    return new Map(res.rows.map((r) => [Number(r.class_year), r.n]));
  }
  const out = new Map();
  for (const p of memory.photos) out.set(p.classYear, (out.get(p.classYear) || 0) + 1);
  return out;
}

router.get('/api/classes', async (req, res, next) => {
  try {
    const counts = new Map();
    if (db.isDbConnected) {
      const r = await db.query('SELECT graduation_year AS year, COUNT(*)::int AS n FROM alumni WHERE graduation_year IS NOT NULL GROUP BY graduation_year');
      for (const row of r.rows) counts.set(Number(row.year), row.n);
    } else {
      for (const a of await AlumniModel.findAll()) if (a.graduationYear) counts.set(a.graduationYear, (counts.get(a.graduationYear) || 0) + 1);
    }
    const photos = await photoCounts();
    const classes = [...counts.entries()]
      .filter(([year]) => parseYear(year))
      .map(([year, count]) => ({ year, count, photoCount: photos.get(year) || 0 }))
      .sort((a, b) => b.year - a.year);
    res.set('Cache-Control', 'no-cache');
    return res.json({ success: true, classes });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/classes/:year', async (req, res, next) => {
  try {
    const year = parseYear(req.params.year);
    if (!year) return bad(res, 'Class not found.', 404);
    const alumni = (await AlumniModel.findAll({ year: String(year) })).sort((a, b) => String(a.name).localeCompare(String(b.name), 'tr'));
    const group = await Groups.findForClass(year);
    if (!alumni.length && !group) return bad(res, 'No graduates of this year are on AlumniSphere yet.', 404);

    const departments = {};
    for (const a of alumni) if (a.department) departments[a.department] = (departments[a.department] || 0) + 1;

    let events = [];
    let groupInfo = null;
    if (group) {
      events = (await Events.list({ when: 'upcoming', groupId: group.id, limit: 10 })).map((e) => ({ id: e.id, title: e.title, startsAt: e.startsAt, location: e.location, goingCount: e.goingCount }));
      groupInfo = { id: group.id, name: group.name, memberCount: group.memberCount, isMember: Boolean(req.user && await Groups.roleOf(group.id, req.user.id)) };
    }
    const { items: stories } = await Stories.list({ status: 'APPROVED', classYear: year, limit: 6 });
    const canContribute = await belongs(req, year);
    const photoCount = (await photoCounts()).get(year) || 0;

    return res.json({
      success: true,
      class: {
        year,
        count: alumni.length,
        mentors: alumni.filter((a) => a.isMentor).length,
        departments: Object.entries(departments).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
        alumni: alumni.map(card),
        group: groupInfo,
        events,
        stories: stories.map((s) => ({ id: s.id, title: s.title, category: s.category, authorName: s.authorName, alumniId: s.alumniId, publishedAt: s.publishedAt })),
        photoCount,
        canUpload: canContribute,
        canCreateGroup: canContribute && !group
      }
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/classes/:year/group', signedIn, groupLimit, async (req, res, next) => {
  try {
    const year = parseYear(req.params.year);
    if (!year) return bad(res, 'Class not found.', 404);
    if (!(await belongs(req, year))) return bad(res, `Only graduates of ${year} can start the class group.`, 403);
    const existing = await Groups.findForClass(year);
    if (existing) {
      await Groups.join(existing.id, req.user.id);
      return res.json({ success: true, group: existing, created: false });
    }
    // The group's name is shown as written, so it is created in the language of the page.
    const tr = String((req.body && req.body.lang) || '').toLowerCase() === 'tr';
    let name = tr ? `${year} Mezunları` : `Class of ${year}`;
    if (await Groups.nameTaken(name)) name = tr ? `${year} Mezunları Grubu` : `Class of ${year} graduates`;
    const group = await Groups.create({
      name,
      description: tr ? `${year} mezunları: haberler, buluşmalar ve anılar.` : `Graduates of ${year}: news, reunions and memories.`,
      kind: 'class',
      classYear: year,
      createdBy: req.user.id
    });
    return res.status(201).json({ success: true, group, created: true });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------ photos */

const photoView = (req, p) => ({
  id: String(p.id),
  classYear: Number(p.classYear),
  caption: p.caption || '',
  uploaderName: p.uploaderName || '',
  width: p.width || null,
  height: p.height || null,
  createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : p.createdAt,
  url: `/api/class-photos/${encodeURIComponent(p.id)}`,
  mine: Boolean(req.user && p.userId && String(p.userId) === String(req.user.id)),
  canDelete: Boolean(req.user && (isAdmin(req) || (p.userId && String(p.userId) === String(req.user.id))))
});

const mapPhoto = (r) => ({ id: r.id, classYear: r.class_year, userId: r.user_id, uploaderName: r.uploader_name, caption: r.caption, width: r.width, height: r.height, createdAt: r.created_at });

async function findPhoto(id) {
  if (!/^\d+$/.test(String(id))) return null;
  if (db.isDbConnected) {
    const r = await db.query('SELECT id, class_year, user_id, uploader_name, caption, width, height, created_at FROM class_photos WHERE id = $1', [String(id)]);
    return r.rows[0] ? mapPhoto(r.rows[0]) : null;
  }
  return memory.photos.find((p) => String(p.id) === String(id)) || null;
}

router.get('/api/classes/:year/photos', signedIn, async (req, res, next) => {
  try {
    const year = parseYear(req.params.year);
    if (!year) return bad(res, 'Class not found.', 404);
    let photos;
    if (db.isDbConnected) {
      const r = await db.query('SELECT id, class_year, user_id, uploader_name, caption, width, height, created_at FROM class_photos WHERE class_year = $1 ORDER BY id DESC LIMIT 500', [year]);
      photos = r.rows.map(mapPhoto);
    } else {
      photos = memory.photos.filter((p) => p.classYear === year).slice().reverse();
    }
    return res.json({ success: true, photos: photos.map((p) => photoView(req, p)), canUpload: await belongs(req, year) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/classes/:year/photos', signedIn, uploadLimit, async (req, res, next) => {
  try {
    const year = parseYear(req.params.year);
    if (!year) return bad(res, 'Class not found.', 404);
    if (!(await belongs(req, year))) return bad(res, `Only graduates of ${year} can add photos to this class.`, 403);
    const image = parseImage(req.body && req.body.image);
    if (image.error) return bad(res, image.error);
    const caption = String((req.body && req.body.caption) || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    const dim = (v) => { const n = parseInt(v, 10); return n > 0 && n <= 10000 ? n : null; };
    const width = dim(req.body && req.body.width);
    const height = dim(req.body && req.body.height);

    let saved;
    if (db.isDbConnected) {
      const count = await db.query('SELECT COUNT(*)::int AS n FROM class_photos WHERE user_id = $1 AND class_year = $2', [String(req.user.id), year]);
      if (count.rows[0].n >= MAX_PHOTOS_PER_MEMBER && !isAdmin(req)) return bad(res, `You can add up to ${MAX_PHOTOS_PER_MEMBER} photos to a class.`, 409);
      const r = await db.query(
        `INSERT INTO class_photos (class_year, user_id, uploader_name, caption, mime, data, width, height)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, class_year, user_id, uploader_name, caption, width, height, created_at`,
        [year, String(req.user.id), req.user.name, caption, image.mime, image.data, width, height]
      );
      saved = mapPhoto(r.rows[0]);
    } else {
      if (memory.photos.filter((p) => p.userId === String(req.user.id) && p.classYear === year).length >= MAX_PHOTOS_PER_MEMBER && !isAdmin(req)) {
        return bad(res, `You can add up to ${MAX_PHOTOS_PER_MEMBER} photos to a class.`, 409);
      }
      saved = { id: String(++memory.seq), classYear: year, userId: String(req.user.id), uploaderName: req.user.name, caption, width, height, createdAt: new Date().toISOString(), mime: image.mime, data: image.data };
      memory.photos.push(saved);
    }
    return res.status(201).json({ success: true, photo: photoView(req, saved) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/class-photos/:id', signedIn, async (req, res, next) => {
  try {
    if (!/^\d+$/.test(String(req.params.id))) return bad(res, 'Photo not found.', 404);
    let row;
    if (db.isDbConnected) {
      const r = await db.query('SELECT mime, data FROM class_photos WHERE id = $1', [String(req.params.id)]);
      row = r.rows[0];
    } else {
      row = memory.photos.find((p) => String(p.id) === String(req.params.id));
    }
    if (!row) return bad(res, 'Photo not found.', 404);
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
    res.type(row.mime);
    return res.send(row.data);
  } catch (err) {
    return next(err);
  }
});

async function deletePhoto(id) {
  if (db.isDbConnected) {
    const r = await db.query('DELETE FROM class_photos WHERE id = $1', [String(id)]);
    return r.rowCount > 0;
  }
  const before = memory.photos.length;
  memory.photos = memory.photos.filter((p) => String(p.id) !== String(id));
  return memory.photos.length < before;
}

router.delete('/api/class-photos/:id', signedIn, async (req, res, next) => {
  try {
    const p = await findPhoto(req.params.id);
    if (!p) return bad(res, 'Photo not found.', 404);
    if (!isAdmin(req) && String(p.userId) !== String(req.user.id)) return bad(res, 'Only the person who added this photo can remove it.', 403);
    await deletePhoto(p.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

/** For reports, data export and account deletion. */
const ClassPhotos = {
  find: findPhoto,
  delete: deletePhoto,
  async listForUser(userId) {
    if (db.isDbConnected) {
      const r = await db.query('SELECT id, class_year, user_id, uploader_name, caption, width, height, created_at FROM class_photos WHERE user_id = $1 ORDER BY id', [String(userId)]);
      return r.rows.map(mapPhoto).map((p) => ({ id: String(p.id), classYear: p.classYear, caption: p.caption, createdAt: p.createdAt }));
    }
    return memory.photos.filter((p) => p.userId === String(userId)).map((p) => ({ id: p.id, classYear: p.classYear, caption: p.caption, createdAt: p.createdAt }));
  },
  async deleteForUser(userId) {
    if (db.isDbConnected) return (await db.query('DELETE FROM class_photos WHERE user_id = $1', [String(userId)])).rowCount;
    const before = memory.photos.length;
    memory.photos = memory.photos.filter((p) => p.userId !== String(userId));
    return before - memory.photos.length;
  }
};

module.exports = router;
module.exports.ClassPhotos = ClassPhotos;
