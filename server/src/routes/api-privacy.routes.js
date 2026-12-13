const express = require('express');
const router = express.Router();
const { admin } = require('../middlewares/guards');
const Settings = require('../models/settings.model');

/**
 * Who is responsible for members' data, shown on the privacy notice (/privacy).
 *
 *   GET /api/privacy                  public   { controller, contactEmail, updatedAt }
 *   GET|PUT /api/admin/settings/privacy  admin  { controller, contactEmail }
 *
 * Empty until an admin fills it in; the notice then tells readers to contact the site's admins.
 */
const KEY = 'privacy_info';
const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;

async function current() {
  const saved = await Settings.get(KEY, null).catch(() => null);
  return {
    controller: (saved && typeof saved.controller === 'string' && saved.controller) || '',
    contactEmail: (saved && typeof saved.contactEmail === 'string' && saved.contactEmail) || '',
    updatedAt: (saved && saved.updatedAt) || null
  };
}

router.get('/api/privacy', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'public, max-age=300');
    return res.json({ success: true, ...(await current()) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/settings/privacy', admin, async (req, res, next) => {
  try {
    return res.json({ success: true, ...(await current()) });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/admin/settings/privacy', admin, async (req, res, next) => {
  try {
    const body = req.body || {};
    const controller = String(body.controller ?? '').replace(/\s+/g, ' ').trim();
    const contactEmail = String(body.contactEmail ?? '').trim().toLowerCase();
    if (controller.length > 200) return res.status(400).json({ success: false, error: 'The name is too long (200 characters at most).' });
    if (contactEmail && (contactEmail.length > 200 || !EMAIL.test(contactEmail))) {
      return res.status(400).json({ success: false, error: 'Enter a valid contact email address.' });
    }
    await Settings.set(KEY, { controller, contactEmail, updatedAt: new Date().toISOString() });
    return res.json({ success: true, ...(await current()) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
