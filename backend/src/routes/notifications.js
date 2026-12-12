const express = require('express');
const router = express.Router();
const notificationsController = require('../controllers/notifications');
const protect = require('../middleware/protect');

router.get('/', protect, notificationsController.getNotifications);
router.get('/unread-count', protect, notificationsController.getUnreadCount);
router.patch('/read-all', protect, notificationsController.markAllAsRead);
router.patch('/:id/read', protect, notificationsController.markAsRead);

module.exports = router;
