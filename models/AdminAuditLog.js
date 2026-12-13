const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  actorUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'user',
    required: true,
  },
  action: {
    type: String,
    enum: ['admin.created', 'user.created', 'user.role.updated', 'user.status.updated', 'order.status.updated'],
    required: true,
  },
  targetType: {
    type: String,
    enum: ['user', 'order'],
    required: true,
  },
  targetId: {
    type: String,
    required: true,
  },
  before: {
    type: mongoose.Schema.Types.Mixed,
    required: true,
  },
  after: {
    type: mongoose.Schema.Types.Mixed,
    required: true,
  },
}, {
  timestamps: true,
});

schema.index({ actorUser: 1, createdAt: -1 });
schema.index({ targetType: 1, targetId: 1, createdAt: -1 });

module.exports = mongoose.model('admin_audit_log', schema);
