const express = require('express');
const path = require('path');
const router = express.Router();
const { ApiMailController } = require('../controllers');
const { requireRole } = require('../middlewares');

/**
 * Admin Mailtrap Test Page & API Routes
 */
router.get('/admin/mail', (req, res) => {
  res.sendFile(path.resolve(__dirname, '../../../client/public/admin-mail.html'));
});

router.get('/api/admin/mail/config', requireRole('ADMIN'), ApiMailController.getConfig);
router.get('/api/admin/mail/history', requireRole('ADMIN'), ApiMailController.getHistory);
router.post('/api/admin/mail/test', requireRole('ADMIN'), ApiMailController.sendTest);

module.exports = router;
