const Orders = require('../models/Orders');
const Users = require('../models/Users');
const Products = require('../models/Products');
const ShippingRates = require('../models/ShippingRates');

/**
 * @method POST
 * @description This method creates a new order
 * @access Public (guest checkout)
 */
async function createOrder(req, res) {
  try {
    const existingOrder = await Orders.findOne({
      checkoutRequestId: req.idempotencyKey,
    });
    if (existingOrder) {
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
    const catalogProducts = await Products.find({ _id: { $in: productIds } });
    const productsById = new Map(
      catalogProducts.map((product) => [String(product._id), product])
    );

    if (productsById.size !== productIds.length) {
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
        (item.size && product.size?.length && !product.size.includes(item.size))
      ) {
        return res.status(400).json({
          successful: false,
          msg: `A selected option for ${product.title} is no longer available`,
        });
      }

      const price = product.salePrice ?? product.price;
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

    const newOrder = new Orders({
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
    subtotalPrice: order.subtotalPrice,
    shippingFee: order.shippingFee,
    totalPrice: order.totalPrice,
    governorate: order.governorate,
  };
}

/**
 * @method GET
 * @description This method gets all orders
 * @access Private (Admin only)
 */
async function getAllOrders(req, res) {
  try {
    const orders = await Orders.find()
      .populate('user', 'name email')
      .populate('products.product', 'title price')
      .sort({ createdAt: -1 });

    return res.status(200).json({
      successful: true,
      data: orders,
    });
  } catch (error) {
    console.error('Order listing failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to retrieve orders right now',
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

    console.log('getUserOrders called - userId:', userId);

    if (!userId) {
      console.log('No userId found in request');
      return res.status(401).json({
        successful: false,
        msg: 'Unauthorized',
      });
    }

    // First, try to find orders by user reference
    console.log('Searching for orders with user ref:', userId);
    let orders = await Orders.find({ user: userId }).sort({ createdAt: -1 });
    console.log('Found orders by user ref:', orders.length);

    // If no orders found by userId, try to find by user's email (for backwards compatibility)
    if (orders.length === 0) {
      console.log('No orders found by userId, trying to search by email');
      try {
        const user = await Users.findById(userId);
        if (user && user.email) {
          console.log('Found user email:', user.email);
          orders = await Orders.find({ email: user.email }).sort({ createdAt: -1 });
          console.log('Found orders by email:', orders.length);

          // Update these orders with user ref for future searches
          if (orders.length > 0) {
            console.log('Updating orders with user ref for future queries');
            await Orders.updateMany(
              { email: user.email, user: { $exists: false } },
              { user: userId }
            );
          }
        }
      } catch (emailError) {
        console.error('Error searching by email:', emailError);
      }
    }

    return res.status(200).json({
      successful: true,
      data: orders,
    });
  } catch (error) {
    console.error('Error in getUserOrders:', error);
    return res.status(500).json({
      successful: false,
      msg: error.message,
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

    if (!/^\d+$/.test(orderId || '')) {
      return res.status(400).json({
        successful: false,
        msg: 'A valid order ID is required',
      });
    }

    const ownership = [{ user: req.userId }];
    if (req.user.email && req.user.email_verified === true) {
      ownership.push({ user: null, email: req.user.email });
    }
    const order = await Orders.findOne({
      orderId: Number(orderId),
      $or: ownership,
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

/**
 * @method PATCH
 * @description This method updates an order's status
 * @access Private (Admin only)
 */
async function updateOrder(req, res) {
  try {
    const { id } = req.params;
    const { orderStatus, paymentStatus } = req.body;

    const updateData = {};
    if (orderStatus) updateData.orderStatus = orderStatus;
    if (paymentStatus) updateData.paymentStatus = paymentStatus;

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({
        successful: false,
        msg: 'No valid fields to update',
      });
    }

    const order = await Orders.findByIdAndUpdate(id, updateData, { new: true });

    if (!order) {
      return res.status(404).json({
        successful: false,
        msg: 'Order not found',
      });
    }

    return res.status(200).json({
      successful: true,
      msg: 'Order updated successfully',
      data: order,
    });
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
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
  getOrderByOrderId,
  updateOrder,
  deleteOrder,
};
