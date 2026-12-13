const Users = require('../models/Users');
const AdminAuditLog = require('../models/AdminAuditLog');
const Joi = require('joi');
const bcrypt = require('bcrypt');
const { getUserRole } = require('../utils/userRole');

const createAdminSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120).required(),
  email: Joi.string().trim().email({ tlds: { allow: false } }).lowercase().max(254).required(),
  password: Joi.string().min(8).max(72).required(),
}).unknown(false);

function findUserByEmail(email) {
  const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Users.findOne({
    email: { $regex: `^${escapedEmail}$`, $options: 'i' },
  });
}

async function createAdminAccount(req, res) {
  const { error, value } = createAdminSchema.validate(req.body, { abortEarly: true });
  if (error) {
    return res.status(400).json({ successful: false, msg: error.details[0].message });
  }
  if (req.isSuperAdmin !== true) {
    return res.status(403).json({
      successful: false,
      msg: 'Only the superadministrator can create administrator accounts',
    });
  }
  if (Buffer.byteLength(value.password, 'utf8') > 72) {
    return res.status(400).json({
      successful: false,
      msg: 'Password must be no more than 72 bytes',
    });
  }

  try {
    if (await findUserByEmail(value.email)) {
      return res.status(409).json({
        successful: false,
        msg: 'An account with this email already exists',
      });
    }

    const user = await Users.create({
      name: value.name,
      email: value.email,
      pwd: await bcrypt.hash(value.password, 12),
      isAdmin: true,
    });

    try {
      await AdminAuditLog.create({
        actorUser: req.userId,
        action: 'admin.created',
        targetType: 'user',
        targetId: String(user._id),
        before: { exists: false },
        after: { role: 'admin' },
      });
    } catch (auditError) {
      console.error('Admin account creation audit write failed', {
        actorUserId: String(req.userId),
        targetUserId: String(user._id),
        error: auditError.name || 'Error',
      });
      return res.status(500).json({
        successful: false,
        msg: 'The administrator account was created, but its audit record could not be saved. Reload and verify the account.',
      });
    }

    return res.status(201).json({
      successful: true,
      msg: 'Administrator account created successfully',
      data: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: getUserRole(user),
        isAdmin: user.isAdmin === true,
        isSuperAdmin: user.isSuperAdmin === true,
      },
    });
  } catch (createError) {
    if (createError.code === 11000) {
      return res.status(409).json({
        successful: false,
        msg: 'An account with this email already exists',
      });
    }
    console.error('Admin account creation failed', { error: createError.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to create the administrator account right now',
    });
  }
}

module.exports = { createAdminAccount };
