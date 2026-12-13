const express = require('express');
const route = express.Router();

const {
  verifyAdmin,
  optionallyAuthorizingUser,
} = require('../middleware/verifyUser');
const validateCategroy = require('../middleware/categoryValidation');
const upload = require('../middleware/imageSaver');
const { uploadLimiter } = require('../middleware/rateLimits');

const {
  getAllCategories,
  addNewCategory,
  modifyCategory,
  removeCategory,
} = require('../controllers/categoryController.js');

route.get('/', optionallyAuthorizingUser, getAllCategories);
route.get('/admin/all', verifyAdmin, getAllCategories);
route.post('/', uploadLimiter, verifyAdmin, upload.single('image'), validateCategroy, addNewCategory);
route.patch('/:id', uploadLimiter, verifyAdmin, upload.single('image'), modifyCategory);
route.delete('/:id', verifyAdmin, removeCategory);

module.exports = route;
