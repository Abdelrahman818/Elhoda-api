const express = require('express');
const router = express.Router();
const { verifyAdmin, verifySuperAdmin } = require('../middleware/verifyUser');
const { getDashboardStats } = require('../controllers/adminController');
const { createAdminAccount } = require('../controllers/adminAccountController');
const shippingRateValidation = require('../middleware/shippingRateValidation');
const { updateShippingRates } = require('../controllers/shippingRateController');

router.post('/admins', verifySuperAdmin, createAdminAccount);
router.get('/stats', verifyAdmin, getDashboardStats);
router.put('/shipping-rates', verifyAdmin, shippingRateValidation, updateShippingRates);

module.exports = router;
