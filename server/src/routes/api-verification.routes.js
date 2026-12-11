const express = require('express');
const router = express.Router();
const { signedIn, admin } = require('../middlewares/guards');
const UserModel = require('../models/user.model');
const Verifications = require('../models/verification.model');
const service = require('../services/verification.service');

/**
 * Graduate verification.
 *
 * Member
 *   GET  /api/me/verification        { verified, verifiedAt, method, request, schoolDomains, onSchoolDomain }
 *   POST /api/me/verification        { graduationYear, department, studentNumber?, note? }
 *                                    verified at once by a school email address, otherwise queued for an admin
 * Admin
 *   GET  /api/admin/verifications?status=pending|approved|rejected|all
 *   POST /api/admin/verifications/:id/decide       { decision: 'approve'|'reject', note? }
 *   PUT  /api/admin/users/:id/verification          mark verified directly
 *   DELETE /api/admin/users/:id/verification        take the mark away
 *   GET|PUT /api/admin/settings/verification         { schoolDomains: ['alumni.edu'] }
 */

router.get('/api/me/verification', signedIn, async (req, res, next) => {
  try {
    const user = await UserModel.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, error: 'Account not found.' });
    return res.json({ success: true, ...(await service.statusFor(user)) });
  } catch (err) {
    return next(err);
  }
});

const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

router.post('/api/me/verification', signedIn, async (req, res, next) => {
  try {
    let user = await UserModel.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, error: 'Account not found.' });
    if (String(user.role).toUpperCase() === 'ADMIN') {
      return res.status(400).json({ success: false, error: 'Admin accounts do not need verification.' });
    }
    if (user.verifiedAt) return res.status(409).json({ success: false, error: 'You are already verified.' });

    // A confirmed school address is enough on its own.
    const auto = await service.autoVerify(user);
    if (auto) return res.json({ success: true, verified: true, method: 'email', ...(await service.statusFor(auto)) });

    if (await Verifications.pendingFor(user.id)) {
      return res.status(409).json({ success: false, error: 'Your request is already waiting for an admin.' });
    }
    const body = req.body || {};
    const year = Number(body.graduationYear);
    const thisYear = new Date().getFullYear();
    const isStudent = String(user.role).toUpperCase() === 'STUDENT';
    if (!Number.isInteger(year) || year < 1950 || year > thisYear + (isStudent ? 8 : 0)) {
      return res.status(400).json({
        success: false,
        error: isStudent ? 'Enter the year you expect to graduate.' : `Enter your graduation year (1950–${thisYear}).`
      });
    }
    const department = str(body.department, 120);
    if (department.length < 2) return res.status(400).json({ success: false, error: 'Enter your department.' });
    const studentNumber = str(body.studentNumber, 32);
    if (studentNumber && !/^[A-Za-z0-9-]{3,32}$/.test(studentNumber)) {
      return res.status(400).json({ success: false, error: 'The student number can only contain letters, digits and dashes.' });
    }
    const note = str(body.note, 1000);

    const request = await Verifications.create(user.id, { graduationYear: year, department, studentNumber, note });
    await service.notifyAdmins(user, request);
    user = await UserModel.findById(user.id);
    return res.status(201).json({ success: true, verified: false, ...(await service.statusFor(user)) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/verifications', admin, async (req, res, next) => {
  try {
    const status = String(req.query.status || 'pending');
    const [requests, pending] = await Promise.all([Verifications.list({ status, limit: req.query.limit }), Verifications.countPending()]);
    return res.json({ success: true, status, pending, requests });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/verifications/:id/decide', admin, async (req, res, next) => {
  try {
    const decision = req.body && req.body.decision;
    if (decision !== 'approve' && decision !== 'reject') {
      return res.status(400).json({ success: false, error: 'Choose approve or reject.' });
    }
    const request = await Verifications.findById(req.params.id);
    if (!request) return res.status(404).json({ success: false, error: 'Request not found.' });
    if (request.status !== 'pending') return res.status(409).json({ success: false, error: 'This request was already decided.' });
    const note = str(req.body.note, 500);
    const decided = decision === 'approve' ? await service.approve(request, req.user, note) : await service.reject(request, req.user, note);
    if (!decided) return res.status(409).json({ success: false, error: 'This request was already decided.' });
    return res.json({ success: true, request: decided });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/admin/users/:id/verification', admin, async (req, res, next) => {
  try {
    const user = await UserModel.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found.' });
    if (String(user.role).toUpperCase() === 'ADMIN') return res.status(400).json({ success: false, error: 'Admin accounts do not need verification.' });
    if (user.verifiedAt) return res.json({ success: true, user });
    return res.json({ success: true, user: await service.verifyDirectly(user.id, req.user) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/admin/users/:id/verification', admin, async (req, res, next) => {
  try {
    const user = await UserModel.findById(req.params.id);
    if (!user) return res.status(404).json({ success: false, error: 'User not found.' });
    return res.json({ success: true, user: await UserModel.setVerified(user.id, { method: null }) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/settings/verification', admin, async (req, res, next) => {
  try {
    return res.json({ success: true, schoolDomains: await service.schoolDomains(), fromEnvironment: service.cleanDomains(process.env.SCHOOL_EMAIL_DOMAINS || '') });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/admin/settings/verification', admin, async (req, res, next) => {
  try {
    const given = req.body && req.body.schoolDomains;
    if (given !== undefined && !Array.isArray(given) && typeof given !== 'string') {
      return res.status(400).json({ success: false, error: 'Send schoolDomains as a list.' });
    }
    await service.setSchoolDomains(given || []);
    return res.json({ success: true, schoolDomains: await service.schoolDomains() });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
