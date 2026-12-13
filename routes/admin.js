const express = require('express');
const router = express.Router();
const { verifyAdmin, verifySuperAdmin } = require('../middleware/verifyUser');
const { getDashboardStats } = require('../controllers/adminController');
const { createAdminAccount } = require('../controllers/adminAccountController');
const shippingRateValidation = require('../middleware/shippingRateValidation');
const { updateShippingRates } = require('../controllers/shippingRateController');

router.use(verifyAdmin);
router.post('/admins', verifySuperAdmin, createAdminAccount);
router.get('/stats', getDashboardStats);
router.put('/shipping-rates', shippingRateValidation, updateShippingRates);

module.exports = router;
