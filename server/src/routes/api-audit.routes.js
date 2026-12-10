/**
 * GET /api/admin/audit?limit=50&before=<id>&q=<text>   admins only, newest first
 */
const express = require('express');
const router = express.Router();
const { admin } = require('../middlewares/guards');
const Audit = require('../models/audit.model');

router.get('/api/admin/audit', admin, async (req, res, next) => {
  try {
    const { entries, nextBefore } = await Audit.list({ limit: req.query.limit, before: req.query.before, q: req.query.q });
    return res.json({ success: true, entries, nextBefore });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
