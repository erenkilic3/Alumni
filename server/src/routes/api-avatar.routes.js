const express = require('express');
const router = express.Router();
const db = require('../db');
const { ownsAlumni } = require('../middlewares/guards');
const AlumniModel = require('../models/alumni.model');

/**
 * Profile photos, stored in PostgreSQL (no third-party storage needed).
 *
 *   PUT    /api/alumni/:id/avatar   { image: "data:image/jpeg;base64,…" }   owner or admin
 *   DELETE /api/alumni/:id/avatar                                           owner or admin
 *   GET    /api/avatars/:id                                                 public image
 *
 * The browser resizes photos before upload; the server only accepts small
 * JPEG/PNG/WebP files and checks their real file signature.
 */

const MAX_BYTES = 300 * 1024;
const memory = new Map(); // fallback when running without a database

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
  if (data.length > MAX_BYTES) return { error: 'The image is too large (max 300 KB after resizing).' };
  if (!SIGNATURES[match[1]](data)) return { error: "That file doesn't look like a real image." };
  return { mime: match[1], data };
}

router.put('/api/alumni/:id/avatar', ownsAlumni, async (req, res, next) => {
  try {
    const profile = await AlumniModel.findById(req.params.id);
    if (!profile) return res.status(404).json({ success: false, error: 'Profile not found.' });
    const image = parseImage(req.body && req.body.image);
    if (image.error) return res.status(400).json({ success: false, error: image.error });

    if (db.isDbConnected) {
      await db.query(
        `INSERT INTO avatars (alumni_id, mime, data, updated_at) VALUES ($1, $2, $3, NOW())
         ON CONFLICT (alumni_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = NOW()`,
        [profile.id, image.mime, image.data]
      );
    } else {
      memory.set(profile.id, image);
    }
    const avatar = `/api/avatars/${encodeURIComponent(profile.id)}?v=${Date.now().toString(36)}`;
    await AlumniModel.patch(profile.id, { avatar });
    return res.json({ success: true, avatar });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/alumni/:id/avatar', ownsAlumni, async (req, res, next) => {
  try {
    const profile = await AlumniModel.findById(req.params.id);
    if (!profile) return res.status(404).json({ success: false, error: 'Profile not found.' });
    if (db.isDbConnected) await db.query('DELETE FROM avatars WHERE alumni_id = $1', [profile.id]);
    else memory.delete(profile.id);
    await AlumniModel.patch(profile.id, { avatar: '' });
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/avatars/:id', async (req, res, next) => {
  try {
    let image = null;
    if (db.isDbConnected) {
      const r = await db.query('SELECT mime, data FROM avatars WHERE alumni_id = $1', [String(req.params.id)]);
      image = r.rows[0] || null;
    } else {
      image = memory.get(String(req.params.id)) || null;
    }
    if (!image) return res.status(404).type('text/plain').send('Not found');
    res.set({
      'Content-Type': image.mime,
      'Cache-Control': 'public, max-age=604800, immutable',
      'Content-Security-Policy': "default-src 'none'",
      'Cross-Origin-Resource-Policy': 'cross-origin'
    });
    return res.send(image.data);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
