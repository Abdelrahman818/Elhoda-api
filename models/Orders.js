const mongoose = require('mongoose');
const Counter = require('./Counter');
const { ORDER_STATUSES, PAYMENT_STATUSES } = require('../utils/orderStatus');

const schema = mongoose.Schema({
  orderId: Number,
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'user',
    default: null
  },
  checkoutRequestId: {
    type: String,
    default: undefined,
  },
  name: String,
  email: String,
  phone: String,
  products: [{
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'product'
    },
    quantity: Number,
    unitPrice: Number,
    color: {
      type: String,
      default: null,
    },
    size: {
      type: String,
      default: null,
    },
  }],
  totalPrice: Number,
  subtotalPrice: Number,
  shippingFee: Number,
  governorate: String,
  notes: {
    type: String,
    default: '',
  },
  paymentMethod: String,
  paymentStatus: {
    type: String,
    default: 'unpaid',
    enum: PAYMENT_STATUSES,
  },
  orderStatus: {
    type: String,
    default: 'pending',
    enum: ORDER_STATUSES,
  },
  address: String,
}, {
  timestamps: true,
});

schema.index({ checkoutRequestId: 1 }, { unique: true, sparse: true });
schema.index({ createdAt: -1, _id: -1 });
schema.index({ user: 1, createdAt: -1, _id: -1 });
schema.index({ email: 1, createdAt: -1, _id: -1 });

// Pre-save hook to handle auto-incrementing orderId
schema.pre('save', async function (next) {
  if (!this.orderId) {
    try {
      const counter = await Counter.findOneAndUpdate(
        { id: 'orderId' },
        { $inc: { seq: 1 } },
        { new: true, upsert: true }
      );
      this.orderId = counter.seq;
    } catch (error) {
      return next(error);
    }
  }
  next();
});

const OrdersModel = mongoose.model('order', schema);

module.exports = OrdersModel;
