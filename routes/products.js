const express = require('express');
const route = express.Router();
const upload = require('../middleware/imageSaver');

const {
  getAllProducts,
  getProductById,
  addProduct,
  updateProduct,
  deleteProduct,
  deleteProductImage,
  matchWithTarget,
  getProductsByCategory,
  getFeatured,
} = require('../controllers/productsController.js');

const { verifyAdmin } = require('../middleware/verifyUser');
const productValidation = require('../middleware/productValidation');
const { uploadLimiter } = require('../middleware/rateLimits');

// Users
route.get('/', getAllProducts);
route.get('/featured', getFeatured);
route.get('/search/:target', matchWithTarget);
route.get('/:category', getProductsByCategory);
route.get('/item/:id', getProductById);

// Admin
route.post('/', uploadLimiter, verifyAdmin, upload.array('images', 10), productValidation, addProduct);
route.patch('/:id', uploadLimiter, verifyAdmin, upload.array('images', 10), updateProduct);
route.delete('/:id/images/:index', verifyAdmin, deleteProductImage);
route.delete('/:id', verifyAdmin, deleteProduct);

module.exports = route;
