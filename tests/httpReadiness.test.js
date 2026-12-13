const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'https://store.example.test,https://dashboard.elhodah.shop';
process.env.DATABASE_CONNECTION_STRING = 'mongodb://unit-test.invalid/elhoda';

const mongoose = require('mongoose');
const { app } = require('../connection');

async function startTestServer(t) {
  const server = app.listen(0);
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('serves liveness and readiness separately and applies the configured CORS allowlist', async (t) => {
  const originalConnect = mongoose.connect;
  const originalState = mongoose.connection._readyState;
  mongoose.connection._readyState = 0;
  mongoose.connect = async () => {
    throw new Error('mock database unavailable');
  };
  t.after(() => {
    mongoose.connect = originalConnect;
    mongoose.connection._readyState = originalState;
  });

  const baseUrl = await startTestServer(t);

  const liveResponse = await fetch(`${baseUrl}/health/live`);
  assert.equal(liveResponse.status, 200);
  assert.deepEqual(await liveResponse.json(), { status: 'ok' });

  const readinessResponse = await fetch(`${baseUrl}/health/ready`);
  assert.equal(readinessResponse.status, 503);
  assert.deepEqual(await readinessResponse.json(), {
    status: 'not_ready',
    database: 'disconnected',
  });

  const allowedCorsResponse = await fetch(`${baseUrl}/api/orders`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://store.example.test',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,content-type,idempotency-key',
    },
  });
  assert.equal(allowedCorsResponse.headers.get('access-control-allow-origin'), 'https://store.example.test');
  assert.equal(allowedCorsResponse.headers.get('access-control-allow-credentials'), 'true');
  const allowedHeaders = allowedCorsResponse.headers.get('access-control-allow-headers');
  assert.ok(allowedHeaders);
  assert.match(allowedHeaders, /authorization/i);
  assert.match(allowedHeaders, /content-type/i);
  assert.match(allowedHeaders, /idempotency-key/i);

  const dashboardCorsResponse = await fetch(`${baseUrl}/api/orders`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://dashboard.elhodah.shop',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
  assert.equal(
    dashboardCorsResponse.headers.get('access-control-allow-origin'),
    'https://dashboard.elhodah.shop'
  );
  assert.equal(dashboardCorsResponse.headers.get('access-control-allow-credentials'), 'true');

  const blockedCorsResponse = await fetch(`${baseUrl}/api/orders`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://untrusted.example.test',
      'Access-Control-Request-Method': 'GET',
    },
  });
  assert.equal(blockedCorsResponse.headers.get('access-control-allow-origin'), null);
  assert.equal(blockedCorsResponse.headers.get('access-control-allow-headers'), null);
});

test('Firebase sign-in exchange validates anonymous ID-token requests', async (t) => {
  const originalState = mongoose.connection._readyState;
  mongoose.connection._readyState = 1;
  t.after(() => {
    mongoose.connection._readyState = originalState;
  });

  const baseUrl = await startTestServer(t);
  const missingTokenResponse = await fetch(`${baseUrl}/api/auth/firebase`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(missingTokenResponse.status, 400);

  const malformedResponse = await fetch(`${baseUrl}/api/auth/firebase`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: 'token', extra: true }),
  });
  assert.equal(malformedResponse.status, 400);
});

test('rate-limits authentication requests after the configured threshold', async (t) => {
  const originalConnect = mongoose.connect;
  const originalState = mongoose.connection._readyState;
  mongoose.connection._readyState = 0;
  mongoose.connect = async () => {
    mongoose.connection._readyState = 1;
    return mongoose;
  };
  t.after(() => {
    mongoose.connect = originalConnect;
    mongoose.connection._readyState = originalState;
  });

  const baseUrl = await startTestServer(t);
  let lastResponse;
  for (let request = 0; request < 31; request += 1) {
    lastResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  }

  assert.equal(lastResponse.status, 429);
  assert.equal((await lastResponse.json()).successful, false);
});
