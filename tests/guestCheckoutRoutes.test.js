const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'https://store.example.test';
process.env.DATABASE_CONNECTION_STRING = 'mongodb://unit-test.invalid/elhoda';

const mongoose = require('mongoose');
const Products = require('../models/Products');
const Orders = require('../models/Orders');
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

test('allows public catalog browsing and rejects unauthenticated order/admin reads', async (t) => {
  readyDatabase(t);
  const originalFind = Products.find;
  const originalCount = Products.countDocuments;
  const originalCategoriesFind = Categories.find;
  const originalRatesFindOne = ShippingRates.findOne;
  Products.find = async () => [{ _id: 'product-1', title: 'Public item', stock: true }];
  Products.countDocuments = async () => 1;
  Categories.find = async () => [];
  ShippingRates.findOne = () => ({
    lean: async () => ({ rates: [{ governorate: 'Cairo', fee: 50 }] }),
  });
  t.after(() => {
    Products.find = originalFind;
    Products.countDocuments = originalCount;
    Categories.find = originalCategoriesFind;
    ShippingRates.findOne = originalRatesFindOne;
  });
  const baseUrl = await startTestServer(t);

  const catalog = await fetch(`${baseUrl}/api/products`);
  assert.equal(catalog.status, 200);
  assert.equal((await catalog.json()).successful, true);
  const categories = await fetch(`${baseUrl}/api/categories`);
  assert.equal(categories.status, 200);
  assert.equal((await categories.json()).successful, true);
  const shippingRates = await fetch(`${baseUrl}/api/orders/shipping-rates`);
  assert.equal(shippingRates.status, 200);
  assert.deepEqual((await shippingRates.json()).data, [{ governorate: 'Cairo', fee: 50 }]);

  for (const path of [
    '/api/orders',
    '/api/orders/my-orders',
    '/api/orders/track/42',
    '/api/dashboard',
    '/api/admin/stats',
    '/api/users',
    '/api/users/userInfo',
  ]) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 401, `${path} must not be public`);
  }
});

test('accepts guest checkout through the public order route', async (t) => {
  readyDatabase(t);
  const originals = {
    findOne: Orders.findOne,
    find: Products.find,
    save: Orders.prototype.save,
    shippingFindOne: ShippingRates.findOne,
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
    price: 120,
    stock: true,
  }];
  ShippingRates.findOne = () => ({
    lean: async () => ({ rates: [{ governorate: 'Giza', fee: 40 }] }),
  });
  t.after(() => {
    Orders.findOne = originals.findOne;
    Products.find = originals.find;
    Orders.prototype.save = originals.save;
    ShippingRates.findOne = originals.shippingFindOne;
  });

  const baseUrl = await startTestServer(t);
  const response = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': '6c06dabb-bf1a-430d-89c5-2851723d0570',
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
  assert.equal(result.data.totalPrice, 160);
  assert.equal(saved.user, null);
  assert.equal('name' in result.data, false);
});

test('requires admin authentication for dashboard and administrative writes', async (t) => {
  readyDatabase(t);
  const baseUrl = await startTestServer(t);

  const dashboard = await fetch(`${baseUrl}/api/dashboard`);
  assert.equal(dashboard.status, 401);

  const updateRates = await fetch(`${baseUrl}/api/admin/shipping-rates`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rates: [{ governorate: 'Cairo', fee: 50 }] }),
  });
  assert.equal(updateRates.status, 401);

  const modifyProduct = await fetch(`${baseUrl}/api/products/product-1`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ price: 1 }),
  });
  assert.equal(modifyProduct.status, 401);
});
