const express = require('express');
const router = express.Router();
const { admin } = require('../middlewares/guards');
const Branding = require('../services/branding.service');

/**
 * This school's branding (see services/branding.service.js).
 *
 *   GET /api/branding               public   name, tagline, colours, logo URL
 *   GET /api/branding/logo          public   the logo image
 *   PUT /api/admin/branding         admin    { name, tagline, accent, primary, logo: dataURL | null | undefined }
 */
router.get('/api/branding', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({ success: true, branding: Branding.publicView(await Branding.get()) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/branding/logo', async (req, res, next) => {
  try {
    const b = await Branding.get();
    if (!b.logo) return res.status(404).json({ success: false, error: 'No logo.' });
    res.set({
      'Content-Type': b.logo.type,
      'Cache-Control': req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      'Content-Security-Policy': "default-src 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin'
    });
    return res.send(Buffer.from(b.logo.data, 'base64'));
  } catch (err) {
    return next(err);
  }
});

router.put('/api/admin/branding', admin, async (req, res, next) => {
  try {
    const { value, error } = Branding.validate(req.body || {}, await Branding.get());
    if (error) return res.status(400).json({ success: false, error });
    return res.json({ success: true, branding: Branding.publicView(await Branding.save(value)) });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
