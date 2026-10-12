const express = require('express');
const router = express.Router();
const { verifyAdmin } = require('../middleware/verifyUser');
const { getDashboardStats } = require('../controllers/adminController');
const shippingRateValidation = require('../middleware/shippingRateValidation');
const { updateShippingRates } = require('../controllers/shippingRateController');

router.get('/stats', verifyAdmin, getDashboardStats);
router.put('/shipping-rates', verifyAdmin, shippingRateValidation, updateShippingRates);

module.exports = router;
