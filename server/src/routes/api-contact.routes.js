const express = require('express');
const router = express.Router();
const { signedIn } = require('../middlewares/guards');
const { limits } = require('../middlewares/security');
const AlumniModel = require('../models/alumni.model');
const UserModel = require('../models/user.model');
const ContactModel = require('../models/contact.model');
const MailtrapService = require('../services/mailtrap.service');

/**
 * Member → alumni messages.
 *
 *   POST   /api/alumni/:id/contact      send a message to an alumni profile
 *   GET    /api/me/messages             messages received on my alumni profile
 *   PATCH  /api/me/messages/:id         mark read / unread   { isRead }
 *   DELETE /api/me/messages/:id         delete a received message
 */

const MIN_LENGTH = 10;
const MAX_LENGTH = 2000;

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function notifyAlumni(owner, sender, message) {
  if (!owner || !owner.email) return { sent: false };
  const portalUrl = (process.env.CLIENT_URL || '').replace(/\/$/, '') + '/alumni-portal';
  try {
    return await MailtrapService.sendEmail({
      to: owner.email,
      toName: owner.name,
      subject: `${sender.name} sent you a message on AlumniSphere`,
      category: 'Member Message',
      text:
        `${sender.name} (${sender.email}) wrote to you on AlumniSphere:\n\n${message}\n\n` +
        `Reply to them directly at ${sender.email}` + (portalUrl.startsWith('http') ? `, or see all messages at ${portalUrl}` : '') + '.',
      html:
        `<p><strong>${escapeHtml(sender.name)}</strong> (${escapeHtml(sender.email)}) wrote to you on AlumniSphere:</p>` +
        `<blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #0b7a5f;background:#f6f7f8;white-space:pre-wrap;">${escapeHtml(message)}</blockquote>` +
        `<p>Reply to them directly at <a href="mailto:${escapeHtml(sender.email)}">${escapeHtml(sender.email)}</a>.</p>`
    });
  } catch (err) {
    console.error('❌ Could not email alumni about a new message:', err.message);
    return { sent: false };
  }
}

router.post('/api/alumni/:id/contact', signedIn, limits.contact, async (req, res, next) => {
  try {
    const message = String((req.body && req.body.message) || '').trim();
    if (message.length < MIN_LENGTH) {
      return res.status(400).json({ success: false, error: `Please write at least ${MIN_LENGTH} characters.` });
    }
    if (message.length > MAX_LENGTH) {
      return res.status(400).json({ success: false, error: `Messages can be at most ${MAX_LENGTH} characters.` });
    }

    const alumni = await AlumniModel.findById(req.params.id);
    if (!alumni) return res.status(404).json({ success: false, error: 'This alumni profile no longer exists.' });
    if (alumni.userId && String(alumni.userId) === String(req.user.id)) {
      return res.status(400).json({ success: false, error: "You can't send a message to your own profile." });
    }
    if (await ContactModel.recentlySent(req.user.id, alumni.id)) {
      return res.status(429).json({ success: false, error: 'You already messaged this person in the last 24 hours.' });
    }

    const saved = await ContactModel.create({
      alumniId: alumni.id,
      fromUserId: req.user.id,
      fromName: req.user.name,
      fromEmail: req.user.email,
      message
    });

    const owner = alumni.userId ? await UserModel.findById(alumni.userId) : null;
    const delivery = await notifyAlumni(owner, req.user, message);

    return res.status(201).json({
      success: true,
      message: `Your message was sent to ${alumni.name}.`,
      emailed: Boolean(delivery && delivery.sent),
      contact: { id: saved.id, createdAt: saved.createdAt }
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/messages', signedIn, async (req, res, next) => {
  try {
    const messages = await ContactModel.findForOwner(req.user.id);
    return res.json({
      success: true,
      count: messages.length,
      unread: messages.filter((m) => !m.isRead).length,
      messages
    });
  } catch (err) {
    return next(err);
  }
});

async function loadOwnMessage(req, res) {
  const msg = await ContactModel.findById(req.params.id);
  if (!msg) {
    res.status(404).json({ success: false, error: 'Message not found.' });
    return null;
  }
  const alumni = await AlumniModel.findById(msg.alumniId);
  const isOwner = alumni && alumni.userId && String(alumni.userId) === String(req.user.id);
  if (!isOwner && req.user.role !== 'ADMIN') {
    res.status(404).json({ success: false, error: 'Message not found.' });
    return null;
  }
  return msg;
}

router.patch('/api/me/messages/:id', signedIn, async (req, res, next) => {
  try {
    const msg = await loadOwnMessage(req, res);
    if (!msg) return undefined;
    const isRead = req.body && req.body.isRead !== undefined ? Boolean(req.body.isRead) : true;
    const updated = await ContactModel.markRead(msg.id, isRead);
    return res.json({ success: true, message: updated });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/me/messages/:id', signedIn, async (req, res, next) => {
  try {
    const msg = await loadOwnMessage(req, res);
    if (!msg) return undefined;
    await ContactModel.delete(msg.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
