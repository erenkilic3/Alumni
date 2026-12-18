/**
 * Public status page data: GET /api/status
 * Whether the site and its database are up, uptime for each of the last 90 days and the
 * outages the server noticed (see services/status.service.js).
 */
const express = require('express');
const router = express.Router();

router.get('/api/status', async (req, res, next) => {
  try {
    const data = await require('../services/status.service').report();
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({ success: true, ...data });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
