const mongoose = require('mongoose');

const schema = mongoose.Schema({
  name: {
    type: String,
    unique: true,
  },
  image: String,
  isActive: {
    type: Boolean,
    default: true,
  },
  imgUrl: String,
  imgPublicId: String,
}, {
  timestamps: true,
});

const CatModel = mongoose.model('cat', schema);

module.exports = CatModel;
