const mongoose = require('mongoose');

const schema = mongoose.Schema({
  publicId: {
    type: String,
    required: true,
    unique: true,
  },
  context: {
    type: String,
    required: true,
  },
  attempts: {
    type: Number,
    default: 0,
  },
  nextAttemptAt: {
    type: Date,
    default: Date.now,
  },
  lockedUntil: {
    type: Date,
    default: null,
  },
  lastError: {
    type: String,
    default: '',
  },
}, {
  timestamps: true,
});

schema.index({ nextAttemptAt: 1, lockedUntil: 1 });

module.exports = mongoose.model('pendingImageDeletion', schema);
