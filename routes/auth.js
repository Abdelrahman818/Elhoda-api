const express = require('express');
const route = express.Router();

const { authorizingUser, defineRole } = require('../middleware/verifyUser');

const {
  register,
  login,
  logout,
  getCurrentUser,
} = require('../controllers/authController.js');

route.post('/signup', register);
route.post('/login', login);
route.get('/getRole', authorizingUser, defineRole);
route.get('/getCurrentUser', authorizingUser, getCurrentUser);
route.get('/firebase', authorizingUser, getCurrentUser);
route.post('/firebase', authorizingUser, getCurrentUser);
route.post('/logout', authorizingUser, logout);

module.exports = route;
