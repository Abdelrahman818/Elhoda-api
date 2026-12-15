const mongoose = require('mongoose');

const schema = mongoose.Schema({
  title: String,
  desc: String,
  category: String,
  price: Number,
  salePrice: Number,
  stock: {
    type: Boolean,
    default: true,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  isFeatured: {
    type: Boolean,
    default: false,
  },
  size: [String],
  sizePrices: [{
    size: String,
    price: Number,
  }],
  defaultSize: String,
  colors: [String],
  images: [String],
  imagePublicIds: {
    type: [String],
    default: [],
  },
}, {
  timestamps: true,
});

schema.index({ createdAt: -1, _id: -1 });

const ProductsModel = mongoose.model('product', schema);

module.exports = ProductsModel;
