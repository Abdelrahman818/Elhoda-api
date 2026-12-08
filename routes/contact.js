const express = require('express');
const route = express.Router();

const validateContactData = require('../middleware/contactValidation');
const { publicWriteLimiter } = require('../middleware/rateLimits');

const {
  verifyAdmin,
} = require('../middleware/verifyUser');

const {
  getAllMsgs,
  getMatchedMsgs,
  addNewMsg,
  removeMsg,
  getNewMsgs,
  markAsRead,
  getReadMsgs,
} = require('../controllers/contactController');

route.get('/', verifyAdmin, getAllMsgs);
route.get('/new', verifyAdmin, getNewMsgs);
route.get('/search/:search', verifyAdmin, getMatchedMsgs);
route.get('/read', verifyAdmin, getReadMsgs);
route.get('/:id', verifyAdmin, markAsRead);

route.post('/', publicWriteLimiter, validateContactData, addNewMsg);
route.delete('/:id', verifyAdmin, removeMsg);

module.exports = route;
