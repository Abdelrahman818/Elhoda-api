const mongoose = require('mongoose');

const shippingRateSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true,
    default: 'default',
  },
  rates: [{
    governorate: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    fee: {
      type: Number,
      required: true,
      min: 0,
    },
  }],
}, {
  timestamps: true,
});

module.exports = mongoose.model('shippingrate', shippingRateSchema);
