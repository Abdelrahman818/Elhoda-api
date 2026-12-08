const mongoose = require('mongoose');

const schema = mongoose.Schema({
  name: String,
  email: {
    type: String,
    unique: true,
  },
  firebaseUid: {
    type: String,
    unique: true,
    sparse: true,
  },
  pwd: {
    type: String,
    select: false,
  },
  isAdmin: {
    type: Boolean,
    default: false,
  },
  phone: {
    type: String,
    default: null,
  },
  address: {
    type: String,
    default: null,
  },
  governorate: {
    type: String,
    default: null,
  },
  isActive: {
    type: Boolean,
    default: true,
  }
}, {
  timestamps: true,
  toJSON: {
    transform(_document, value) {
      delete value.pwd;
      return value;
    },
  },
});

schema.index({ createdAt: -1, _id: -1 });
schema.index({ isAdmin: 1, isActive: 1, createdAt: -1, _id: -1 });

const UsersModel = mongoose.model('user', schema);

module.exports = UsersModel;
