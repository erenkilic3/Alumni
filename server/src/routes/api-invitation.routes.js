const express = require('express');
const router = express.Router();
const { admin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const { setSessionCookie } = require('../middlewares/auth.middleware');
const Invitations = require('../models/invitation.model');
const service = require('../services/invitation.service');
const { stringify } = require('../utils/csv');

/**
 * Invitations.
 *
 * Admin:
 *   POST   /api/admin/invitations/check     { csv }                 what an import would do, row by row
 *   POST   /api/admin/invitations           { csv } | { entries } | { entry }, send?: true
 *   GET    /api/admin/invitations?status=pending|accepted|expired|revoked|all
 *   GET    /api/admin/invitations/template.csv
 *   POST   /api/admin/invitations/:id/resend new link, emailed again (returns the link to copy)
 *   DELETE /api/admin/invitations/:id        revoke an open invitation
 * Public:
 *   GET    /api/invitations/:token           { invitation: { name, email, role, ... } }
 *   POST   /api/invitations/:token/accept    { password, confirmPassword }  creates the account, signs in
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const acceptLimit = rateLimit({ name: 'invite-accept', windowMs: 15 * 60 * 1000, max: 20 });
const lookupLimit = rateLimit({ name: 'invite-lookup', windowMs: 15 * 60 * 1000, max: 60 });

router.post('/api/admin/invitations/check', admin, async (req, res, next) => {
  try {
    const csv = String((req.body && req.body.csv) || '');
    if (!csv.trim()) return bad(res, 'Choose a CSV file or paste its contents.');
    const result = await service.check(csv);
    if (result.error) return bad(res, result.error);
    return res.json({ success: true, ...result });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/invitations', admin, async (req, res, next) => {
  try {
    const body = req.body || {};
    const send = body.send !== false;
    let entries = [];
    if (body.csv) {
      const checked = await service.check(String(body.csv));
      if (checked.error) return bad(res, checked.error);
      entries = checked.rows.filter((r) => r.status === 'new' || r.status === 'resend').map((r) => r.entry);
    } else {
      const list = body.entry ? [body.entry] : Array.isArray(body.entries) ? body.entries : [];
      if (!list.length) return bad(res, 'Add at least one person to invite.');
      if (list.length > service.MAX_ROWS) return bad(res, `Invite at most ${service.MAX_ROWS} people at a time.`);
      for (const raw of list) {
        const { value, errors } = service.validateEntry(raw || {});
        if (!value) return bad(res, `${raw && raw.email ? raw.email + ': ' : ''}${errors.join(' ')}`);
        entries.push(value);
      }
    }
    if (!entries.length) return bad(res, 'Nobody to invite: everyone in the file already has an account or an error.');
    const result = await service.inviteAll(req, entries, { send });
    return res.status(201).json({ success: true, ...result });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/invitations/template.csv', admin, (req, res) => {
  const csv = stringify([
    { name: 'Ayşe Yılmaz', email: 'ayse@example.com', role: 'alumni', department: 'Computer Engineering', graduationYear: 2018, company: 'Acme', jobTitle: 'Backend Engineer' },
    { name: 'Can Demir', email: 'can@example.com', role: 'student', department: 'Industrial Engineering', graduationYear: '', company: '', jobTitle: '' }
  ], [['name', 'name'], ['email', 'email'], ['role', 'role'], ['department', 'department'], ['graduationYear', 'graduationYear'], ['company', 'company'], ['jobTitle', 'jobTitle']]);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="alumnisphere-invitations-template.csv"');
  return res.send(csv);
});

router.get('/api/admin/invitations', admin, async (req, res, next) => {
  try {
    const status = ['pending', 'accepted', 'expired', 'revoked', 'all'].includes(req.query.status) ? req.query.status : 'all';
    const result = await Invitations.list({ status, limit: Math.min(Number(req.query.limit) || 200, 500) });
    return res.json({ success: true, ...result });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/invitations/:id/resend', admin, async (req, res, next) => {
  try {
    const result = await service.resend(req, req.params.id);
    if (!result) return bad(res, 'Only an open invitation can be sent again.', 409);
    return res.json({ success: true, ...result });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/admin/invitations/:id', admin, async (req, res, next) => {
  try {
    const revoked = await Invitations.revoke(req.params.id);
    if (!revoked) return bad(res, 'Only an open invitation can be withdrawn.', 409);
    return res.json({ success: true, invitation: revoked });
  } catch (err) {
    return next(err);
  }
});

/** Only what the invitee needs to see; never the inviter or other invitations. */
const publicView = (inv) => ({
  name: inv.name, email: inv.email, role: inv.role, department: inv.department,
  graduationYear: inv.graduationYear, company: inv.company, jobTitle: inv.jobTitle, expiresAt: inv.expiresAt
});

router.get('/api/invitations/:token', lookupLimit, async (req, res, next) => {
  try {
    const inv = await Invitations.findByToken(req.params.token);
    if (!inv) return bad(res, 'This invitation link is no longer valid. Ask the alumni office for a new one.', 404);
    return res.json({ success: true, invitation: publicView(inv) });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/invitations/:token/accept', acceptLimit, async (req, res, next) => {
  try {
    const body = req.body || {};
    if (body.confirmPassword !== undefined && String(body.password) !== String(body.confirmPassword)) {
      return bad(res, 'Passwords do not match.');
    }
    const result = await service.accept(req.params.token, { password: body.password });
    if (result.error) return bad(res, result.error, result.status);
    const token = await require('../services/signin.service').startSession(req, null, result.user, 'invitation');
    setSessionCookie(res, token);
    return res.status(201).json({ success: true, token, user: result.user, alumniProfile: result.alumniProfile });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
