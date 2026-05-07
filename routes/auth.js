const express = require('express');
const route = express.Router();

const {
  authorizingUser,
  defineRole,
} = require('../middleware/verifyUser');

const {
  syncUser,
  logout,
  getCurrentUser,
} = require('../controllers/authController.js');

route.post('/sync', authorizingUser, syncUser);

route.get('/getRole', defineRole);
route.get('/getCurrentUser', authorizingUser, getCurrentUser);
route.post('/logout', logout);

module.exports = route;
