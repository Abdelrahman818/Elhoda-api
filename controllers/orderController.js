const Orders = require('../models/Orders');
const Users = require('../models/Users');
const Products = require('../models/Products');
const Categories = require('../models/Categories');
const ShippingRates = require('../models/ShippingRates');
const AdminAuditLog = require('../models/AdminAuditLog');
const { getProductPrice } = require('../utils/productPricing');
const Joi = require('joi');
const mongoose = require('mongoose');
const {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  ORDER_STATUS_TRANSITIONS,
  PAYMENT_STATUS_TRANSITIONS,
  isAllowedTransition,
} = require('../utils/orderStatus');
const {
  parsePagination,
  applyPagination,
  createPage,
} = require('../utils/pagination');

function formatOrderNumber(orderId) {
  return `ord-${String(orderId).padStart(4, '0')}`;
}

function parseOrderNumber(value) {
  const match = /^(?:ord-)?(\d+)$/i.exec(String(value || '').trim());
  if (!match) return null;

  const orderId = Number(match[1]);
  return Number.isSafeInteger(orderId) && orderId > 0 ? orderId : null;
}

/**
 * @method POST
 * @description This method creates a new order
 * @access Private (authenticated user)
 */
async function createOrder(req, res) {
  try {
    if (!req.userId) {
      return res.status(401).json({
        successful: false,
        msg: 'Authentication is required to create an order',
      });
    }

    const existingOrder = await Orders.findOne({
      checkoutRequestId: req.idempotencyKey,
    });
    if (existingOrder) {
      if (String(existingOrder.user || '') !== String(req.userId)) {
        return res.status(409).json({
          successful: false,
          msg: 'This idempotency key is already associated with another account',
        });
      }

      return res.status(200).json({
        successful: true,
        msg: 'Order already created',
        data: getOrderReceipt(existingOrder),
      });
    }

    const shippingConfig = await ShippingRates.findOne({ key: 'default' }).lean();
    const selectedRate = shippingConfig?.rates?.find(
      ({ governorate }) =>
        governorate.toLocaleLowerCase() === req.body.governorate.toLocaleLowerCase()
    );
    if (!selectedRate) {
      return res.status(400).json({
        successful: false,
        msg: 'Delivery is not configured for the selected governorate',
      });
    }

    const productIds = [...new Set(req.body.products.map(({ product }) => product))];
    const catalogProducts = await Products.find({
      _id: { $in: productIds },
      isActive: { $ne: false },
    });
    const productsById = new Map(
      catalogProducts.map((product) => [String(product._id), product])
    );

    if (productsById.size !== productIds.length) {
      return res.status(400).json({
        successful: false,
        msg: 'One or more products are no longer available',
      });
    }

    const activeCategories = await Categories.find({
      isActive: { $ne: false },
    }).distinct('name');
    if ([...productsById.values()].some((product) => !activeCategories.includes(product.category))) {
      return res.status(400).json({
        successful: false,
        msg: 'One or more products are no longer available',
      });
    }

    let subtotalPrice = 0;
    const orderProducts = [];
    for (const item of req.body.products) {
      const product = productsById.get(item.product);
      if (!product.stock) {
        return res.status(400).json({
          successful: false,
          msg: `${product.title} is currently out of stock`,
        });
      }
      if (
        (item.color && product.colors?.length && !product.colors.includes(item.color)) ||
        (product.size?.length && (!item.size || !product.size.includes(item.size)))
      ) {
        return res.status(400).json({
          successful: false,
          msg: `A selected option for ${product.title} is no longer available`,
        });
      }

      const price = getProductPrice(product, item.size);
      if (!Number.isFinite(price) || price < 0) {
        throw new Error(`Product ${product._id} has invalid catalog pricing`);
      }
      subtotalPrice += price * item.quantity;
      orderProducts.push({
        product: product._id,
        quantity: item.quantity,
        unitPrice: price,
        color: item.color || null,
        size: item.size || null,
      });
    }

    const totalPrice = subtotalPrice + selectedRate.fee;
    if (!Number.isFinite(totalPrice)) {
      throw new Error('Calculated order total is invalid');
    }

    const updatedUser = await Users.findByIdAndUpdate(req.userId, {
      name: req.body.name,
      phone: req.body.phone,
      address: req.body.address,
      governorate: selectedRate.governorate,
    }, {
      new: true,
      runValidators: true,
    });
    if (!updatedUser) {
      return res.status(401).json({
        successful: false,
        msg: 'Your account could not be verified. Please sign in again.',
      });
    }

    const newOrder = new Orders({
      user: req.userId,
      checkoutRequestId: req.idempotencyKey,
      name: req.body.name,
      phone: req.body.phone,
      address: req.body.address,
      governorate: selectedRate.governorate,
      notes: req.body.notes || '',
      products: orderProducts,
      subtotalPrice,
      shippingFee: selectedRate.fee,
      totalPrice,
      paymentMethod: 'Cash on Delivery',
      paymentStatus: 'unpaid',
      orderStatus: 'pending',
    });
    await newOrder.save();

    return res.status(201).json({
      successful: true,
      msg: 'Order created successfully',
      data: getOrderReceipt(newOrder),
    });
  } catch (error) {
    if (error.code === 11000 && req.idempotencyKey) {
      const existingOrder = await Orders.findOne({
        checkoutRequestId: req.idempotencyKey,
      });
      if (existingOrder) {
        if (String(existingOrder.user || '') !== String(req.userId)) {
          return res.status(409).json({
            successful: false,
            msg: 'This idempotency key is already associated with another account',
          });
        }

        return res.status(200).json({
          successful: true,
          msg: 'Order already created',
          data: getOrderReceipt(existingOrder),
        });
      }
    }
    console.error('Order creation failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to create order. Please try again later.',
    });
  }
}

function getOrderReceipt(order) {
  return {
    orderId: order.orderId,
    orderNumber: formatOrderNumber(order.orderId),
    subtotalPrice: order.subtotalPrice,
    shippingFee: order.shippingFee,
    totalPrice: order.totalPrice,
    governorate: order.governorate,
  };
}

async function getUserOrderTrackingList(req, res) {
  try {
    if (!req.userId) {
      return res.status(401).json({
        successful: false,
        msg: 'Authentication is required to view your orders',
      });
    }

    const pagination = parsePagination(req.query);
    const orders = await applyPagination(
      Orders.find({ user: req.userId }).select('orderId orderStatus totalPrice createdAt'),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    const result = createPage(orders, pagination);

    return res.status(200).json({
      successful: true,
      ...result,
      data: result.data.map((order) => ({
        orderId: order.orderId,
        orderNumber: formatOrderNumber(order.orderId),
        orderStatus: order.orderStatus,
        totalPrice: order.totalPrice,
        createdAt: order.createdAt,
      })),
    });
  } catch (error) {
    console.error('Customer order tracking list failed', { error: error.name || 'Error' });
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode === 400 ? error.message : 'Unable to retrieve your orders right now',
    });
  }
}

/**
 * @method GET
 * @description This method gets all orders
 * @access Private (Admin only)
 */
async function getAllOrders(req, res) {
  try {
    const pagination = parsePagination(req.query);
    const query = Orders.find()
      .populate('user', 'name email')
      .populate('products.product', 'title price');
    const orders = await applyPagination(
      query,
      pagination,
      { createdAt: -1, _id: -1 }
    );

    return res.status(200).json({
      successful: true,
      ...createPage(orders, pagination),
    });
  } catch (error) {
    console.error('Order listing failed', { error: error.name || 'Error' });
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode === 400 ? error.message : 'Unable to retrieve orders right now',
    });
  }
}

/**
 * @method GET
 * @description This method gets orders for the logged-in user
 * @access Private (User)
 */
async function getUserOrders(req, res) {
  try {
    // Get userId from req.userId (set by authorizingUser middleware)
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        successful: false,
        msg: 'Unauthorized',
      });
    }

    const pagination = parsePagination(req.query);
    const queryOrders = (filter) => applyPagination(
      Orders.find(filter),
      pagination,
      { createdAt: -1, _id: -1 }
    );

    let orders = await queryOrders({ user: userId });

    // If no orders found by userId, try to find by user's email (for backwards compatibility)
    if (orders.length === 0) {
      const user = await Users.findById(userId);
      if (user && user.email) {
        orders = await queryOrders({ email: user.email });

        // Update only the current page of legacy orders.
        if (orders.length > 0) {
          const orderIds = orders.slice(0, pagination.limit).map((order) => order._id);
          await Orders.updateMany(
            { _id: { $in: orderIds }, email: user.email, user: { $exists: false } },
            { user: userId }
          );
        }
      }
    }

    const result = createPage(orders, pagination);
    return res.status(200).json({
      successful: true,
      ...result,
    });
  } catch (error) {
    console.error('Customer order listing failed', { error: error.name || 'Error' });
    return res.status(error.statusCode || 500).json({
      successful: false,
      msg: error.statusCode === 400 ? error.message : 'Unable to retrieve your orders right now',
    });
  }
}

/**
 * @method GET
 * @description This method gets an order by orderId (for tracking)
 * @access Private (order owner)
 */
async function getOrderByOrderId(req, res) {
  try {
    const { orderId } = req.params;
    const parsedOrderId = parseOrderNumber(orderId);
    if (parsedOrderId === null) {
      return res.status(400).json({
        successful: false,
        msg: 'Use an order number such as ord-0001',
      });
    }

    const order = await Orders.findOne({
      orderId: parsedOrderId,
      user: req.userId,
    }).populate('products.product', 'title');

    if (!order) {
      return res.status(404).json({
        successful: false,
        msg: 'Order not found',
      });
    }

    return res.status(200).json({
      successful: true,
      data: {
        orderId: order.orderId,
        orderNumber: formatOrderNumber(order.orderId),
        orderStatus: order.orderStatus,
        totalPrice: order.totalPrice,
        products: order.products.map((item) => ({
          product: item.product
            ? { title: item.product.title }
            : null,
          quantity: item.quantity,
          color: item.color,
          size: item.size,
        })),
        createdAt: order.createdAt,
      },
    });
  } catch (error) {
    console.error('Order tracking failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to retrieve order details right now',
    });
  }
}

async function getGuestOrderTracking(req, res) {
  try {
    const { orderId } = req.params;
    if (!/^\d+$/.test(orderId || '')) {
      return res.status(400).json({
        successful: false,
        msg: 'A valid order ID is required',
      });
    }

    const trackingKey = req.get?.('Idempotency-Key');
    const { error } = Joi.string()
      .guid({ version: 'uuidv4' })
      .required()
      .validate(trackingKey);
    if (error) {
      return res.status(401).json({
        successful: false,
        msg: 'Order tracking is not available for this session',
      });
    }

    const order = await Orders.findOne({
      orderId: Number(orderId),
      checkoutRequestId: trackingKey,
      user: null,
    });
    if (!order) {
      return res.status(404).json({
        successful: false,
        msg: 'Order not found',
      });
    }

    return res.status(200).json({
      successful: true,
      data: {
        orderId: order.orderId,
        orderNumber: formatOrderNumber(order.orderId),
        orderStatus: order.orderStatus,
        createdAt: order.createdAt,
      },
    });
  } catch (error) {
    console.error('Guest order tracking failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to retrieve order status right now',
    });
  }
}

/**
 * @method PATCH
 * @description This method updates an order's status
 * @access Private (Admin only)
 */
async function updateOrder(req, res) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        successful: false,
        msg: 'Invalid order ID',
      });
    }

    const schema = Joi.object({
      orderStatus: Joi.string().valid(...ORDER_STATUSES),
      paymentStatus: Joi.string().valid(...PAYMENT_STATUSES),
    }).min(1).unknown(false);
    const { error, value: updateData } = schema.validate(req.body, { abortEarly: true });
    if (error) {
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });
    }

    const currentOrder = await Orders.findById(id);
    if (!currentOrder) {
      return res.status(404).json({
        successful: false,
        msg: 'Order not found',
      });
    }

    if (
      updateData.orderStatus &&
      !isAllowedTransition(
        currentOrder.orderStatus,
        updateData.orderStatus,
        ORDER_STATUS_TRANSITIONS
      )
    ) {
      return res.status(409).json({
        successful: false,
        msg: `Order status cannot move from "${currentOrder.orderStatus}" to "${updateData.orderStatus}"`,
      });
    }
    if (
      updateData.paymentStatus &&
      !isAllowedTransition(
        currentOrder.paymentStatus,
        updateData.paymentStatus,
        PAYMENT_STATUS_TRANSITIONS
      )
    ) {
      return res.status(409).json({
        successful: false,
        msg: `Payment status cannot move from "${currentOrder.paymentStatus}" to "${updateData.paymentStatus}"`,
      });
    }

    const changedFields = Object.keys(updateData)
      .filter((field) => currentOrder[field] !== updateData[field]);
    if (changedFields.length === 0) {
      return res.status(200).json({
        successful: true,
        msg: 'Order status is unchanged',
        data: currentOrder,
      });
    }

    const expectedState = { _id: id };
    for (const field of changedFields) {
      expectedState[field] = currentOrder[field];
    }
    const order = await Orders.findOneAndUpdate(expectedState, updateData, {
      new: true,
      runValidators: true,
    });

    if (!order) {
      return res.status(409).json({
        successful: false,
        msg: 'Order status changed during this update. Reload and retry.',
      });
    }

    const before = {};
    const after = {};
    for (const field of changedFields) {
      before[field] = currentOrder[field];
      after[field] = order[field];
    }
    try {
      await AdminAuditLog.create({
        actorUser: req.userId,
        action: 'order.status.updated',
        targetType: 'order',
        targetId: String(order._id),
        before,
        after,
      });
    } catch (auditError) {
      console.error('Order status audit write failed', {
        actorUserId: String(req.userId),
        orderId: String(order._id),
        error: auditError.name || 'Error',
      });
      return res.status(500).json({
        successful: false,
        msg: 'Order was updated, but its audit record could not be saved. Reload and verify the order.',
      });
    }

    return res.status(200).json({
      successful: true,
      msg: 'Order updated successfully',
      data: order,
    });
  } catch (error) {
    console.error('Admin order update failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to update order right now',
    });
  }
}

async function deleteOrder(req, res) {
  try {
    const { id } = req.params;
    const order = await Orders.findByIdAndDelete(id);

    if (!order) {
      return res.status(404).json({
        successful: false,
        msg: 'Order not found',
      });
    }

    return res.status(200).json({
      successful: true,
      msg: 'Order deleted successfully',
    });
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

module.exports = {
  createOrder,
  getAllOrders,
  getUserOrders,
  getUserOrderTrackingList,
  getOrderByOrderId,
  getGuestOrderTracking,
  updateOrder,
  deleteOrder,
};
