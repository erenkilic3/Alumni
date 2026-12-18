/**
 * Tools for the person who posted a job: private notes on applicants and a CSV of everyone who applied.
 * Notes are never shown to the applicant (the application endpoints do not return them).
 *
 *   GET /api/jobs/:id/applicant-notes          { notes: { [applicationId]: text } }  (poster, admin)
 *   PUT /api/applications/:id/note             { note }                               (poster, admin)
 *   GET /api/jobs/:id/applications.csv         every applicant with status and note   (poster, admin)
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const { ownsJob, ownsApplicationJob } = require('../middlewares/guards');
const ApplicationModel = require('../models/application.model');
const JobPostingModel = require('../models/job-posting.model');

const MAX_NOTE = 2000;
const memNotes = new Map(); // applicationId → note, when there is no database

async function notesFor(appIds) {
  const out = {};
  if (!appIds.length) return out;
  if (db.isDbConnected) {
    const res = await db.query('SELECT id, poster_note FROM applications WHERE id = ANY($1::text[]) AND poster_note IS NOT NULL', [appIds.map(String)]);
    res.rows.forEach((r) => { if (r.poster_note) out[String(r.id)] = r.poster_note; });
    return out;
  }
  appIds.forEach((id) => { if (memNotes.get(String(id))) out[String(id)] = memNotes.get(String(id)); });
  return out;
}

router.get('/api/jobs/:id/applicant-notes', ownsJob, async (req, res, next) => {
  try {
    const apps = (await ApplicationModel.findByJobId(req.params.id)) || [];
    return res.json({ success: true, notes: await notesFor(apps.map((a) => a.id)) });
  } catch (err) {
    return next(err);
  }
});

router.put('/api/applications/:id/note', ownsApplicationJob, async (req, res, next) => {
  try {
    const app = await ApplicationModel.findById(req.params.id);
    if (!app) return res.status(404).json({ success: false, error: 'Application not found.' });
    const note = String((req.body && req.body.note) || '').trim();
    if (note.length > MAX_NOTE) return res.status(400).json({ success: false, error: `Notes can be at most ${MAX_NOTE} characters.` });
    if (db.isDbConnected) await db.query('UPDATE applications SET poster_note = $2 WHERE id = $1', [String(app.id), note || null]);
    else if (note) memNotes.set(String(app.id), note);
    else memNotes.delete(String(app.id));
    return res.json({ success: true, note });
  } catch (err) {
    return next(err);
  }
});

const STATUS = { PENDING: 'New', REVIEWING: 'In review', SHORTLISTED: 'Shortlisted', ACCEPTED: 'Accepted', REJECTED: 'Not selected' };
// Cells starting with = + - @ would run as formulas in a spreadsheet; prefix them with a quote.
const cell = (v) => {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

router.get('/api/jobs/:id/applications.csv', ownsJob, async (req, res, next) => {
  try {
    const job = await JobPostingModel.findById(req.params.id);
    if (!job) return res.status(404).json({ success: false, error: 'Job not found.' });
    const apps = (await ApplicationModel.findByJobId(job.id)) || [];
    const notes = await notesFor(apps.map((a) => a.id));
    const rows = [['Name', 'Email', 'Status', 'Applied', 'Your note', 'Their note', 'CV / portfolio link']];
    apps.forEach((a) => rows.push([
      a.applicantName, a.applicantEmail, STATUS[String(a.status || 'PENDING').toUpperCase()] || a.status,
      String(a.createdAt || '').slice(0, 10), notes[a.id] || '', a.coverLetter || '', a.resumeUrl || ''
    ]));
    const slug = String(job.title || 'job').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'job';
    res.setHeader('Content-Disposition', `attachment; filename="applicants-${slug}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/csv; charset=utf-8');
    // BOM so Excel opens Turkish letters correctly.
    return res.send('﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n');
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
