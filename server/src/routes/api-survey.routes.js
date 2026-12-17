const express = require('express');
const router = express.Router();
const { signedIn, admin, isAdmin } = require('../middlewares/guards');
const { rateLimit } = require('../middlewares/security');
const Surveys = require('../models/survey.model');
const UserModel = require('../models/user.model');
const Notifications = require('../models/notification.model');
const Audit = require('../models/audit.model');
const { stringify } = require('../utils/csv');

/**
 * Surveys. Admins write and open them; members of the chosen audience answer.
 *
 *   GET    /api/surveys                       open and closed surveys for me (admins also see drafts)
 *   GET    /api/surveys/:id                   the survey, my answers, and results when I may see them
 *   PUT    /api/surveys/:id/response          { answers: { q1: 0, q2: [1,2], q3: 4, q4: "text" } }
 *   POST   /api/admin/surveys                 { title, description, questions[], audience, anonymous, resultsPublic, closesAt }
 *   PATCH  /api/admin/surveys/:id             same fields; questions are fixed once someone has answered
 *   POST   /api/admin/surveys/:id/open        opens it (members of the audience are notified the first time)
 *   POST   /api/admin/surveys/:id/close
 *   DELETE /api/admin/surveys/:id
 *   GET    /api/admin/surveys/:id/export.csv  one row per answer; names only when the survey is not anonymous
 *
 * Answers: single → option index, multi → option indexes, scale → 1..5, text → string.
 * Members see results (counts, never names) when the survey shares them and they have
 * answered or it has closed.
 */

const bad = (res, error, status = 400) => res.status(status).json({ success: false, error });
const answerLimit = rateLimit({ name: 'survey-answer', windowMs: 60 * 1000, max: 20, key: (req) => String(req.user ? req.user.id : '') });

const MAX_QUESTIONS = 20;
const MAX_OPTIONS = 10;
const SCALE = [1, 2, 3, 4, 5];
const ROLE_OF = { ALUMNI: 'ALUMNI', STUDENTS: 'STUDENT' };

function inAudience(req, s) {
  if (isAdmin(req)) return true;
  if (s.audience === 'ALL') return true;
  return String(req.user && req.user.role).toUpperCase() === ROLE_OF[s.audience];
}

/** @returns {{ value?: object, error?: string }} */
function validate(body) {
  const title = String(body.title || '').trim().replace(/\s+/g, ' ');
  if (title.length < 5) return { error: 'Give the survey a title (at least 5 characters).' };
  if (title.length > 200) return { error: 'The title can be at most 200 characters.' };
  const description = String(body.description || '').replace(/\r\n/g, '\n').trim();
  if (description.length > 2000) return { error: 'The description can be at most 2000 characters.' };
  const audience = String(body.audience || 'ALL').toUpperCase();
  if (!Surveys.AUDIENCES.includes(audience)) return { error: 'Choose who the survey is for.' };
  let closesAt = null;
  if (body.closesAt) {
    const d = new Date(body.closesAt);
    if (Number.isNaN(d.getTime())) return { error: 'The closing date is not a valid date.' };
    if (d <= new Date()) return { error: 'The closing date must be in the future.' };
    closesAt = d.toISOString();
  }
  const raw = Array.isArray(body.questions) ? body.questions : [];
  if (!raw.length) return { error: 'Add at least one question.' };
  if (raw.length > MAX_QUESTIONS) return { error: `A survey can have at most ${MAX_QUESTIONS} questions.` };
  const questions = [];
  for (let i = 0; i < raw.length; i++) {
    const q = raw[i] || {};
    const n = i + 1;
    const type = String(q.type || '').toLowerCase();
    if (!Surveys.TYPES.includes(type)) return { error: `Question ${n}: choose a question type.` };
    const text = String(q.text || '').trim().replace(/\s+/g, ' ');
    if (text.length < 2) return { error: `Question ${n}: write the question.` };
    if (text.length > 300) return { error: `Question ${n}: the question can be at most 300 characters.` };
    const out = { id: 'q' + n, type, text, required: q.required !== false };
    if (type === 'single' || type === 'multi') {
      const options = (Array.isArray(q.options) ? q.options : []).map((o) => String(o || '').trim().replace(/\s+/g, ' ')).filter(Boolean);
      if (options.length < 2) return { error: `Question ${n}: give at least two choices.` };
      if (options.length > MAX_OPTIONS) return { error: `Question ${n}: at most ${MAX_OPTIONS} choices.` };
      if (options.some((o) => o.length > 120)) return { error: `Question ${n}: a choice can be at most 120 characters.` };
      if (new Set(options.map((o) => o.toLocaleLowerCase('tr'))).size !== options.length) return { error: `Question ${n}: the same choice is listed twice.` };
      out.options = options;
    }
    if (type === 'scale') {
      out.low = String(q.low || '').trim().slice(0, 40);
      out.high = String(q.high || '').trim().slice(0, 40);
    }
    questions.push(out);
  }
  return {
    value: { title, description, audience, closesAt, questions, anonymous: body.anonymous !== false, resultsPublic: body.resultsPublic !== false }
  };
}

/** @returns {{ value?: object, error?: string }} */
function validateAnswers(survey, raw) {
  const given = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const answers = {};
  for (const [i, q] of survey.questions.entries()) {
    const n = i + 1;
    const v = given[q.id];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (empty) {
      if (q.required) return { error: `Please answer question ${n}.`, question: q.id };
      continue;
    }
    if (q.type === 'single') {
      const k = Number(v);
      if (!Number.isInteger(k) || k < 0 || k >= q.options.length) return { error: `Question ${n}: choose one of the options.`, question: q.id };
      answers[q.id] = k;
    } else if (q.type === 'multi') {
      const list = [...new Set((Array.isArray(v) ? v : [v]).map(Number))];
      if (list.some((k) => !Number.isInteger(k) || k < 0 || k >= q.options.length)) return { error: `Question ${n}: choose from the options.`, question: q.id };
      answers[q.id] = list.sort((a, b) => a - b);
    } else if (q.type === 'scale') {
      const k = Number(v);
      if (!SCALE.includes(k)) return { error: `Question ${n}: choose a number from 1 to 5.`, question: q.id };
      answers[q.id] = k;
    } else {
      const t = String(v).replace(/\r\n/g, '\n').trim();
      if (!t) {
        if (q.required) return { error: `Please answer question ${n}.`, question: q.id };
        continue;
      }
      if (t.length > 1000) return { error: `Question ${n}: the answer can be at most 1000 characters.`, question: q.id };
      answers[q.id] = t;
    }
  }
  return { value: answers };
}

/** Counts per question. Text answers are listed without who wrote them, in random order. */
function tally(survey, responses) {
  return survey.questions.map((q) => {
    const given = responses.map((r) => r.answers[q.id]).filter((v) => v !== undefined && v !== null && v !== '');
    const out = { id: q.id, type: q.type, answered: given.length };
    if (q.type === 'single' || q.type === 'multi') {
      out.counts = q.options.map((_, k) => given.filter((v) => (Array.isArray(v) ? v.includes(k) : v === k)).length);
    } else if (q.type === 'scale') {
      out.counts = SCALE.map((k) => given.filter((v) => v === k).length);
      out.average = given.length ? Math.round((given.reduce((a, b) => a + Number(b), 0) / given.length) * 10) / 10 : null;
    } else {
      const texts = given.map(String);
      for (let i = texts.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [texts[i], texts[j]] = [texts[j], texts[i]];
      }
      out.texts = texts.slice(0, 300);
    }
    return out;
  });
}

/** Compares questions field by field (PostgreSQL stores JSON keys in its own order). */
function sameQuestions(a, b) {
  const canon = (list) => JSON.stringify((list || []).map((q) => [q.id, q.type, q.text, q.required !== false, q.options || null, q.low || '', q.high || '']));
  return canon(a) === canon(b);
}

function canSeeResults(req, s, answered) {
  if (isAdmin(req)) return true;
  return s.resultsPublic && (answered || s.status === 'CLOSED');
}

function view(req, s, extra = {}) {
  const out = { ...s, ...extra };
  delete out.createdBy;
  if (!isAdmin(req)) {
    delete out.updatedAt;
  }
  return out;
}

async function notifyAudience(s, req) {
  const data = { surveyId: s.id, title: s.title };
  const link = `/surveys/${encodeURIComponent(s.id)}`;
  if (s.audience === 'ALL') {
    await Notifications.createForEveryone('survey', data, link, { exceptUserId: req.user.id }).catch(() => null);
    return;
  }
  const users = await UserModel.findAll({ role: ROLE_OF[s.audience] }).catch(() => []);
  await Promise.all((users || []).filter((u) => String(u.id) !== String(req.user.id))
    .map((u) => Notifications.create(u.id, 'survey', data, link).catch(() => null)));
}

router.get('/api/surveys', signedIn, async (req, res, next) => {
  try {
    const all = await Surveys.list();
    const answered = await Surveys.answeredBy(req.user.id);
    const list = all
      .filter((s) => isAdmin(req) || (s.status !== 'DRAFT' && inAudience(req, s)))
      .map((s) => view(req, s, { answered: answered.has(s.id), questionCount: s.questions.length, questions: undefined }));
    return res.json({ success: true, surveys: list, canCreate: isAdmin(req) });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/surveys/:id', signedIn, async (req, res, next) => {
  try {
    const s = await Surveys.findById(req.params.id);
    if (!s || (!isAdmin(req) && (s.status === 'DRAFT' || !inAudience(req, s)))) return bad(res, 'Survey not found.', 404);
    const mine = await Surveys.responseOf(s.id, req.user.id);
    const showResults = canSeeResults(req, s, Boolean(mine));
    const results = showResults ? tally(s, await Surveys.allResponses(s.id)) : null;
    return res.json({
      success: true,
      survey: view(req, s, { answered: Boolean(mine), canAnswer: s.status === 'OPEN' && inAudience(req, s), canManage: isAdmin(req) }),
      myAnswers: mine ? mine.answers : null,
      results
    });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/surveys/:id/response', signedIn, answerLimit, async (req, res, next) => {
  try {
    const s = await Surveys.findById(req.params.id);
    if (!s || (!isAdmin(req) && (s.status === 'DRAFT' || !inAudience(req, s)))) return bad(res, 'Survey not found.', 404);
    if (s.status !== 'OPEN') return bad(res, 'This survey is closed.', 409);
    const { value, error, question } = validateAnswers(s, (req.body || {}).answers);
    if (error) return res.status(400).json({ success: false, error, question });
    const first = await Surveys.respond(s.id, req.user.id, value);
    const fresh = await Surveys.findById(s.id);
    const results = canSeeResults(req, fresh, true) ? tally(fresh, await Surveys.allResponses(s.id)) : null;
    return res.status(first ? 201 : 200).json({ success: true, first, survey: view(req, fresh, { answered: true, canAnswer: true, canManage: isAdmin(req) }), myAnswers: value, results });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/surveys', admin, async (req, res, next) => {
  try {
    const { value, error } = validate(req.body || {});
    if (error) return bad(res, error);
    const s = await Surveys.create({ ...value, createdBy: req.user.id });
    return res.status(201).json({ success: true, survey: s });
  } catch (err) {
    return next(err);
  }
});

router.patch('/api/admin/surveys/:id', admin, async (req, res, next) => {
  try {
    const current = await Surveys.findById(req.params.id);
    if (!current) return bad(res, 'Survey not found.', 404);
    const body = req.body || {};
    // A closing date that has already passed stays as it is unless a new one is sent.
    const keepClose = body.closesAt === undefined;
    const { value, error } = validate({ ...current, ...body, closesAt: keepClose ? null : body.closesAt });
    if (error) return bad(res, error);
    if (keepClose) value.closesAt = current.closesAt;
    if (current.responseCount > 0 && sameQuestions(value.questions, current.questions) === false) {
      return bad(res, 'People have already answered, so the questions can no longer change. You can still edit the title, description and closing date.', 409);
    }
    const s = await Surveys.update(current.id, value);
    return res.json({ success: true, survey: s });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/surveys/:id/open', admin, async (req, res, next) => {
  try {
    const current = await Surveys.findById(req.params.id);
    if (!current) return bad(res, 'Survey not found.', 404);
    const s = await Surveys.setStatus(current.id, 'OPEN');
    // Members hear about it the first time it opens, not when it is reopened.
    if (!current.openedAt) await notifyAudience(s, req);
    return res.json({ success: true, survey: s, notified: !current.openedAt });
  } catch (err) {
    return next(err);
  }
});

router.post('/api/admin/surveys/:id/close', admin, async (req, res, next) => {
  try {
    const current = await Surveys.findById(req.params.id);
    if (!current) return bad(res, 'Survey not found.', 404);
    const s = await Surveys.setStatus(current.id, 'CLOSED');
    return res.json({ success: true, survey: s });
  } catch (err) {
    return next(err);
  }
});

router.delete('/api/admin/surveys/:id', admin, async (req, res, next) => {
  try {
    const current = await Surveys.findById(req.params.id);
    if (!current) return bad(res, 'Survey not found.', 404);
    await Surveys.delete(current.id);
    return res.json({ success: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/api/admin/surveys/:id/export.csv', admin, async (req, res, next) => {
  try {
    const s = await Surveys.findById(req.params.id);
    if (!s) return bad(res, 'Survey not found.', 404);
    let responses = await Surveys.allResponses(s.id);
    const columns = [];
    if (!s.anonymous) {
      const users = new Map();
      for (const r of responses) users.set(r.userId, await UserModel.findById(r.userId).catch(() => null));
      responses = responses.map((r) => ({ ...r, user: users.get(r.userId) }));
      columns.push(['Name', (r) => (r.user ? r.user.name : '')], ['Email', (r) => (r.user ? r.user.email : '')], ['Answered at', 'updatedAt']);
    } else {
      // No order or time that could point back to a person.
      responses = responses.map((r) => ({ answers: r.answers })).sort(() => Math.random() - 0.5);
    }
    for (const q of s.questions) {
      columns.push([q.text, (r) => {
        const v = r.answers[q.id];
        if (v === undefined || v === null) return '';
        if (q.type === 'single') return q.options[v] ?? '';
        if (q.type === 'multi') return (Array.isArray(v) ? v : [v]).map((k) => q.options[k]).filter(Boolean).join('; ');
        return String(v);
      }]);
    }
    Audit.add({
      actorUserId: req.user.id, actorName: req.user.name, action: 'export.download', targetType: 'survey', targetId: s.id,
      summary: `Downloaded answers to survey "${s.title}" (${responses.length} rows)`, ip: req.ip
    }).catch((err) => console.error('⚠️ Audit log write failed:', err.message));
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="survey-${s.id}-answers.csv"`);
    return res.send(stringify(responses, columns));
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
