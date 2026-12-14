const { Router } = require('express');
const { getActivePopups } = require('../controllers/popup.controller');
const { optionalProtect } = require('../middlewares/auth');

const router = Router();

// Public: Get all active promotional popups for customers (resolves user & tier automatically when authenticated)
router.get('/active', optionalProtect, getActivePopups);

module.exports = router;
