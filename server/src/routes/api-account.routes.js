const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const { extractToken, revokeToken, clearSessionCookie } = require('../middlewares/auth.middleware');
const { verifyPassword } = require('../utils/password');
const UserModel = require('../models/user.model');
const Account = require('../services/account.service');

/**
 * Personal data (KVKK / GDPR).
 *
 *   GET    /api/me/export   download everything stored about you (JSON)
 *   DELETE /api/me          delete your account   { password }  or, without a password, { confirm: "<your email>" }
 */
const exportLimit = rateLimit({ name: 'export', windowMs: 60 * 60 * 1000, max: 10, key: (req) => String(req.user ? req.user.id : '') });
const deleteLimit = rateLimit({
  name: 'delete-account', windowMs: 15 * 60 * 1000, max: 5, key: (req) => String(req.user ? req.user.id : ''),
  message: 'Too many attempts. Please wait 15 minutes and try again.'
});

router.get('/api/me/export', signedIn, exportLimit, async (req, res, next) => {
  try {
    const data = await Account.exportData(req.user.id);
    if (!data) return res.status(404).json({ success: false, error: 'Account not found.' });
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="alumnisphere-my-data-${day}.json"`);
    res.type('application/json');
    return res.send(JSON.stringify(data, null, 2));
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/me', signedIn, deleteLimit, async (req, res, next) => {
  try {
    const user = await UserModel.findById(req.user.id);
    if (!user) return res.status(404).json({ success: false, error: 'Account not found.' });
    const body = req.body || {};

    const hash = await UserModel.getPasswordHash(user.id);
    if (hash) {
      const ok = typeof body.password === 'string' && await verifyPassword(body.password, hash);
      if (!ok) return res.status(403).json({ success: false, error: 'That password is not correct.' });
    } else if (String(body.confirm || '').trim().toLowerCase() !== String(user.email).toLowerCase()) {
      return res.status(400).json({ success: false, error: 'Type your email address to confirm.' });
    }

    if (String(user.role).toUpperCase() === 'ADMIN') {
      const admins = (await UserModel.findAll({ role: 'ADMIN' })).filter((u) => String(u.role).toUpperCase() === 'ADMIN');
      if (admins.length <= 1) {
        return res.status(409).json({ success: false, error: 'You are the only administrator. Make someone else an admin before deleting your account.' });
      }
    }

    const result = await Account.deleteAccount(user.id);
    revokeToken(extractToken(req));
    clearSessionCookie(res);
    return res.json({ success: true, message: 'Your account and its data have been deleted.', ...result });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
