const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'https://store.example.test';
process.env.DATABASE_CONNECTION_STRING = 'mongodb://unit-test.invalid/elhoda';

const mongoose = require('mongoose');
const Products = require('../models/Products');
const Orders = require('../models/Orders');
const PendingImageDeletion = require('../models/PendingImageDeletion');
const ShippingRates = require('../models/ShippingRates');
const originalConnect = mongoose.connect;
const originalState = mongoose.connection._readyState;
const originalProductFind = Products.find;
const originalOrdersCreateIndexes = Orders.createIndexes;
const originalPendingCreateIndexes = PendingImageDeletion.createIndexes;
const originalShippingCreateIndexes = ShippingRates.createIndexes;

function loadDatabaseHelper() {
  const helperPath = require.resolve('../config/database');
  delete require.cache[helperPath];
  return require(helperPath);
}

test('shares concurrent connection attempts and reuses an established connection', async (t) => {
  let finishConnection;
  let connectCalls = 0;
  mongoose.connection._readyState = 0;
  mongoose.connect = () => {
    connectCalls += 1;
    mongoose.connection._readyState = 2;
    return new Promise((resolve) => { finishConnection = resolve; });
  };
  t.after(() => {
    mongoose.connect = originalConnect;
    mongoose.connection._readyState = originalState;
  });

  const { connectToDatabase } = loadDatabaseHelper();
  const firstRequest = connectToDatabase();
  const secondRequest = connectToDatabase();
  const thirdRequest = connectToDatabase();
  assert.equal(connectCalls, 1);

  mongoose.connection._readyState = 1;
  finishConnection(mongoose);
  const results = await Promise.all([firstRequest, secondRequest, thirdRequest]);
  assert.ok(results.every((connection) => connection === mongoose));
  assert.equal(await connectToDatabase(), mongoose.connection);
  assert.equal(connectCalls, 1);
});

test('clears a failed connection attempt so later requests can retry', async (t) => {
  let connectCalls = 0;
  mongoose.connection._readyState = 0;
  mongoose.connect = async () => {
    connectCalls += 1;
    if (connectCalls === 1) throw new Error('mock connection failure');
    mongoose.connection._readyState = 1;
    return mongoose;
  };
  t.after(() => {
    mongoose.connect = originalConnect;
    mongoose.connection._readyState = originalState;
  });

  const { connectToDatabase } = loadDatabaseHelper();
  await assert.rejects(connectToDatabase(), /mock connection failure/);
  assert.equal(await connectToDatabase(), mongoose);
  assert.equal(connectCalls, 2);
});

test('deduplicates index initialization and retries it after a failure', async (t) => {
  const originalOrdersIndexes = Orders.createIndexes;
  const originalPendingIndexes = PendingImageDeletion.createIndexes;
  const originalShippingIndexes = ShippingRates.createIndexes;
  let ordersIndexCalls = 0;
  let pendingIndexCalls = 0;
  let shouldFail = true;
  mongoose.connection._readyState = 1;
  Orders.createIndexes = async () => {
    ordersIndexCalls += 1;
    if (shouldFail) throw new Error('mock index failure');
  };
  PendingImageDeletion.createIndexes = async () => {
    pendingIndexCalls += 1;
  };
  ShippingRates.createIndexes = async () => {};
  t.after(() => {
    Orders.createIndexes = originalOrdersIndexes;
    PendingImageDeletion.createIndexes = originalPendingIndexes;
    ShippingRates.createIndexes = originalShippingIndexes;
  });

  const { ensureDatabaseIndexes } = loadDatabaseHelper();
  await assert.rejects(
    Promise.all([ensureDatabaseIndexes(), ensureDatabaseIndexes()]),
    /mock index failure/
  );
  assert.equal(ordersIndexCalls, 1);
  assert.equal(pendingIndexCalls, 1);

  shouldFail = false;
  await Promise.all([ensureDatabaseIndexes(), ensureDatabaseIndexes()]);
  assert.equal(ordersIndexCalls, 2);
  assert.equal(pendingIndexCalls, 2);
  await ensureDatabaseIndexes();
  assert.equal(ordersIndexCalls, 2);
});

test('waits for MongoDB before dispatching an API route handler', async (t) => {
  const events = [];
  mongoose.connection._readyState = 0;
  mongoose.connect = async () => {
    events.push('connected-start');
    await new Promise((resolve) => setImmediate(resolve));
    mongoose.connection._readyState = 1;
    events.push('connected');
    return mongoose;
  };
  Products.find = async () => {
    assert.equal(mongoose.connection.readyState, 1);
    events.push('route');
    return [];
  };
  t.after(() => {
    mongoose.connect = originalConnect;
    mongoose.connection._readyState = originalState;
    Products.find = originalProductFind;
    Orders.createIndexes = originalOrdersCreateIndexes;
    PendingImageDeletion.createIndexes = originalPendingCreateIndexes;
  });

  const { app } = require('../connection');
  const server = app.listen(0);
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/products`);
  assert.equal(response.status, 200);
  assert.deepEqual(events, ['connected-start', 'connected', 'route']);
});

test('returns service unavailable and skips the route when MongoDB cannot connect', async (t) => {
  mongoose.connection._readyState = 0;
  mongoose.connect = async () => {
    throw new Error('mock database unavailable');
  };
  Products.find = async () => {
    assert.fail('database route must not run after connection failure');
  };
  t.after(() => {
    mongoose.connect = originalConnect;
    mongoose.connection._readyState = originalState;
    Products.find = originalProductFind;
  });

  const { app } = require('../connection');
  const server = app.listen(0);
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/products`);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).successful, false);
});
