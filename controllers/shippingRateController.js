const ShippingRates = require('../models/ShippingRates');

async function getShippingRates(req, res) {
  try {
    const config = await ShippingRates.findOne({ key: 'default' }).lean();
    return res.status(200).json({
      successful: true,
      data: config?.rates || [],
    });
  } catch (error) {
    console.error('Shipping rates retrieval failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to retrieve delivery fees right now',
    });
  }
}

async function updateShippingRates(req, res) {
  try {
    const config = await ShippingRates.findOneAndUpdate(
      { key: 'default' },
      { $set: { rates: req.body.rates } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
    return res.status(200).json({
      successful: true,
      data: config.rates,
    });
  } catch (error) {
    console.error('Shipping rates update failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to save delivery fees right now',
    });
  }
}

module.exports = {
  getShippingRates,
  updateShippingRates,
};
