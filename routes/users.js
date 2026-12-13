const express = require('express');
const route = express.Router();

const {
  createUser,
  getAllUsers,
  updateUserRole,
  getMatchedUsers,
  filteredUsers,
  getUserInfo,
  updateProfile,
  updateUserStatus
} = require('../controllers/usersController');

const {
  verifyAdmin,
  verifySuperAdmin,
  authorizingUser
} = require('../middleware/verifyUser');

route.post('/', verifySuperAdmin, createUser);
route.get('/', verifyAdmin, getAllUsers);
route.get('/search/:search', verifyAdmin, getMatchedUsers);
route.get('/filter', verifyAdmin, filteredUsers);
route.get('/userInfo', authorizingUser, getUserInfo);

// Profile route must come before /:id to avoid route conflicts
route.patch('/profile', authorizingUser, updateProfile);
route.patch('/:id/role', verifySuperAdmin, updateUserRole);
route.patch('/:id/status', verifyAdmin, updateUserStatus);

module.exports = route;
