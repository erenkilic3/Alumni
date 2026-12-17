const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../db');
const { signedIn, admin, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const UserModel = require('../models/user.model');
const Notifications = require('../models/notification.model');
const Audit = require('../models/audit.model');
const { stringify } = require('../utils/csv');

/**
 * Donation campaigns (scholarships, a lab, a library…). No card payments: a donor pledges
 * an amount, gets a reference code and the school's bank details, and pays by transfer
 * (or on the school's own payment page if the campaign has one). An admin confirms each
 * pledge when the money arrives; only confirmed amounts count towards the goal.
 *
 *   GET    /api/campaigns                        active and finished campaigns (admins also see drafts)
 *   GET    /api/campaigns/:id                    one campaign with progress and the donor wall
 *   POST   /api/campaigns/:id/pledges            { amount, anonymous, message, name, email }  (guests give name and email)
 *   GET    /api/me/donations                     my pledges
 *   POST   /api/admin/campaigns                  { title, summary, story, goalAmount, endsAt, bankName, accountName, iban, paymentUrl, status }
 *   PATCH  /api/admin/campaigns/:id              same fields
 *   DELETE /api/admin/campaigns/:id              only without confirmed donations
 *   GET    /api/admin/campaigns/:id/donations    every pledge
 *   GET    /api/admin/campaigns/:id/donations.csv
 *   POST   /api/admin/donations/:id/confirm      the money arrived
 *   POST   /api/admin/donations/:id/cancel       it never came
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const pledgeLimit = rateLimit({ name: 'pledge', windowMs: 60 * 60 * 1000, max: 10 });
const STATUSES = ['DRAFT', 'ACTIVE', 'CLOSED'];
const MIN = 10;
const MAX = 10000000;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const iso = (v) => (v instanceof Date ? v.toISOString() : v || null);
const money = (v) => Math.round(Number(v || 0) * 100) / 100;

function newReference() {
  const bytes = crypto.randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return 'AS-' + s;
}

/** Turkish (or any) IBAN with a valid check digit. */
function validIban(raw) {
  const iban = String(raw || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return null;
  if (iban.startsWith('TR') && iban.length !== 26) return null;
  const moved = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of moved) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1 ? iban : null;
}
const formatIban = (iban) => String(iban || '').replace(/(.{4})/g, '$1 ').trim();

function mapCampaign(r) {
  if (!r) return null;
  const c = {
    id: String(r.id),
    title: r.title,
    summary: r.summary || '',
    story: r.story || '',
    goalAmount: money(r.goal_amount ?? r.goalAmount),
    currency: r.currency || 'TRY',
    endsAt: iso(r.ends_at ?? r.endsAt),
    status: r.status || 'DRAFT',
    bankName: r.bank_name ?? r.bankName ?? '',
    accountName: r.account_name ?? r.accountName ?? '',
    iban: r.iban || '',
    paymentUrl: r.payment_url ?? r.paymentUrl ?? '',
    createdAt: iso(r.created_at ?? r.createdAt),
    raised: money(r.raised),
    donorCount: Number(r.donor_count ?? r.donorCount ?? 0),
    pendingCount: Number(r.pending_count ?? r.pendingCount ?? 0)
  };
  if (c.status === 'ACTIVE' && c.endsAt && new Date(c.endsAt) <= new Date()) c.status = 'CLOSED';
  return c;
}

function mapDonation(r) {
  if (!r) return null;
  return {
    id: String(r.id),
    campaignId: String(r.campaign_id ?? r.campaignId),
    userId: (r.user_id ?? r.userId) != null ? String(r.user_id ?? r.userId) : null,
    name: r.donor_name ?? r.name ?? '',
    email: r.donor_email ?? r.email ?? '',
    amount: money(r.amount),
    anonymous: Boolean(r.anonymous),
    message: r.message || '',
    reference: r.reference,
    status: r.status || 'PLEDGED',
    createdAt: iso(r.created_at ?? r.createdAt),
    confirmedAt: iso(r.confirmed_at ?? r.confirmedAt)
  };
}

// ---------------------------------------------------------------- storage
const mem = { campaigns: [], donations: [], seq: 0, dseq: 0 };
const TOTALS = `
  COALESCE((SELECT SUM(amount) FROM donations d WHERE d.campaign_id = c.id AND d.status = 'CONFIRMED'), 0) AS raised,
  (SELECT COUNT(*)::int FROM donations d WHERE d.campaign_id = c.id AND d.status = 'CONFIRMED') AS donor_count,
  (SELECT COUNT(*)::int FROM donations d WHERE d.campaign_id = c.id AND d.status = 'PLEDGED') AS pending_count`;

function memTotals(c) {
  const ds = mem.donations.filter((d) => d.campaignId === c.id);
  const ok = ds.filter((d) => d.status === 'CONFIRMED');
  return { ...c, raised: ok.reduce((s, d) => s + d.amount, 0), donorCount: ok.length, pendingCount: ds.filter((d) => d.status === 'PLEDGED').length };
}

const Campaigns = {
  async list() {
    if (db.isDbConnected) {
      const r = await db.query(`SELECT c.*, ${TOTALS} FROM campaigns c ORDER BY c.created_at DESC, c.id DESC LIMIT 200`);
      return r.rows.map(mapCampaign);
    }
    return mem.campaigns.map((c) => mapCampaign(memTotals(c))).sort((a, b) => Number(b.id) - Number(a.id));
  },
  async find(id) {
    if (!/^\d+$/.test(String(id || ''))) return null;
    if (db.isDbConnected) {
      const r = await db.query(`SELECT c.*, ${TOTALS} FROM campaigns c WHERE c.id = $1`, [String(id)]);
      return mapCampaign(r.rows[0]);
    }
    const c = mem.campaigns.find((x) => x.id === String(id));
    return c ? mapCampaign(memTotals(c)) : null;
  },
  async create(v, by) {
    if (db.isDbConnected) {
      const r = await db.query(
        `INSERT INTO campaigns (title, summary, story, goal_amount, ends_at, status, bank_name, account_name, iban, payment_url, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [v.title, v.summary, v.story, v.goalAmount, v.endsAt, v.status, v.bankName, v.accountName, v.iban, v.paymentUrl, by]
      );
      return this.find(r.rows[0].id);
    }
    const c = { ...v, id: String(++mem.seq), currency: 'TRY', createdAt: new Date().toISOString() };
    mem.campaigns.push(c);
    return this.find(c.id);
  },
  async update(id, v) {
    if (db.isDbConnected) {
      await db.query(
        `UPDATE campaigns SET title=$2, summary=$3, story=$4, goal_amount=$5, ends_at=$6, status=$7, bank_name=$8, account_name=$9,
           iban=$10, payment_url=$11, updated_at=NOW() WHERE id=$1`,
        [String(id), v.title, v.summary, v.story, v.goalAmount, v.endsAt, v.status, v.bankName, v.accountName, v.iban, v.paymentUrl]
      );
      return this.find(id);
    }
    const c = mem.campaigns.find((x) => x.id === String(id));
    if (c) Object.assign(c, v);
    return this.find(id);
  },
  async delete(id) {
    if (db.isDbConnected) { await db.query('DELETE FROM campaigns WHERE id = $1', [String(id)]); return; }
    mem.campaigns = mem.campaigns.filter((x) => x.id !== String(id));
    mem.donations = mem.donations.filter((d) => d.campaignId !== String(id));
  }
};

const Donations = {
  async create(v) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const reference = newReference();
      if (db.isDbConnected) {
        try {
          const r = await db.query(
            `INSERT INTO donations (campaign_id, user_id, donor_name, donor_email, amount, anonymous, message, reference)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
            [v.campaignId, v.userId, v.name, v.email, v.amount, v.anonymous, v.message, reference]
          );
          return mapDonation(r.rows[0]);
        } catch (err) {
          if (err.code === '23505') continue;
          throw err;
        }
      }
      if (mem.donations.some((d) => d.reference === reference)) continue;
      const d = { ...v, id: String(++mem.dseq), reference, status: 'PLEDGED', createdAt: new Date().toISOString(), confirmedAt: null };
      mem.donations.push(d);
      return mapDonation(d);
    }
    throw new Error('Could not create a reference code.');
  },
  async find(id) {
    if (!/^\d+$/.test(String(id || ''))) return null;
    if (db.isDbConnected) return mapDonation((await db.query('SELECT * FROM donations WHERE id = $1', [String(id)])).rows[0]);
    return mapDonation(mem.donations.find((d) => d.id === String(id)));
  },
  async forCampaign(campaignId, { status = null } = {}) {
    if (db.isDbConnected) {
      const r = await db.query(
        `SELECT * FROM donations WHERE campaign_id = $1 ${status ? 'AND status = $2' : ''} ORDER BY COALESCE(confirmed_at, created_at) DESC, id DESC`,
        status ? [String(campaignId), status] : [String(campaignId)]
      );
      return r.rows.map(mapDonation);
    }
    return mem.donations.filter((d) => d.campaignId === String(campaignId) && (!status || d.status === status))
      .map(mapDonation).sort((a, b) => new Date(b.confirmedAt || b.createdAt) - new Date(a.confirmedAt || a.createdAt) || Number(b.id) - Number(a.id));
  },
  async setStatus(id, status, by) {
    if (db.isDbConnected) {
      await db.query(
        `UPDATE donations SET status = $2, confirmed_at = CASE WHEN $4::boolean THEN NOW() ELSE NULL END, confirmed_by = $3 WHERE id = $1`,
        [String(id), status, by, status === 'CONFIRMED']
      );
      return this.find(id);
    }
    const d = mem.donations.find((x) => x.id === String(id));
    if (d) { d.status = status; d.confirmedAt = status === 'CONFIRMED' ? new Date().toISOString() : null; }
    return this.find(id);
  },
  async listForUser(userId) {
    if (db.isDbConnected) {
      const r = await db.query(
        `SELECT d.*, c.title AS campaign_title FROM donations d JOIN campaigns c ON c.id = d.campaign_id WHERE d.user_id = $1 ORDER BY d.created_at DESC`,
        [String(userId)]
      );
      return r.rows.map((row) => ({ ...mapDonation(row), campaignTitle: row.campaign_title }));
    }
    return mem.donations.filter((d) => d.userId === String(userId)).map((d) => ({
      ...mapDonation(d), campaignTitle: (mem.campaigns.find((c) => c.id === d.campaignId) || {}).title || ''
    }));
  },
  /** Account deletion: the amounts stay (they are the school's records), the person does not. */
  async forgetUser(userId) {
    if (db.isDbConnected) {
      await db.query(`UPDATE donations SET user_id = NULL, donor_name = NULL, donor_email = NULL, anonymous = TRUE, message = '' WHERE user_id = $1`, [String(userId)]);
      return;
    }
    for (const d of mem.donations) {
      if (d.userId === String(userId)) Object.assign(d, { userId: null, name: null, email: null, anonymous: true, message: '' });
    }
  }
};

// --------------------------------------------------------------- validation
function validateCampaign(body) {
  const title = String(body.title || '').trim().replace(/\s+/g, ' ');
  if (title.length < 5 || title.length > 160) return { error: 'The title needs 5 to 160 characters.' };
  const summary = String(body.summary || '').trim().replace(/\s+/g, ' ');
  if (summary.length > 300) return { error: 'The summary can be at most 300 characters.' };
  const story = String(body.story || '').replace(/\r\n/g, '\n').trim();
  if (story.length > 8000) return { error: 'The story can be at most 8000 characters.' };
  const goalAmount = money(body.goalAmount);
  if (!(goalAmount >= 100) || goalAmount > 1e11) return { error: 'Set a goal of at least 100.' };
  let endsAt = null;
  if (body.endsAt) {
    const d = new Date(body.endsAt);
    if (Number.isNaN(d.getTime())) return { error: 'The end date is not a valid date.' };
    endsAt = d.toISOString();
  }
  const status = String(body.status || 'DRAFT').toUpperCase();
  if (!STATUSES.includes(status)) return { error: 'Choose draft, active or closed.' };
  const bankName = String(body.bankName || '').trim().slice(0, 120);
  const accountName = String(body.accountName || '').trim().slice(0, 160);
  const ibanRaw = String(body.iban || '').trim();
  const iban = ibanRaw ? validIban(ibanRaw) : '';
  if (ibanRaw && !iban) return { error: 'The IBAN is not valid. Check the digits.' };
  let paymentUrl = String(body.paymentUrl || '').trim();
  if (paymentUrl) {
    try {
      const u = new URL(paymentUrl);
      if (u.protocol !== 'https:') throw new Error('https');
      paymentUrl = u.toString();
    } catch (e) {
      return { error: 'The payment page must be an https:// address.' };
    }
  }
  if (status === 'ACTIVE' && !(iban && accountName) && !paymentUrl) {
    return { error: 'Before opening the campaign, add the bank account (IBAN and account holder) or a payment page.' };
  }
  return { value: { title, summary, story, goalAmount, endsAt, status, bankName, accountName, iban: iban || '', paymentUrl } };
}

// --------------------------------------------------------------- views
function publicCampaign(c, withBank) {
  const out = { ...c, ibanFormatted: formatIban(c.iban), percent: c.goalAmount ? Math.min(100, Math.round((c.raised / c.goalAmount) * 100)) : 0 };
  if (!withBank) { delete out.iban; delete out.ibanFormatted; delete out.accountName; delete out.bankName; }
  return out;
}
const wallEntry = (d) => ({ name: d.anonymous || !d.name ? null : d.name, message: d.message, at: d.confirmedAt });

async function tellAdmins(type, data, link) {
  const admins = await UserModel.findAll({ role: 'ADMIN' }).catch(() => []);
  await Promise.all((admins || []).map((a) => Notifications.create(a.id, type, data, link).catch(() => null)));
}

// --------------------------------------------------------------- public
router.get('/api/campaigns', async (req, res, next) => {
  try {
    const list = (await Campaigns.list()).filter((c) => isAdmin(req) || c.status !== 'DRAFT');
    return res.json({ success: true, campaigns: list.map((c) => publicCampaign(c, false)), canCreate: isAdmin(req) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/campaigns/:id', async (req, res, next) => {
  try {
    const c = await Campaigns.find(req.params.id);
    if (!c || (c.status === 'DRAFT' && !isAdmin(req))) return bad(res, 'Campaign not found.', 404);
    const confirmed = await Donations.forCampaign(c.id, { status: 'CONFIRMED' });
    const mine = req.user ? (await Donations.forCampaign(c.id)).filter((d) => d.userId === String(req.user.id)).map((d) => ({ amount: d.amount, reference: d.reference, status: d.status, createdAt: d.createdAt })) : [];
    return res.json({
      success: true,
      campaign: publicCampaign(c, true),
      wall: confirmed.slice(0, 60).map(wallEntry),
      myPledges: mine,
      canManage: isAdmin(req)
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/campaigns/:id/pledges', pledgeLimit, async (req, res, next) => {
  try {
    const c = await Campaigns.find(req.params.id);
    if (!c || c.status === 'DRAFT') return bad(res, 'Campaign not found.', 404);
    if (c.status !== 'ACTIVE') return bad(res, 'This campaign has ended.', 409);
    const body = req.body || {};
    const amount = money(body.amount);
    if (!(amount >= MIN)) return bad(res, `The smallest amount is ${MIN} TL.`);
    if (amount > MAX) return bad(res, 'For a gift this large, please contact the school directly.');
    const message = String(body.message || '').replace(/\s+/g, ' ').trim();
    if (message.length > 300) return bad(res, 'The message can be at most 300 characters.');
    let name = req.user ? req.user.name : String(body.name || '').trim().replace(/\s+/g, ' ');
    let email = req.user ? req.user.email : String(body.email || '').trim().toLowerCase();
    if (!req.user) {
      if (name.length < 2 || name.length > 160) return bad(res, 'Write your name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) return bad(res, 'Write a valid email address, so we can thank you.');
    }
    const d = await Donations.create({
      campaignId: c.id, userId: req.user ? String(req.user.id) : null, name, email, amount,
      anonymous: body.anonymous === true, message
    });
    await tellAdmins('donation_pledged', { campaignId: c.id, title: c.title, amount, reference: d.reference }, `/give/${encodeURIComponent(c.id)}?manage=1`);
    return res.status(201).json({
      success: true,
      pledge: { amount: d.amount, reference: d.reference, status: d.status },
      payment: { bankName: c.bankName, accountName: c.accountName, iban: c.iban, ibanFormatted: formatIban(c.iban), paymentUrl: c.paymentUrl, currency: c.currency }
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/me/donations', signedIn, async (req, res, next) => {
  try {
    return res.json({ success: true, donations: await Donations.listForUser(req.user.id) });
  } catch (err) {
    return next(err);
  }
});

// --------------------------------------------------------------- admin
router.post('/api/admin/campaigns', admin, async (req, res, next) => {
  try {
    const { value, error } = validateCampaign(req.body || {});
    if (error) return bad(res, error);
    return res.status(201).json({ success: true, campaign: publicCampaign(await Campaigns.create(value, req.user.id), true) });
  } catch (err) {
    return next(err);
  }
});

router.patch('/api/admin/campaigns/:id', admin, async (req, res, next) => {
  try {
    const current = await Campaigns.find(req.params.id);
    if (!current) return bad(res, 'Campaign not found.', 404);
    // The stored status, not the one shown after the end date.
    const { value, error } = validateCampaign({ ...current, ...(req.body || {}) });
    if (error) return bad(res, error);
    return res.json({ success: true, campaign: publicCampaign(await Campaigns.update(current.id, value), true) });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/admin/campaigns/:id', admin, async (req, res, next) => {
  try {
    const c = await Campaigns.find(req.params.id);
    if (!c) return bad(res, 'Campaign not found.', 404);
    if (c.donorCount > 0) return bad(res, 'This campaign has confirmed donations, so it is kept as a record. Close it instead.', 409);
    await Campaigns.delete(c.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/campaigns/:id/donations', admin, async (req, res, next) => {
  try {
    const c = await Campaigns.find(req.params.id);
    if (!c) return bad(res, 'Campaign not found.', 404);
    return res.json({ success: true, donations: await Donations.forCampaign(c.id) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/campaigns/:id/donations.csv', admin, async (req, res, next) => {
  try {
    const c = await Campaigns.find(req.params.id);
    if (!c) return bad(res, 'Campaign not found.', 404);
    const rows = await Donations.forCampaign(c.id);
    Audit.add({ actorUserId: req.user.id, actorName: req.user.name, action: 'export.download', targetType: 'campaign', targetId: c.id, summary: `Downloaded donations of "${c.title}" (${rows.length} rows)`, ip: req.ip })
      .catch((err) => console.error('⚠️ Audit log write failed:', err.message));
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="campaign-${c.id}-donations.csv"`);
    return res.send(stringify(rows, [
      ['Reference', 'reference'], ['Status', 'status'], ['Amount', (d) => d.amount.toFixed(2)], ['Name', 'name'], ['Email', 'email'],
      ['Anonymous', (d) => (d.anonymous ? 'yes' : 'no')], ['Message', 'message'], ['Pledged at', 'createdAt'], ['Confirmed at', 'confirmedAt']
    ]));
  } catch (err) {
    return next(err);
  }
});

async function decide(req, res, next, status) {
  try {
    const d = await Donations.find(req.params.id);
    if (!d) return bad(res, 'Donation not found.', 404);
    const updated = await Donations.setStatus(d.id, status, req.user.id);
    if (status === 'CONFIRMED' && d.status !== 'CONFIRMED' && d.userId) {
      const c = await Campaigns.find(d.campaignId);
      await Notifications.create(d.userId, 'donation_confirmed', { campaignId: d.campaignId, title: c ? c.title : '', amount: d.amount }, `/give/${encodeURIComponent(d.campaignId)}`).catch(() => null);
    }
    return res.json({ success: true, donation: updated, campaign: publicCampaign(await Campaigns.find(d.campaignId), true) });
  } catch (err) {
    return next(err);
  }
}
router.post('/api/admin/donations/:id/confirm', admin, (req, res, next) => decide(req, res, next, 'CONFIRMED'));
router.post('/api/admin/donations/:id/cancel', admin, (req, res, next) => decide(req, res, next, 'CANCELLED'));

module.exports = router;
module.exports.Donations = Donations;
module.exports.validIban = validIban;
