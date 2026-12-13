const express = require('express');
const router = express.Router();
const { admin } = require('../middlewares/guards');
const reports = require('../services/reports.service');
const Audit = require('../models/audit.model');
const { stringify } = require('../utils/csv');

/**
 * Engagement reports and CSV exports, admins only.
 *
 *   GET /api/admin/engagement?days=7|30|90|365   members, activity against the period before, weekly series, top lists
 *   GET /api/admin/exports/:kind.csv                      kind: members, jobs, applications, events, invitations
 *
 * Exports hold personal data, so each download is written to the audit log.
 */

router.get('/api/admin/engagement', admin, async (req, res, next) => {
  try {
    const report = await reports.engagement({ days: Number(req.query.days) || 30 });
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, report });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/exports/:kind.csv', admin, async (req, res, next) => {
  try {
    const kind = String(req.params.kind);
    if (!reports.EXPORTS.includes(kind)) return res.status(404).json({ success: false, error: 'Unknown export.' });
    const data = await reports.exportData(kind);
    const csv = stringify(data.rows, data.columns);
    Audit.add({
      actorUserId: req.user.id, actorName: req.user.name, action: 'export.download', targetType: 'export', targetId: kind,
      summary: `Downloaded ${kind} CSV (${data.rows.length} rows)`, ip: req.ip
    }).catch((err) => console.error('⚠️ Audit log write failed:', err.message));
    const day = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="alumnisphere-${data.filename}-${day}.csv"`);
    res.set('Cache-Control', 'no-store');
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
