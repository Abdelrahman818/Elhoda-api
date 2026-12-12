const express = require('express');
const route = express.Router();

const {
  createUser,
  getAllUsers,
  modifyUser,
  updateUserRole,
  getMatchedUsers,
  filteredUsers,
  getUserInfo,
  updateProfile,
  deleteUser
} = require('../controllers/usersController');

const {
  verifyAdmin,
  authorizingUser
} = require('../middleware/verifyUser');

route.post('/', verifyAdmin, createUser);
route.get('/', verifyAdmin, getAllUsers);
route.get('/search/:search', verifyAdmin, getMatchedUsers);
route.get('/filter', verifyAdmin, filteredUsers);
route.get('/userInfo', authorizingUser, getUserInfo);

// Profile route must come before /:id to avoid route conflicts
route.patch('/profile', authorizingUser, updateProfile);
route.patch('/:id/role', verifyAdmin, updateUserRole);
route.patch('/:id', verifyAdmin, modifyUser);
route.delete('/:id', verifyAdmin, deleteUser);

module.exports = route;
