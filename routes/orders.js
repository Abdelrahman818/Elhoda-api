const express = require('express');
const router = express.Router();

const orderValidation = require('../middleware/orderValidation');
const { verifyAdmin, authorizingUser } = require('../middleware/verifyUser');
const { guestOrderTrackingLimiter, publicWriteLimiter } = require('../middleware/rateLimits');
const {
  createOrder,
  getAllOrders,
  getUserOrders,
  getUserOrderTrackingList,
  getOrderByOrderId,
  getGuestOrderTracking,
  updateOrder,
  deleteOrder,
} = require('../controllers/orderController.js');
const { getShippingRates } = require('../controllers/shippingRateController');

router.get('/shipping-rates', verifyAdmin, getShippingRates);
// Authenticated COD checkout; prices, stock, and delivery fees are resolved by the API.
router.post('/', publicWriteLimiter, authorizingUser, orderValidation, createOrder);

// Get user orders (Logged-in user) - must come before root route
router.get('/my-orders/tracking', authorizingUser, getUserOrderTrackingList);
router.get('/my-orders', authorizingUser, getUserOrders);

router.get('/guest-track/:orderId', guestOrderTrackingLimiter, getGuestOrderTracking);

// Legacy customer tracking remains private and requires the order owner's account.
router.get('/track/:orderId', authorizingUser, getOrderByOrderId);

// Get all orders (Admin only)
router.get('/', verifyAdmin, getAllOrders);

// Update order status (Admin only)
router.patch('/:id', verifyAdmin, updateOrder);

// Delete order (Admin only)
router.delete('/:id', verifyAdmin, deleteOrder);

module.exports = router;
