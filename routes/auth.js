const express = require('express');
const route = express.Router();

const { authorizingUser, defineRole } = require('../middleware/verifyUser');

const {
  register,
  login,
  logout,
  getCurrentUser,
  exchangeFirebaseToken,
} = require('../controllers/authController.js');

route.post('/signup', register);
route.post('/login', login);
route.post('/firebase', exchangeFirebaseToken);
route.get('/getRole', authorizingUser, defineRole);
route.get('/getCurrentUser', authorizingUser, getCurrentUser);
route.post('/logout', authorizingUser, logout);

module.exports = route;
