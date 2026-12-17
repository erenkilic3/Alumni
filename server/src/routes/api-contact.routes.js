const express = require('express');
const { Blocks } = require('../models/moderation.model');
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
 *
 * Conversations (both sides can reply inside the app):
 *   GET    /api/me/conversations                 my conversations, newest first
 *   GET    /api/me/conversations/:id             one conversation with its messages (marks it read)
 *   POST   /api/me/conversations/:id/messages    reply   { message }
 *   GET    /api/me/unread                        { unread } for the nav badge
 */

const MIN_LENGTH = 10;
const MAX_LENGTH = 2000;

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Public base URL for links in emails: PUBLIC_URL, else the host the request came in on. */
const { siteUrl: publicBase } = require('../utils/site-url');

async function notifyReply(recipient, sender, message, link) {
  if (!recipient || !recipient.email) return { sent: false };
  try {
    return await MailtrapService.sendEmail({
      to: recipient.email,
      toName: recipient.name,
      subject: `${sender.name} replied to you on AlumniSphere`,
      category: 'Member Message',
      text: `${sender.name} wrote:\n\n${message}\n\nReply on AlumniSphere: ${link}`,
      html:
        `<p><strong>${escapeHtml(sender.name)}</strong> wrote:</p>` +
        `<blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #0b7a5f;background:#f6f7f8;white-space:pre-wrap;">${escapeHtml(message)}</blockquote>` +
        `<p><a href="${escapeHtml(link)}">Reply on AlumniSphere</a></p>`
    });
  } catch (err) {
    console.error('❌ Could not email a message notification:', err.message);
    return { sent: false };
  }
}

async function notifyAlumni(owner, sender, message, link) {
  if (!owner || !owner.email) return { sent: false };
  const portalUrl = link || '';
  try {
    return await MailtrapService.sendEmail({
      to: owner.email,
      toName: owner.name,
      subject: `${sender.name} sent you a message on AlumniSphere`,
      category: 'Member Message',
      text:
        `${sender.name} (${sender.email}) wrote to you on AlumniSphere:\n\n${message}\n\n` +
        (portalUrl.startsWith('http') ? `Reply on AlumniSphere: ${portalUrl}\n` : '') + `Or email them at ${sender.email}.`,
      html:
        `<p><strong>${escapeHtml(sender.name)}</strong> (${escapeHtml(sender.email)}) wrote to you on AlumniSphere:</p>` +
        `<blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #0b7a5f;background:#f6f7f8;white-space:pre-wrap;">${escapeHtml(message)}</blockquote>` +
        (portalUrl.startsWith('http') ? `<p><a href="${escapeHtml(portalUrl)}">Reply on AlumniSphere</a></p>` : '') +
        `<p>Or email them at <a href="mailto:${escapeHtml(sender.email)}">${escapeHtml(sender.email)}</a>.</p>`
    });
  } catch (err) {
    console.error('❌ Could not email alumni about a new message:', err.message);
    return { sent: false };
  }
}

const realtime = require('../services/realtime.service');
const push = require('../services/push.service');

/** Tell the other side at once: open pages update, subscribed browsers get a push. */
function liveMessage(recipientId, conversationId, senderName, body) {
  if (!recipientId) return;
  realtime.publish(recipientId, { type: 'message', conversationId: String(conversationId) });
  require('../models/notification-prefs.model').allows(recipientId, 'message', 'push')
    .then((ok) => ok && push.message(recipientId, { senderName, body, conversationId: String(conversationId) }))
    .catch(() => null);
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
    const owner = alumni.userId ? await UserModel.findById(alumni.userId) : null;
    if (owner && await Blocks.between(req.user.id, owner.id)) {
      return res.status(403).json({ success: false, error: "You can't message this member.", blocked: true });
    }

    // Writing again to the same person continues the existing conversation.
    const existing = await ContactModel.findThreadBetween(req.user.id, alumni.id);
    if (existing) {
      await ContactModel.addReply(existing.id, req.user.id, message, { fromOwner: false });
      liveMessage(owner && owner.id, existing.id, req.user.name, message);
      const link = `${publicBase(req)}/messages?c=${encodeURIComponent(existing.id)}`;
      const delivery = await notifyReply(owner, req.user, message, link);
      return res.status(201).json({
        success: true,
        message: `Your message was sent to ${alumni.name}.`,
        emailed: Boolean(delivery && delivery.sent),
        conversationId: existing.id,
        contact: { id: existing.id }
      });
    }

    const saved = await ContactModel.create({
      alumniId: alumni.id,
      fromUserId: req.user.id,
      fromName: req.user.name,
      fromEmail: req.user.email,
      message
    });

    liveMessage(owner && owner.id, saved.id, req.user.name, message);
    const link = `${publicBase(req)}/messages?c=${encodeURIComponent(saved.id)}`;
    const delivery = await notifyAlumni(owner, req.user, message, link);

    return res.status(201).json({
      success: true,
      message: `Your message was sent to ${alumni.name}.`,
      emailed: Boolean(delivery && delivery.sent),
      conversationId: saved.id,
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

/* ------------------------------------------------------------ conversations */

/** Load a conversation the signed-in user takes part in, or answer 404. */
async function loadConversation(req, res) {
  const convo = await ContactModel.findById(req.params.id);
  if (!convo) {
    res.status(404).json({ success: false, error: 'Conversation not found.' });
    return null;
  }
  const alumni = await AlumniModel.findById(convo.alumniId);
  const me = String(req.user.id);
  const asOwner = Boolean(alumni && alumni.userId && String(alumni.userId) === me);
  const asSender = convo.fromUserId === me;
  // Private between the two people: not even admins read conversations here.
  if (!asOwner && !asSender) {
    res.status(404).json({ success: false, error: 'Conversation not found.' });
    return null;
  }
  return { convo, alumni, asOwner };
}

function summarize(t, me) {
  const asOwner = t.ownerUserId === me;
  return {
    id: t.id,
    alumniId: t.alumniId,
    withName: asOwner ? t.fromName : t.alumniName,
    withAlumniId: asOwner ? null : t.alumniId,
    role: asOwner ? 'owner' : 'sender',
    lastMessage: String(t.lastBody || '').slice(0, 160),
    lastFromMe: t.lastFromUserId === me,
    lastMessageAt: t.lastMessageAt,
    unread: asOwner ? !t.isRead : Boolean(t.senderUnread)
  };
}

router.get('/api/me/conversations', signedIn, async (req, res, next) => {
  try {
    const me = String(req.user.id);
    const threads = await ContactModel.findThreadsForUser(me);
    const conversations = threads.map((t) => summarize(t, me));
    return res.json({ success: true, count: conversations.length, unread: conversations.filter((c) => c.unread).length, conversations });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/unread', signedIn, async (req, res, next) => {
  try {
    const [unread, notifications] = await Promise.all([
      ContactModel.unreadCount(req.user.id),
      require('../models/notification.model').unreadCount(req.user.id).catch(() => 0)
    ]);
    return res.json({ success: true, unread, notifications });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/conversations/:id', signedIn, async (req, res, next) => {
  try {
    const found = await loadConversation(req, res);
    if (!found) return undefined;
    const { convo, alumni, asOwner } = found;
    const me = String(req.user.id);
    const ownerName = alumni ? alumni.name : 'Alumni';
    const ownerUserId = alumni && alumni.userId ? String(alumni.userId) : null;
    const nameOf = (uid) => (uid === convo.fromUserId ? convo.fromName : ownerName);

    const replies = await ContactModel.findReplies(convo.id);
    const messages = [
      { id: convo.id, fromUserId: convo.fromUserId, body: convo.message, createdAt: convo.createdAt },
      ...replies
    ].map((m) => ({ ...m, fromName: nameOf(m.fromUserId), mine: m.fromUserId === me }));

    const nowRead = await ContactModel.markReadFor(convo.id, { asOwner });
    const otherUserId = asOwner ? convo.fromUserId : ownerUserId;
    // The other side sees "Seen" under their last message at once.
    if (nowRead && otherUserId) realtime.publish(otherUserId, { type: 'seen', conversationId: String(convo.id) });
    // When the other person last opened the conversation.
    const seenAt = asOwner ? convo.senderReadAt : convo.ownerReadAt;

    return res.json({
      success: true,
      conversation: {
        id: convo.id,
        alumniId: convo.alumniId,
        role: asOwner ? 'owner' : 'sender',
        withName: asOwner ? convo.fromName : ownerName,
        withAlumniId: asOwner ? null : convo.alumniId,
        withUserId: asOwner ? convo.fromUserId : ownerUserId,
        ownerUserId,
        blocked: await Blocks.between(me, asOwner ? convo.fromUserId : ownerUserId),
        iBlocked: await Blocks.has(me, asOwner ? convo.fromUserId : ownerUserId),
        seenAt: seenAt || null
      },
      messages
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/me/conversations/:id/messages', signedIn, limits.contact, async (req, res, next) => {
  try {
    const message = String((req.body && req.body.message) || '').trim();
    if (!message) return res.status(400).json({ success: false, error: 'Write a message first.' });
    if (message.length > MAX_LENGTH) {
      return res.status(400).json({ success: false, error: `Messages can be at most ${MAX_LENGTH} characters.` });
    }
    const found = await loadConversation(req, res);
    if (!found) return undefined;
    const { convo, alumni, asOwner } = found;
    const otherId = asOwner ? convo.fromUserId : alumni && alumni.userId;
    if (await Blocks.between(req.user.id, otherId)) {
      return res.status(403).json({ success: false, error: "You can't message this member.", blocked: true });
    }

    const reply = await ContactModel.addReply(convo.id, req.user.id, message, { fromOwner: asOwner });

    const recipientId = asOwner ? convo.fromUserId : alumni && alumni.userId;
    const recipient = recipientId ? await UserModel.findById(recipientId) : null;
    const senderName = asOwner ? alumni.name : convo.fromName;
    notifyReply(recipient, { name: senderName }, message, `${publicBase(req)}/messages?c=${encodeURIComponent(convo.id)}`);
    liveMessage(recipientId, convo.id, senderName, message);
    realtime.publish(req.user.id, { type: 'message', conversationId: String(convo.id), mine: true });

    return res.status(201).json({
      success: true,
      message: { ...reply, fromName: senderName, mine: true }
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
