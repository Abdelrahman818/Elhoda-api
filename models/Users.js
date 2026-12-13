const mongoose = require('mongoose');

const schema = mongoose.Schema({
  name: String,
  email: {
    type: String,
    unique: true,
    required: true,
  },
  pwd: {
    type: String,
    select: false,
    required: false,
  },
  firebaseUid: {
    type: String,
    unique: true,
    sparse: true,
  },
  isAdmin: {
    type: Boolean,
    default: false,
  },
  isSuperAdmin: {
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
  },
  authVersion: {
    type: Number,
    default: 0,
    select: false,
  },
}, {
  timestamps: true,
  toJSON: {
    transform(_document, value) {
      delete value.pwd;
      delete value.firebaseUid;
      return value;
    },
  },
});

schema.index({ createdAt: -1, _id: -1 });
schema.index({ isAdmin: 1, isActive: 1, createdAt: -1, _id: -1 });

const UsersModel = mongoose.model('user', schema);

module.exports = UsersModel;
