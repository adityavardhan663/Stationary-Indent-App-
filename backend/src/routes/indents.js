const express = require('express');
const router = express.Router();
const indentsController = require('../controllers/indents');
const protect = require('../middleware/protect');
const allow = require('../middleware/allow');

router.post('/', protect, allow('faculty', 'staff', 'hod', 'ao', 'admin'), indentsController.createIndent);
router.get('/mine', protect, indentsController.getMyIndents);
router.get('/pending-ao', protect, allow('ao', 'admin'), indentsController.getPendingAoIndents);
router.get('/', protect, allow('storekeeper', 'admin', 'hod', 'ao'), indentsController.getAllIndents);
router.patch('/:id/hod-approve', protect, allow('hod', 'admin'), indentsController.hodApproveIndent);
router.patch('/:id/hod-reject', protect, allow('hod', 'admin'), indentsController.hodRejectIndent);
router.patch('/:id/ao-approve', protect, allow('ao', 'admin'), indentsController.aoApproveIndent);
router.patch('/:id/ao-reject', protect, allow('ao', 'admin'), indentsController.aoRejectIndent);
router.patch('/:id/approve', protect, allow('hod', 'admin'), indentsController.hodApproveIndent);
router.patch('/:id/reject', protect, allow('hod', 'ao', 'admin'), indentsController.aliasRejectIndent);
router.patch('/:id/issue', protect, allow('storekeeper', 'admin'), indentsController.issueIndent);
router.patch('/:id/cancel', protect, indentsController.cancelIndent);

module.exports = router;
