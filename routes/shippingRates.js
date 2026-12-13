const express = require('express');
const { getShippingRates } = require('../controllers/shippingRateController');

const router = express.Router();

router.get('/', getShippingRates);

module.exports = router;
