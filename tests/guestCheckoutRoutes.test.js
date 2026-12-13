const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'https://store.example.test';
process.env.DATABASE_CONNECTION_STRING = 'mongodb://unit-test.invalid/elhoda';
process.env.TOKEN_SECRET_KEY = 'unit-test-api-secret-that-is-not-a-real-credential';

const mongoose = require('mongoose');
const Products = require('../models/Products');
const Orders = require('../models/Orders');
const Users = require('../models/Users');
const ShippingRates = require('../models/ShippingRates');
const Categories = require('../models/Categories');
const { app } = require('../connection');

async function startTestServer(t) {
  const server = app.listen(0);
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

function readyDatabase(t) {
  const originalState = mongoose.connection._readyState;
  mongoose.connection._readyState = 1;
  t.after(() => { mongoose.connection._readyState = originalState; });
}

function pagedQuery(items) {
  return {
    sort(sort) {
      assert.deepEqual(sort, { createdAt: -1, _id: -1 });
      return this;
    },
    skip(skip) {
      assert.equal(skip, 0);
      return this;
    },
    limit(limit) {
      assert.equal(limit, 26);
      return Promise.resolve(items);
    },
  };
}

function categoryQuery(categories = []) {
  return {
    distinct: async () => categories.map(({ name }) => name),
    then(resolve, reject) {
      return Promise.resolve(categories).then(resolve, reject);
    },
  };
}

test('allows public catalog browsing and rejects unauthenticated order/admin reads', async (t) => {
  readyDatabase(t);
  const originalFind = Products.find;
  const originalCategoriesFind = Categories.find;
  const originalRatesFindOne = ShippingRates.findOne;
  Products.find = () => pagedQuery([{ _id: 'product-1', title: 'Public item', stock: true }]);
  Categories.find = () => categoryQuery();
  ShippingRates.findOne = () => ({
    lean: async () => ({ rates: [{ governorate: 'Cairo', fee: 50 }] }),
  });
  t.after(() => {
    Products.find = originalFind;
    Categories.find = originalCategoriesFind;
    ShippingRates.findOne = originalRatesFindOne;
  });
  const baseUrl = await startTestServer(t);

  const catalog = await fetch(`${baseUrl}/api/products?page=1&limit=25`);
  assert.equal(catalog.status, 200);
  const catalogBody = await catalog.json();
  assert.equal(catalogBody.successful, true);
  assert.equal(catalogBody.pagination.hasMore, false);
  const categories = await fetch(`${baseUrl}/api/categories`);
  assert.equal(categories.status, 200);
  assert.equal((await categories.json()).successful, true);
  const shippingRates = await fetch(`${baseUrl}/api/shipping-rates`);
  assert.equal(shippingRates.status, 200);
  assert.deepEqual((await shippingRates.json()).data, [{ governorate: 'Cairo', fee: 50 }]);

  const unauthenticatedOrder = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': '6c06dabb-bf1a-430d-89c5-2851723d0570',
    },
    body: JSON.stringify({}),
  });
  assert.equal(unauthenticatedOrder.status, 401);

  for (const path of [
    '/api/orders',
    '/api/orders/my-orders',
    '/api/orders/my-orders/tracking',
    '/api/orders/guest-track/42',
    '/api/orders/track/42',
    '/api/cart',
    '/api/fav/user',
    '/api/dashboard',
    '/api/admin/stats',
    '/api/users',
    '/api/users/userInfo',
  ]) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 401, `${path} must not be public`);
  }
});

test('checkout shipping rates are public while the dashboard rates route requires an admin token', async (t) => {
  readyDatabase(t);
  const originalFindById = Users.findById;
  const originalRatesFindOne = ShippingRates.findOne;
  let currentUser = {
    _id: '507f1f77bcf86cd799439011',
    isAdmin: false,
    isSuperAdmin: false,
    isActive: true,
    authVersion: 0,
  };
  Users.findById = () => ({
    select: async () => currentUser,
  });
  ShippingRates.findOne = () => ({
    lean: async () => ({ rates: [{ governorate: 'Cairo', fee: 50 }] }),
  });
  t.after(() => {
    Users.findById = originalFindById;
    ShippingRates.findOne = originalRatesFindOne;
  });

  const baseUrl = await startTestServer(t);
  const publicRates = await fetch(`${baseUrl}/api/shipping-rates`);
  assert.equal(publicRates.status, 200);
  assert.deepEqual((await publicRates.json()).data, [{ governorate: 'Cairo', fee: 50 }]);

  const unauthorizedAdminRates = await fetch(`${baseUrl}/api/orders/shipping-rates`);
  assert.equal(unauthorizedAdminRates.status, 401);

  const tokenFor = (userId) => jwt.sign(
    { ver: 0 },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: userId,
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
    }
  );
  const clientRates = await fetch(`${baseUrl}/api/orders/shipping-rates`, {
    headers: { Authorization: `Bearer ${tokenFor(currentUser._id)}` },
  });
  assert.equal(clientRates.status, 403);

  currentUser = { ...currentUser, isAdmin: true };
  const adminRates = await fetch(`${baseUrl}/api/orders/shipping-rates`, {
    headers: { Authorization: `Bearer ${tokenFor(currentUser._id)}` },
  });
  assert.equal(adminRates.status, 200);
  assert.deepEqual((await adminRates.json()).data, [{ governorate: 'Cairo', fee: 50 }]);
});

test('creates orders only for authenticated users and associates the account', async (t) => {
  readyDatabase(t);
  const originals = {
    findOne: Orders.findOne,
    find: Products.find,
    findCategories: Categories.find,
    save: Orders.prototype.save,
    shippingFindOne: ShippingRates.findOne,
    findUserById: Users.findById,
    updateUser: Users.findByIdAndUpdate,
  };
  const userId = '507f1f77bcf86cd799439012';
  Categories.find = () => categoryQuery([{ name: 'Bedroom' }]);
  Users.findById = (id) => {
    assert.equal(id, userId);
    return {
      select: async () => ({
        _id: userId,
        name: 'Customer',
        email: 'customer@example.test',
        isAdmin: false,
        isActive: true,
        authVersion: 0,
      }),
    };
  };
  let savedProfile;
  Users.findByIdAndUpdate = async (id, profile, options) => {
    savedProfile = { id, profile, options };
    return { _id: id, ...profile };
  };
  let saved;
  Orders.findOne = async () => null;
  Orders.prototype.save = async function save() {
    this.orderId = 99;
    saved = this;
  };
  Products.find = async () => [{
    _id: '507f1f77bcf86cd799439011',
    title: 'Guest item',
    category: 'Bedroom',
    price: 120,
    stock: true,
  }];
  ShippingRates.findOne = () => ({
    lean: async () => ({ rates: [{ governorate: 'Giza', fee: 40 }] }),
  });
  t.after(() => {
    Orders.findOne = originals.findOne;
    Products.find = originals.find;
    Categories.find = originals.findCategories;
    Orders.prototype.save = originals.save;
    ShippingRates.findOne = originals.shippingFindOne;
    Users.findById = originals.findUserById;
    Users.findByIdAndUpdate = originals.updateUser;
  });

  const baseUrl = await startTestServer(t);
  const token = jwt.sign(
    { ver: 0 },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: userId,
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
    }
  );
  const response = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': '6c06dabb-bf1a-430d-89c5-2851723d0570',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      name: 'Guest Customer',
      phone: '0123456789',
      address: 'Full guest address',
      governorate: 'Giza',
      products: [{ product: '507f1f77bcf86cd799439011', quantity: 1 }],
    }),
  });

  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.successful, true);
  assert.equal(result.data.orderId, 99);
  assert.equal(result.data.orderNumber, 'ord-0099');
  assert.equal(result.data.totalPrice, 160);
  assert.equal(String(saved.user), userId);
  assert.equal('name' in result.data, false);
  assert.deepEqual(savedProfile, {
    id: userId,
    profile: {
      name: 'Guest Customer',
      phone: '0123456789',
      address: 'Full guest address',
      governorate: 'Giza',
    },
    options: { new: true, runValidators: true },
  });
});

test('guest tracking requires the checkout key and returns only order status', async (t) => {
  readyDatabase(t);
  const originalFindOne = Orders.findOne;
  const trackingKey = '6c06dabb-bf1a-430d-89c5-2851723d0570';
  const createdAt = new Date('2026-01-01T00:00:00.000Z');
  let query;
  Orders.findOne = async (filter) => {
    query = filter;
    return filter.checkoutRequestId === trackingKey && filter.user === null
      ? {
        orderId: 99,
        orderStatus: 'pending',
        createdAt,
        name: 'Private Customer',
        phone: '0123456789',
        address: 'Private address',
      }
      : null;
  };
  t.after(() => { Orders.findOne = originalFindOne; });

  const baseUrl = await startTestServer(t);
  const response = await fetch(`${baseUrl}/api/orders/guest-track/99`, {
    headers: { 'Idempotency-Key': trackingKey },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(query, {
    orderId: 99,
    checkoutRequestId: trackingKey,
    user: null,
  });
  const result = await response.json();
  assert.deepEqual(result.data, {
    orderId: 99,
    orderNumber: 'ord-0099',
    orderStatus: 'pending',
    createdAt: createdAt.toISOString(),
  });

  const missingKeyResponse = await fetch(`${baseUrl}/api/orders/guest-track/99`);
  assert.equal(missingKeyResponse.status, 401);

  const wrongKeyResponse = await fetch(`${baseUrl}/api/orders/guest-track/99`, {
    headers: { 'Idempotency-Key': '7c06dabb-bf1a-430d-89c5-2851723d0570' },
  });
  assert.equal(wrongKeyResponse.status, 404);
});

test('requires admin authentication for dashboard and administrative writes', async (t) => {
  readyDatabase(t);
  const baseUrl = await startTestServer(t);

  const dashboard = await fetch(`${baseUrl}/api/dashboard`);
  assert.equal(dashboard.status, 401);

  const adminStats = await fetch(`${baseUrl}/api/admin/stats`);
  assert.equal(adminStats.status, 401);

  const updateRates = await fetch(`${baseUrl}/api/admin/shipping-rates`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rates: [{ governorate: 'Cairo', fee: 50 }] }),
  });
  assert.equal(updateRates.status, 401);

  const createUser = await fetch(`${baseUrl}/api/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'New user',
      email: 'new@example.test',
      password: 'secure-password-1',
      isAdmin: true,
    }),
  });
  assert.equal(createUser.status, 404);

  const createAdmin = await fetch(`${baseUrl}/api/admin/admins`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'New administrator',
      email: 'admin@example.test',
      password: 'secure-password-1',
    }),
  });
  assert.equal(createAdmin.status, 401);

  const changeRole = await fetch(`${baseUrl}/api/users/user-id/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'admin' }),
  });
  assert.equal(changeRole.status, 404);

  const modifyProduct = await fetch(`${baseUrl}/api/products/product-1`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ price: 1 }),
  });
  assert.equal(modifyProduct.status, 401);
});
