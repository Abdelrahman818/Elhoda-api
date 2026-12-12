const Users = require('../models/Users');
const AdminAuditLog = require('../models/AdminAuditLog');
const Joi = require('joi');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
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
  isAdmin: Joi.boolean().required(),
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
      isAdmin: value.isAdmin,
    });

    try {
      await AdminAuditLog.create({
        actorUser: req.userId,
        action: 'user.created',
        targetType: 'user',
        targetId: String(user._id),
        before: { exists: false },
        after: { isAdmin: user.isAdmin === true },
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
        isAdmin: user.isAdmin === true,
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
async function getAllUsers(req, res) {
  try {
    const pagination = parsePagination(req.query);
    const users = await applyPagination(
      Users.find().select('-pwd'),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    const result = createPage(users, pagination);
    return res.status(200).json({
      successful: true,
      ...result,
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode ? error.message : 'Unable to retrieve users right now',
    });
  }
}

/**
 * @method PATCH
 * @description This method modifies a user in the database
 * @access Private
 */
async function modifyUser(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ successful: false, msg: 'Invalid user ID' });
    }

    const schema = Joi.object({
      name: Joi.string().trim().min(1).max(120),
      email: Joi.string().trim().email().lowercase().max(254),
      phone: Joi.string().trim().max(40).allow(null),
      address: Joi.string().trim().max(1000).allow(null),
      governorate: Joi.string().trim().max(80).allow(null),
      isActive: Joi.boolean(),
    }).min(1).unknown(false);
    const { error, value: updates } = schema.validate(req.body, { abortEarly: true });

    if (error) {
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });
    }

    const user = await Users.findByIdAndUpdate(id, updates, {
      new: true,
      runValidators: true,
    });

    if (!user) {
      return res.status(404).json({
        successful: false,
        msg: 'User not found',
      });
    }

    return res.status(200).json({
      successful: true,
      msg: 'User updated successfully',
    });

  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.statusCode === 400 ? error.message : 'Unable to update user right now',
    });
  }
}

async function updateUserRole(req, res) {
  try {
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
      isAdmin: Joi.boolean().required(),
    }).unknown(false);
    const { error, value } = schema.validate(req.body, { abortEarly: true });
    if (error) {
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });
    }

    const currentUser = await Users.findById(id).select('isAdmin');
    if (!currentUser) {
      return res.status(404).json({ successful: false, msg: 'User not found' });
    }

    if (currentUser.isAdmin === value.isAdmin) {
      return res.status(200).json({
        successful: true,
        msg: 'User role is unchanged',
        data: { _id: currentUser._id, isAdmin: currentUser.isAdmin },
      });
    }

    const user = await Users.findOneAndUpdate(
      { _id: id, isAdmin: currentUser.isAdmin },
      { isAdmin: value.isAdmin },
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
        before: { isAdmin: currentUser.isAdmin },
        after: { isAdmin: user.isAdmin },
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
      data: { _id: user._id, isAdmin: user.isAdmin },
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
async function getMatchedUsers(req, res) {
  try {
    const { search } = req.params;
    const pagination = parsePagination(req.query);
    const escapedSearch = escapeSearchTerm(search);
    const matchedUsers = await applyPagination(Users.find({
      $or: [
        { name: { $regex: escapedSearch, $options: 'i' } },
        { email: { $regex: escapedSearch, $options: 'i' } },
      ],
    }).select('-pwd'), pagination, { createdAt: -1, _id: -1 });
    const result = createPage(matchedUsers, pagination);
    return res.status(200).json({
      successful: true,
      ...result,
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode ? error.message : 'Unable to search users right now',
    });
  }
}

/**
 * @method GET
 * @description This method filters users by their role and ststus
 * @access Private
 */
async function filteredUsers(req, res) {
  try {
    const { roleFilter, statusFilter } = req.query;
    const pagination = parsePagination(req.query);
    if (roleFilter && !['admin', 'customer'].includes(roleFilter)) {
      return res.status(400).json({ successful: false, msg: 'Invalid role filter' });
    }
    if (statusFilter && !['active', 'inactive'].includes(statusFilter)) {
      return res.status(400).json({ successful: false, msg: 'Invalid status filter' });
    }
    let admin;
    let active;
    let filterCriteria = {};

    if (roleFilter && roleFilter === 'admin')
      admin = true;
    else if (roleFilter && roleFilter === 'customer')
      admin = false;
    if (statusFilter && statusFilter === 'active')
      active = true;
    else if (statusFilter && statusFilter === 'inactive')
      active = false;

    if (admin !== undefined)
      filterCriteria.isAdmin = admin;
    if (active !== undefined)
      filterCriteria.isActive = active;

    const filteredUsers = await applyPagination(
      Users.find(filterCriteria).select('-pwd'),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    const result = createPage(filteredUsers, pagination);

    return res.status(200).json({
      successful: true,
      ...result,
    });

  } catch (error) {
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode ? error.message : 'Unable to filter users right now',
    });
  }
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

async function deleteUser(req, res) {
  try {
    const { id } = req.params;
    const user = await Users.findByIdAndDelete(id);

    if (!user) {
      return res.status(404).json({
        successful: false,
        msg: 'User not found',
      });
    }

    return res.status(200).json({
      successful: true,
      msg: 'User deleted successfully',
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
  modifyUser,
  updateUserRole,
  getMatchedUsers,
  filteredUsers,
  updateProfile,
  getUserInfo,
  deleteUser,
};
