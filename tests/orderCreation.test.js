const test = require('node:test');
const assert = require('node:assert/strict');

const Orders = require('../models/Orders');
const Products = require('../models/Products');
const ShippingRates = require('../models/ShippingRates');
const { createOrder, getOrderByOrderId } = require('../controllers/orderController');
const orderValidation = require('../middleware/orderValidation');

const validBody = {
  name: 'Test Customer',
  phone: '0123456789',
  address: 'Test address',
  governorate: 'Cairo',
  notes: 'Call on arrival',
  products: [{
    product: '507f1f77bcf86cd799439011',
    quantity: 2,
    color: 'Black',
    size: 'M',
  }],
};
const validIdempotencyKey = '02cda941-82ae-48e2-929c-083f6cab2010';

function runValidation(body, key = validIdempotencyKey) {
  let statusCode;
  let response;
  let nextCalled = false;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(value) {
      response = value;
      return this;
    },
  };

  orderValidation({
    body,
    get: () => key,
  }, res, () => { nextCalled = true; });
  return { statusCode, response, nextCalled };
}

function mockCatalog(t, { available = true } = {}) {
  const originals = {
    findOne: Orders.findOne,
    find: Products.find,
    save: Orders.prototype.save,
    shippingFindOne: ShippingRates.findOne,
  };
  const ordersByKey = new Map();
  const orderId = 42;
  Orders.findOne = async ({ checkoutRequestId }) => ordersByKey.get(checkoutRequestId) || null;
  ShippingRates.findOne = () => ({
    lean: async () => ({ rates: [{ governorate: 'Cairo', fee: 50 }] }),
  });
  Products.find = async () => available ? [{
    _id: validBody.products[0].product,
    title: 'Test item',
    price: 20,
    salePrice: 15,
    stock: true,
    colors: ['Black'],
    size: ['M'],
  }] : [];
  Orders.prototype.save = async function save() {
    this.orderId = orderId;
    if (ordersByKey.has(this.checkoutRequestId)) {
      throw Object.assign(new Error('duplicate key'), { code: 11000 });
    }
    ordersByKey.set(this.checkoutRequestId, this);
  };
  t.after(() => {
    Orders.findOne = originals.findOne;
    Products.find = originals.find;
    Orders.prototype.save = originals.save;
    ShippingRates.findOne = originals.shippingFindOne;
  });
  return ordersByKey;
}

function makeResponse() {
  return {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    },
  };
}

test('validates guest checkout data and rejects client-controlled prices and status fields', () => {
  assert.equal(runValidation(validBody).nextCalled, true);
  for (const field of [
    'subtotalPrice',
    'shippingFee',
    'totalPrice',
    'paymentMethod',
    'paymentStatus',
    'orderStatus',
    'user',
    'email',
  ]) {
    const result = runValidation({ ...validBody, [field]: 'client-controlled' });
    assert.equal(result.statusCode, 400, `Expected ${field} to be rejected`);
    assert.equal(result.nextCalled, false);
  }
  assert.equal(runValidation({ ...validBody, governorate: '' }).statusCode, 400);
  assert.equal(runValidation({ ...validBody, name: '   ' }).statusCode, 400);
  assert.equal(runValidation({ ...validBody, products: [{ ...validBody.products[0], quantity: 0 }] }).statusCode, 400);
  assert.equal(runValidation(validBody, 'not-a-uuid').statusCode, 400);
});

test('creates a guest COD order using current catalog prices and configured delivery fees', async (t) => {
  const ordersByKey = mockCatalog(t);
  const res = makeResponse();

  await createOrder({ body: validBody, idempotencyKey: validIdempotencyKey }, res);

  const savedOrder = ordersByKey.get(validIdempotencyKey);
  assert.equal(res.statusCode, 201);
  assert.equal(savedOrder.subtotalPrice, 30);
  assert.equal(savedOrder.shippingFee, 50);
  assert.equal(savedOrder.totalPrice, 80);
  assert.equal(savedOrder.products[0].unitPrice, 15);
  assert.equal(savedOrder.governorate, 'Cairo');
  assert.equal(savedOrder.paymentMethod, 'Cash on Delivery');
  assert.equal(savedOrder.paymentStatus, 'unpaid');
  assert.equal(savedOrder.orderStatus, 'pending');
  assert.equal(savedOrder.user, null);
  assert.equal(res.body.successful, true);
  assert.deepEqual(res.body.data, {
    orderId: 42,
    subtotalPrice: 30,
    shippingFee: 50,
    totalPrice: 80,
    governorate: 'Cairo',
  });
  for (const privateField of ['name', 'phone', 'address', 'products', 'user', 'email']) {
    assert.equal(privateField in res.body.data, false);
  }
});

test('rejects an unavailable product without creating an order', async (t) => {
  const ordersByKey = mockCatalog(t, { available: false });
  const res = makeResponse();

  await createOrder({ body: validBody, idempotencyKey: validIdempotencyKey }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.successful, false);
  assert.equal(ordersByKey.size, 0);
});

test('rejects products that are out of stock or have unavailable selected options', async (t) => {
  const originalFind = Products.find;
  const originalFindOne = Orders.findOne;
  const originalShippingFindOne = ShippingRates.findOne;
  t.after(() => {
    Products.find = originalFind;
    Orders.findOne = originalFindOne;
    ShippingRates.findOne = originalShippingFindOne;
  });
  Orders.findOne = async () => null;
  ShippingRates.findOne = () => ({
    lean: async () => ({ rates: [{ governorate: 'Cairo', fee: 50 }] }),
  });

  for (const product of [
    { stock: false, colors: ['Black'], size: ['M'] },
    { stock: true, colors: ['White'], size: ['M'] },
  ]) {
    Products.find = async () => [{
      _id: validBody.products[0].product,
      title: 'Test item',
      price: 20,
      ...product,
    }];
    const res = makeResponse();
    await createOrder({ body: validBody, idempotencyKey: validIdempotencyKey }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.successful, false);
  }
});

test('does not create an order for a governorate without an admin-configured fee', async (t) => {
  const ordersByKey = mockCatalog(t);
  const originalShippingFindOne = ShippingRates.findOne;
  ShippingRates.findOne = () => ({ lean: async () => ({ rates: [] }) });
  t.after(() => { ShippingRates.findOne = originalShippingFindOne; });
  const res = makeResponse();

  await createOrder({ body: validBody, idempotencyKey: validIdempotencyKey }, res);

  assert.equal(res.statusCode, 400);
  assert.match(res.body.msg, /not configured/);
  assert.equal(ordersByKey.size, 0);
});

test('deduplicates concurrent guest checkout retries without returning customer details', async (t) => {
  const ordersByKey = mockCatalog(t);
  const responses = [];
  const requests = Array.from({ length: 2 }, () => {
    const response = makeResponse();
    responses.push(response);
    return createOrder({ body: validBody, idempotencyKey: validIdempotencyKey }, response);
  });

  await Promise.all(requests);

  assert.equal(ordersByKey.size, 1);
  assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [200, 201]);
  assert.ok(responses.every(({ body }) => body.successful));
  assert.ok(responses.every(({ body }) => !('name' in body.data)));
});

test('keeps customer order tracking scoped to the authenticated owner', async (t) => {
  const originalFindOne = Orders.findOne;
  t.after(() => { Orders.findOne = originalFindOne; });

  let query;
  Orders.findOne = (filter) => {
    query = filter;
    return {
      populate: async () => ({
        orderId: 12,
        orderStatus: 'pending',
        totalPrice: 80,
        name: 'Private Customer',
        phone: '0123456789',
        address: 'Private address',
        email: 'private@example.test',
        products: [{
          product: { title: 'Test item' },
          quantity: 2,
          size: 'M',
          color: 'Black',
        }],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
    };
  };

  const res = makeResponse();
  await getOrderByOrderId({
    params: { orderId: '12' },
    userId: '507f1f77bcf86cd799439012',
    user: { email: 'customer@example.test', email_verified: true },
  }, res);

  assert.deepEqual(query, {
    orderId: 12,
    $or: [
      { user: '507f1f77bcf86cd799439012' },
      { user: null, email: 'customer@example.test' },
    ],
  });
  assert.equal(res.body.data.totalPrice, 80);
  for (const privateField of ['address', 'phone', 'email', 'name']) {
    assert.equal(privateField in res.body.data, false);
  }
});
