const test = require('node:test');
const assert = require('node:assert/strict');

const Orders = require('../models/Orders');
const Products = require('../models/Products');
const { createOrder, getOrderByOrderId } = require('../controllers/orderController');
const orderValidation = require('../middleware/orderValidation');

const validBody = {
  name: 'Test Customer',
  phone: '0123456789',
  address: 'Test address',
  notes: 'Call on arrival',
  products: [{
    product: '507f1f77bcf86cd799439011',
    quantity: 2,
    color: 'Black',
    size: 'M',
  }],
};
const validIdempotencyKey = '02cda941-82ae-48e2-929c-083f6cab2010';

function runValidation(body) {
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
    get: () => validIdempotencyKey,
  }, res, () => { nextCalled = true; });
  return { statusCode, response, nextCalled };
}

test('validates order items and rejects client-controlled price and payment fields', () => {
  assert.equal(runValidation(validBody).nextCalled, true);
  for (const field of ['totalPrice', 'paymentMethod', 'paymentStatus', 'orderStatus', 'user', 'email']) {
    const result = runValidation({ ...validBody, [field]: 'client-controlled' });
    assert.equal(result.statusCode, 400, `Expected ${field} to be rejected`);
    assert.equal(result.nextCalled, false);
  }
  assert.equal(
    runValidation({ ...validBody, products: [{ ...validBody.products[0], quantity: 0 }] }).statusCode,
    400
  );
});

test('creates an authenticated cash-on-delivery order using current catalog prices', async (t) => {
  const originalFindOne = Orders.findOne;
  const originalFind = Products.find;
  const originalSave = Orders.prototype.save;
  t.after(() => {
    Orders.findOne = originalFindOne;
    Products.find = originalFind;
    Orders.prototype.save = originalSave;
  });

  Orders.findOne = async () => null;
  Products.find = async () => [{
    _id: validBody.products[0].product,
    title: 'Test item',
    price: 20,
    salePrice: 15,
    stock: true,
    colors: ['Black'],
    size: ['M'],
  }];
  let savedOrder;
  Orders.prototype.save = async function save() {
    savedOrder = this.toObject();
  };

  let statusCode;
  let response;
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

  await createOrder({
    body: validBody,
    userId: '507f1f77bcf86cd799439012',
    user: { email: 'customer@example.test' },
    idempotencyKey: validIdempotencyKey,
  }, res);

  assert.equal(statusCode, 201);
  assert.equal(savedOrder.totalPrice, 30);
  assert.equal(savedOrder.paymentMethod, 'Cash on Delivery');
  assert.equal(savedOrder.paymentStatus, 'unpaid');
  assert.equal(savedOrder.orderStatus, 'pending');
  assert.equal(String(savedOrder.user), '507f1f77bcf86cd799439012');
  assert.equal(savedOrder.email, 'customer@example.test');
  assert.equal(savedOrder.notes, 'Call on arrival');
  assert.equal(savedOrder.checkoutRequestId, validIdempotencyKey);
  assert.equal(response.successful, true);
});

test('requires a UUID idempotency key for every order request', () => {
  let statusCode;
  let nextCalled = false;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json() {
      return this;
    },
  };
  orderValidation({
    body: validBody,
    get: () => 'not-a-uuid',
  }, res, () => { nextCalled = true; });

  assert.equal(statusCode, 400);
  assert.equal(nextCalled, false);
});

test('deduplicates concurrent checkout requests with the same idempotency key', async (t) => {
  const originalFindOne = Orders.findOne;
  const originalSave = Orders.prototype.save;
  const originalFind = Products.find;
  t.after(() => {
    Orders.findOne = originalFindOne;
    Orders.prototype.save = originalSave;
    Products.find = originalFind;
  });

  const ordersByKey = new Map();
  let saves = 0;
  Orders.findOne = async ({ checkoutRequestId }) => ordersByKey.get(checkoutRequestId) || null;
  Orders.prototype.save = async function save() {
    saves += 1;
    if (ordersByKey.has(this.checkoutRequestId)) {
      throw Object.assign(new Error('duplicate key'), { code: 11000 });
    }
    ordersByKey.set(this.checkoutRequestId, this);
  };
  Products.find = async () => [{
    _id: validBody.products[0].product,
    title: 'Test item',
    price: 20,
    stock: true,
    colors: ['Black'],
    size: ['M'],
  }];

  const responses = [];
  const makeResponse = () => ({
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      responses.push({ statusCode: this.statusCode || 200, ...value });
      return this;
    },
  });
  const makeRequest = () => ({
    body: validBody,
    userId: '507f1f77bcf86cd799439012',
    user: { email: 'customer@example.test' },
    idempotencyKey: validIdempotencyKey,
  });

  await Promise.all([
    createOrder(makeRequest(), makeResponse()),
    createOrder(makeRequest(), makeResponse()),
  ]);

  assert.equal(saves, 2);
  assert.equal(ordersByKey.size, 1);
  assert.deepEqual(responses.map((response) => response.statusCode).sort(), [200, 201]);
  assert.ok(responses.every((response) => response.successful));
});

test('returns tracking details only for the authenticated order owner', async (t) => {
  const originalFindOne = Orders.findOne;
  t.after(() => { Orders.findOne = originalFindOne; });

  let query;
  Orders.findOne = (filter) => {
    query = filter;
    return {
      populate: async () => ({
        orderId: 12,
        orderStatus: 'pending',
        totalPrice: 30,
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

  let response;
  const res = {
    status() {
      return this;
    },
    json(value) {
      response = value;
      return this;
    },
  };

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
  assert.deepEqual(response.data, {
    orderId: 12,
    orderStatus: 'pending',
    totalPrice: 30,
    products: [{
      product: { title: 'Test item' },
      quantity: 2,
      color: 'Black',
      size: 'M',
    }],
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  });
  assert.equal('address' in response.data, false);
  assert.equal('phone' in response.data, false);
  assert.equal('email' in response.data, false);
});

test('does not allow unverified Firebase emails to claim legacy guest orders', async (t) => {
  const originalFindOne = Orders.findOne;
  t.after(() => { Orders.findOne = originalFindOne; });

  let query;
  Orders.findOne = (filter) => {
    query = filter;
    return { populate: async () => null };
  };
  const res = {
    status() {
      return this;
    },
    json() {
      return this;
    },
  };

  await getOrderByOrderId({
    params: { orderId: '12' },
    userId: '507f1f77bcf86cd799439012',
    user: { email: 'unverified@example.test', email_verified: false },
  }, res);

  assert.deepEqual(query, {
    orderId: 12,
    $or: [{ user: '507f1f77bcf86cd799439012' }],
  });
});
