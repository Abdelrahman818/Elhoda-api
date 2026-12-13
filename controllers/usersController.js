const Users = require('../models/Users');
const AdminAuditLog = require('../models/AdminAuditLog');
const Joi = require('joi');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const { getUserRole } = require('../utils/userRole');
const {
  parsePagination,
  applyPagination,
  createPage,
  escapeSearchTerm,
} = require('../utils/pagination');

const passwordHashRounds = 12;

const createUserSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120).required(),
  email: Joi.string().trim().email({ tlds: { allow: false } }).lowercase().max(254).required(),
  password: Joi.string().min(8).max(72).required(),
  role: Joi.valid('admin').required(),
}).unknown(false);

function findUserByEmail(email) {
  const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Users.findOne({
    email: { $regex: `^${escapedEmail}$`, $options: 'i' },
  });
}

async function createUser(req, res) {
  const { error, value } = createUserSchema.validate(req.body, { abortEarly: true });
  if (error) {
    return res.status(400).json({ successful: false, msg: error.details[0].message });
  }
  if (req.isSuperAdmin !== true) {
    return res.status(403).json({
      successful: false,
      msg: 'Only the superadministrator can create accounts',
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
      pwd: await bcrypt.hash(value.password, passwordHashRounds),
      isAdmin: true,
    });

    try {
      await AdminAuditLog.create({
        actorUser: req.userId,
        action: 'user.created',
        targetType: 'user',
        targetId: String(user._id),
        before: { exists: false },
        after: { role: 'admin' },
      });
    } catch (auditError) {
      console.error('Admin user creation audit write failed', {
        actorUserId: String(req.userId),
        targetUserId: String(user._id),
        error: auditError.name || 'Error',
      });
      return res.status(500).json({
        successful: false,
        msg: 'The account was created, but its audit record could not be saved. Reload and verify the account.',
      });
    }

    return res.status(201).json({
      successful: true,
      msg: 'User created successfully',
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
    console.error('Admin user creation failed', { error: createError.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to create the account right now',
    });
  }
}

/**
 * @method GET
 * @description This method gets all users in the database
 * @access Private
 */
function buildUserFilter(query, searchOverride) {
  const { roleFilter, statusFilter } = query;
  const search = searchOverride === undefined ? query.search : searchOverride;
  if (roleFilter && !['all', 'admin', 'client', 'customer'].includes(roleFilter)) {
    const error = new Error('Invalid role filter');
    error.statusCode = 400;
    throw error;
  }
  if (statusFilter && !['all', 'active', 'suspended', 'inactive'].includes(statusFilter)) {
    const error = new Error('Invalid status filter');
    error.statusCode = 400;
    throw error;
  }
  if (search !== undefined && typeof search !== 'string') {
    const error = new Error('Invalid search term');
    error.statusCode = 400;
    throw error;
  }

  const filter = { isSuperAdmin: { $ne: true } };
  if (roleFilter === 'admin') filter.isAdmin = true;
  if (roleFilter === 'client' || roleFilter === 'customer') {
    filter.isAdmin = { $ne: true };
  }
  if (statusFilter === 'active') filter.isActive = { $ne: false };
  if (statusFilter === 'suspended' || statusFilter === 'inactive') {
    filter.isActive = false;
  }
  if (search?.trim()) {
    const escapedSearch = escapeSearchTerm(search.trim());
    filter.$or = [
      { name: { $regex: escapedSearch, $options: 'i' } },
      { email: { $regex: escapedSearch, $options: 'i' } },
    ];
  }
  return filter;
}

async function listUsers(req, res, searchOverride) {
  try {
    const filter = buildUserFilter(req.query, searchOverride);
    const pagination = parsePagination(req.query);
    const users = await applyPagination(
      Users.find(filter).select('-pwd'),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    const result = createPage(users, pagination);
    return res.status(200).json({
      successful: true,
      ...result,
      data: result.data.map((user) => ({
        ...(typeof user.toJSON === 'function' ? user.toJSON() : user),
        role: getUserRole(user),
      })),
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode ? error.message : 'Unable to retrieve users right now',
    });
  }
}

function getAllUsers(req, res) {
  return listUsers(req, res);
}

/**
 * @method PATCH
 * @description Updates a user's administrator role
 * @access Private (Superadministrator only)
 */
async function updateUserRole(req, res) {
  try {
    if (req.isSuperAdmin !== true) {
      return res.status(403).json({
        successful: false,
        msg: 'Only the superadministrator can change administrator roles',
      });
    }

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ successful: false, msg: 'Invalid user ID' });
    }
    if (String(req.userId) === String(id)) {
      return res.status(409).json({
        successful: false,
        msg: 'Another administrator must change your role',
      });
    }

    const schema = Joi.object({
      role: Joi.string().valid('admin', 'client').required(),
    }).unknown(false);
    const { error, value } = schema.validate(req.body, { abortEarly: true });
    if (error) {
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });
    }

    const currentUser = await Users.findById(id).select('isAdmin isSuperAdmin');
    if (!currentUser) {
      return res.status(404).json({ successful: false, msg: 'User not found' });
    }
    if (currentUser.isSuperAdmin === true) {
      return res.status(409).json({
        successful: false,
        msg: 'The superadministrator role cannot be changed',
      });
    }

    const nextIsAdmin = value.role === 'admin';
    if (currentUser.isAdmin === nextIsAdmin) {
      return res.status(200).json({
        successful: true,
        msg: 'User role is unchanged',
        data: {
          _id: currentUser._id,
          role: getUserRole(currentUser),
          isAdmin: currentUser.isAdmin,
        },
      });
    }

    const user = await Users.findOneAndUpdate(
      {
        _id: id,
        isSuperAdmin: { $ne: true },
        ...(currentUser.isAdmin === true ? { isAdmin: true } : { isAdmin: { $ne: true } }),
      },
      { isAdmin: nextIsAdmin },
      {
      new: true,
      runValidators: true,
      }
    );
    if (!user) {
      return res.status(409).json({
        successful: false,
        msg: 'User role changed during this update. Reload and retry.',
      });
    }

    try {
      await AdminAuditLog.create({
        actorUser: req.userId,
        action: 'user.role.updated',
        targetType: 'user',
        targetId: String(user._id),
        before: { role: getUserRole(currentUser) },
        after: { role: getUserRole(user) },
      });
    } catch (auditError) {
      console.error('Admin role change audit write failed', {
        actorUserId: String(req.userId),
        targetUserId: String(user._id),
        error: auditError.name || 'Error',
      });
      return res.status(500).json({
        successful: false,
        msg: 'The role was changed, but its audit record could not be saved. Reload and verify the user.',
      });
    }

    return res.status(200).json({
      successful: true,
      msg: 'User role updated successfully',
      data: { _id: user._id, role: getUserRole(user), isAdmin: user.isAdmin },
    });
  } catch (error) {
    console.error('Admin role update failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to update user role right now',
    });
  }
}

/**
 * @method GET
 * @description This method gets only the matched users from the database
 * @access Private
 */
function getMatchedUsers(req, res) {
  return listUsers(req, res, req.params.search);
}

function filteredUsers(req, res) {
  return listUsers(req, res);
}

/**
 * @method PATCH
 * @description This method modifies the current user's profile
 * @access Private
 */
async function updateProfile(req, res) {
  try {
    const schema = Joi.object({
      name: Joi.string().trim().min(1).max(120),
      phone: Joi.string().trim().max(40).allow(null),
      address: Joi.string().trim().max(1000).allow(null),
      governorate: Joi.string().trim().max(80).allow(null),
    }).min(1).unknown(false);
    const { error, value: updates } = schema.validate(req.body, { abortEarly: true });

    if (error) {
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });
    }

    if (!req.userId) {
      return res.status(401).json({ successful: false, msg: 'Unauthorized' });
    }

    const user = await Users.findByIdAndUpdate(req.userId, updates, {
      new: true,
      runValidators: true,
    });

    if (!user) {
      return res.status(404).json({ successful: false, msg: 'User not found' });
    }

    return res.status(200).json({
      successful: true,
      msg: 'Profile updated successfully',
      data: user
    });
  } catch (error) {
    return res.status(500).json({ successful: false, msg: error.message });
  }
}

/**
 * @method GET
 * @description This method gets user's information
 * @access Public
 */
async function getUserInfo(req, res) {
  try {
    const userData = await Users.findById(req.userId).select('-pwd');
    if (!userData) {
      return res.status(404).json({
        successful: false,
        msg: 'User not found',
      });
    }
    return res.status(200).json({
      successful: true,
      data: userData,
    });
  } catch (error) {
    console.error('User profile retrieval failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to retrieve user information right now',
    });
  }
}

async function updateUserStatus(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ successful: false, msg: 'Invalid user ID' });
    }

    const schema = Joi.object({
      status: Joi.string().valid('active', 'suspended').required(),
    }).unknown(false);
    const { error, value } = schema.validate(req.body, { abortEarly: true });
    if (error) {
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });
    }

    if (String(req.userId) === String(id)) {
      return res.status(409).json({
        successful: false,
        msg: 'You cannot suspend or reactivate your own account',
      });
    }

    const target = await Users.findById(id).select('isAdmin isSuperAdmin isActive');
    if (!target) {
      return res.status(404).json({
        successful: false,
        msg: 'User not found',
      });
    }
    if (target.isSuperAdmin === true) {
      return res.status(409).json({
        successful: false,
        msg: 'The configured superadministrator cannot be suspended',
      });
    }
    if (target.isAdmin === true && req.isSuperAdmin !== true) {
      return res.status(403).json({
        successful: false,
        msg: 'Only the superadministrator can suspend administrator accounts',
      });
    }

    const nextIsActive = value.status === 'active';
    const currentIsActive = target.isActive !== false;
    if (currentIsActive === nextIsActive) {
      return res.status(200).json({
        successful: true,
        msg: 'User status is unchanged',
        data: {
          _id: target._id,
          status: currentIsActive ? 'active' : 'suspended',
          role: getUserRole(target),
        },
      });
    }

    const user = await Users.findOneAndUpdate(
      {
        _id: id,
        isSuperAdmin: { $ne: true },
        ...(target.isAdmin === true ? { isAdmin: true } : { isAdmin: { $ne: true } }),
        ...(currentIsActive ? { isActive: { $ne: false } } : { isActive: false }),
      },
      {
        $set: { isActive: nextIsActive },
        $inc: { authVersion: 1 },
      },
      { new: true, runValidators: true }
    );

    if (!user) {
      return res.status(409).json({
        successful: false,
        msg: 'User status changed during this update. Reload and retry.',
      });
    }

    try {
      await AdminAuditLog.create({
        actorUser: req.userId,
        action: 'user.status.updated',
        targetType: 'user',
        targetId: String(user._id),
        before: { status: currentIsActive ? 'active' : 'suspended' },
        after: { status: nextIsActive ? 'active' : 'suspended' },
      });
    } catch (auditError) {
      console.error('User status audit write failed', {
        actorUserId: String(req.userId),
        targetUserId: String(user._id),
        error: auditError.name || 'Error',
      });
      return res.status(500).json({
        successful: false,
        msg: 'The user status changed, but its audit record could not be saved. Reload and verify the account.',
      });
    }

    return res.status(200).json({
      successful: true,
      msg: nextIsActive ? 'User reactivated successfully' : 'User suspended successfully',
      data: {
        _id: user._id,
        status: nextIsActive ? 'active' : 'suspended',
        role: getUserRole(user),
      },
    });
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

module.exports = {
  createUser,
  getAllUsers,
  updateUserRole,
  getMatchedUsers,
  filteredUsers,
  updateProfile,
  getUserInfo,
  updateUserStatus,
};
