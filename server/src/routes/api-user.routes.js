const express = require('express');
const { limits } = require('../middlewares/security');
const path = require('path');
const router = express.Router();
const { signedIn, admin, alumniOrAdmin, actAsSelf, scopeToSelf, stripRoleUnlessAdmin, ownsAlumni, ownsJob, ownsApplication, ownsApplicationJob, inApplication, isSelfOrAdmin } = require('../middlewares/guards');
const { ApiUserController, UserController } = require('../controllers');
const { requireAuth, requireRole } = require('../middlewares');

/**
 * ApiUser REST API Routes (JSON CRUD Endpoints)
 * Mapped to ApiUserController
 */

// Content-negotiating handler for /api/users (renders HTML if requested directly in a web browser)
const handleGetUsers = async (req, res) => {
  const isBrowserHtml = req.headers.accept &&
    req.headers.accept.includes('text/html') &&
    req.query.format !== 'json' &&
    !req.headers.accept.includes('application/json');

  if (isBrowserHtml) {
    return await UserController.index(req, res);
  }
  return await ApiUserController.getAll(req, res);
};

const handleCreateUser = async (req, res) => {
  const isBrowserHtml = req.headers.accept &&
    req.headers.accept.includes('text/html') &&
    !req.headers.accept.includes('application/json');

  if (isBrowserHtml) {
    return await UserController.create(req, res);
  }
  return await ApiUserController.create(req, res);
};

// GET /api/users - List all users (JSON with browser HTML fallback)
router.get('/api/users', admin, handleGetUsers);

// POST /api/users - Create new user (JSON with browser form fallback)
router.post('/api/users', admin, handleCreateUser);

// Registration endpoints
router.get('/register', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/register.html'));
});
router.post('/api/register', limits.register, ApiUserController.register);
router.post('/register', limits.register, ApiUserController.register);

// Login, Logout & Password Reset endpoints
router.get('/login', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/login.html'));
});
router.get('/reset-password', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/reset-password.html'));
});
router.post('/api/login', limits.login, ApiUserController.login);
router.post('/login', limits.login, ApiUserController.login);
router.post('/api/logout', ApiUserController.logout);
router.post('/logout', ApiUserController.logout);
router.post('/api/forgot-password', limits.passwordReset, ApiUserController.forgotPassword);
router.post('/forgot-password', limits.passwordReset, ApiUserController.forgotPassword);
router.post('/api/reset-password', limits.passwordReset, ApiUserController.resetPassword);
router.post('/reset-password', limits.passwordReset, ApiUserController.resetPassword);
router.get('/api/auth/google/config', ApiUserController.googleAuthConfig);
router.post('/api/auth/google', limits.login, ApiUserController.googleAuth);
router.get(['/api/me', '/api/auth/me'], requireAuth, ApiUserController.me);

// Admin Panel & RBAC endpoints
router.get('/nav-role.js', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/nav-role.js'));
});
router.get('/google-auth.js', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/google-auth.js'));
});
router.get('/admin', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/admin.html'));
});
router.get('/profile', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/profile.html'));
});
router.get('/student', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/student.html'));
});
router.get('/alumni-portal', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/alumni-portal.html'));
});
router.post('/api/admin/assign-me', ApiUserController.assignAdminToMe);
router.get('/api/admin/overview', requireRole('ADMIN'), ApiUserController.adminOverview);

// GET /api/users/count - Get total count of registered users
router.get('/api/users/count', admin, ApiUserController.count);

// GET /api/user/:id & /api/users/:id - Query user by ID
router.get('/api/user/:id', isSelfOrAdmin, ApiUserController.getById);
router.get('/api/users/:id', isSelfOrAdmin, ApiUserController.getById);
router.get('/user/:id', isSelfOrAdmin, ApiUserController.getById);

// PUT /api/user/:id & /api/users/:id - Full update of user by ID
router.put('/api/user/:id', isSelfOrAdmin, stripRoleUnlessAdmin, ApiUserController.update);
router.put('/api/users/:id', isSelfOrAdmin, stripRoleUnlessAdmin, ApiUserController.update);
router.put('/user/:id', isSelfOrAdmin, stripRoleUnlessAdmin, ApiUserController.update);

// PATCH /api/user/:id & /api/users/:id - Partial update of user by ID
router.patch('/api/user/:id', isSelfOrAdmin, stripRoleUnlessAdmin, ApiUserController.patch);
router.patch('/api/users/:id', isSelfOrAdmin, stripRoleUnlessAdmin, ApiUserController.patch);
router.patch('/user/:id', isSelfOrAdmin, stripRoleUnlessAdmin, ApiUserController.patch);

// DELETE /api/user/:id & /api/users/:id - Delete user by ID
router.delete('/api/user/:id', admin, ApiUserController.delete);
router.delete('/api/users/:id', admin, ApiUserController.delete);
router.delete('/user/:id', admin, ApiUserController.delete);

module.exports = router;
