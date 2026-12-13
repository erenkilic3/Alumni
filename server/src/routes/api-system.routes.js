/**
 * Monitoring endpoints.
 *   POST /api/client-errors                 browser error reports (no sign-in; rate limited)
 *   GET  /api/admin/system                  server status + grouped errors (admins)
 *   POST /api/admin/errors/:fp/resolve      mark an error group resolved (admins)
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const { admin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const ErrorGroups = require('../models/error-group.model');
const monitor = require('../services/monitor.service');

const STARTED_AT = new Date();
const clientLimit = rateLimit({ name: 'client-errors', windowMs: 10 * 60 * 1000, max: 30, message: 'Too many error reports.' });

router.post('/api/client-errors', clientLimit, async (req, res) => {
  try { await monitor.captureClient(req.body || {}, req); } catch (e) { /* never fail the page */ }
  return res.status(204).end();
});

router.get('/api/admin/system', admin, async (req, res, next) => {
  try {
    const mem = process.memoryUsage();
    const [summary, groups] = await Promise.all([ErrorGroups.summary(), ErrorGroups.list({ limit: req.query.limit || 50 })]);
    return res.json({
      success: true,
      server: {
        startedAt: STARTED_AT.toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        commit: process.env.GIT_COMMIT || null,
        environment: process.env.NODE_ENV || 'development',
        node: process.version,
        memoryMb: Math.round(mem.rss / 1024 / 1024),
        database: db.isDbConnected ? 'connected' : 'in-memory',
        // Where the sign-in signing secret comes from: env (AUTH_SECRET), database, or process (lost on restart).
        signingSecret: require('../middlewares/auth.middleware').secretSource()
      },
      live: {
        membersConnected: require('../services/realtime.service').connectedCount(),
        push: await require('../services/push.service').status().catch(() => null)
      },
      errors: { ...summary, groups }
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/errors/:fp/resolve', admin, async (req, res, next) => {
  try {
    if (!/^[0-9a-f]{40}$/.test(req.params.fp)) return res.status(404).json({ success: false, error: 'Error not found.' });
    const ok = await ErrorGroups.resolve(req.params.fp);
    if (!ok) return res.status(404).json({ success: false, error: 'Error not found.' });
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

// Lets the API tests exercise the 5xx path; never mounted outside NODE_ENV=test.
if (process.env.NODE_ENV === 'test') {
  router.get('/api/test/boom', () => { throw new Error('Test explosion 12345'); });
}

module.exports = router;
