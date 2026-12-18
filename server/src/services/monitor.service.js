/**
 * Error monitoring: records server 5xx responses, crashes and browser errors in
 * grouped form, and tells admins (in-app) when a new kind of error appears or a
 * resolved one comes back — at most once a day per error.
 */
const ErrorGroups = require('../models/error-group.model');

const NOTIFY_EVERY_MS = 24 * 60 * 60 * 1000;

async function notifyAdmins(group) {
  if (process.env.NODE_ENV === 'test' && !process.env.MONITOR_NOTIFY_IN_TESTS) return;
  if (group.notifiedAt && Date.now() - Date.parse(group.notifiedAt) < NOTIFY_EVERY_MS) return;
  const UserModel = require('../models/user.model');
  const Notifications = require('../models/notification.model');
  const admins = await UserModel.findAll({ role: 'ADMIN' }).catch(() => []);
  await Promise.all(admins.map((a) => Notifications.create(a.id, 'system_error', {
    source: group.source, message: group.message.slice(0, 160), route: group.route
  }, '/admin?tab=system').catch(() => null)));
  await ErrorGroups.markNotified(group.fingerprint);
}

/** Record an error; never throws. */
async function capture(e) {
  try {
    const { group, isNew, reopened } = await ErrorGroups.record(e);
    if (isNew || reopened) await notifyAdmins(group);
    return group;
  } catch (err) {
    console.error('⚠️ Could not record error:', err.message);
    return null;
  }
}

/** Express middleware: record every 5xx response, with the error message the handler sent. */
function serverErrors(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500 && body && typeof body === 'object') res.locals.monitorMessage = body.reason || body.error || body.message;
    return json(body);
  };
  res.on('finish', () => {
    if (res.statusCode < 500) return;
    require('./mail-health.service').noteServerError(req.originalUrl || req.url);
    const err = res.locals.monitorError;
    capture({
      source: 'server',
      method: req.method,
      route: req.originalUrl || req.url,
      status: res.statusCode,
      message: (err && err.message) || res.locals.monitorMessage || `HTTP ${res.statusCode}`,
      stack: err && err.stack,
      userAgent: req.headers['user-agent']
    });
  });
  next();
}

/** Error-handling middleware placed before the 5xx guardian: keeps the error for the record. */
function keepError(err, req, res, next) {
  res.locals.monitorError = err;
  next(err);
}

const IGNORED_CLIENT = [/ResizeObserver loop/i, /^Script error\.?$/i, /Non-Error promise rejection captured/i, /Failed to fetch|Load failed|NetworkError when attempting|network error/i, /AbortError/i];
const EXTENSION = /^(chrome|moz|safari|safari-web)-extension:/i;

/** Browser error reports (POST /api/client-errors). Returns false when ignored. */
async function captureClient(body, req) {
  const message = String((body && body.message) || '').trim();
  if (!message || IGNORED_CLIENT.some((re) => re.test(message))) return false;
  const source = String((body && body.source) || '');
  if (EXTENSION.test(source) || EXTENSION.test(String(body && body.stack || ''))) return false;
  let page = String((body && body.page) || '/');
  try { page = new URL(page, 'http://x').pathname; } catch (e) { page = '/'; }
  const where = source ? `${source.replace(/^https?:\/\/[^/]+/, '')}:${Number(body.line) || 0}` : '';
  await capture({
    source: 'client',
    method: 'PAGE',
    route: page,
    message: where ? `${message} (${where})` : message,
    stack: body && body.stack,
    userAgent: req.headers['user-agent']
  });
  return true;
}

/** Crashes outside a request. Unhandled rejections are recorded and the server keeps running. */
function watchProcess() {
  process.on('unhandledRejection', (reason) => {
    console.error('❌ Unhandled promise rejection:', reason);
    capture({ source: 'server', method: 'PROCESS', route: 'unhandledRejection', message: (reason && reason.message) || String(reason), stack: reason && reason.stack });
  });
  process.on('uncaughtException', (err) => {
    console.error('❌ Uncaught exception, restarting:', err);
    capture({ source: 'server', method: 'PROCESS', route: 'uncaughtException', message: err.message, stack: err.stack })
      .finally(() => setTimeout(() => process.exit(1), 300));
  });
}

module.exports = { capture, captureClient, serverErrors, keepError, watchProcess };
