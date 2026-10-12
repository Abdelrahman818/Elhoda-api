const test = require('node:test');
const assert = require('node:assert/strict');

const admin = require('../firebase-admin');
const Users = require('../models/Users');
const { authorizingUser, verifyAdmin } = require('../middleware/verifyUser');

function mockResponse() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('verifies Firebase tokens and attaches the matching application user', async (t) => {
  const originalAuth = admin.auth;
  const originalFindOne = Users.findOne;
  t.after(() => {
    admin.auth = originalAuth;
    Users.findOne = originalFindOne;
  });

  admin.auth = () => ({
    verifyIdToken: async (token) => {
      assert.equal(token, 'valid-firebase-token');
      return { uid: 'firebase-uid', email: 'customer@example.test', email_verified: true };
    },
  });
  Users.findOne = async () => ({
    _id: 'user-record-id',
    isAdmin: false,
  });

  let nextCalled = false;
  const req = {
    headers: { authorization: 'Bearer valid-firebase-token' },
    cookies: {},
    path: '/orders',
  };
  const res = mockResponse();
  await authorizingUser(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.userId, 'user-record-id');
  assert.equal(req.user.uid, 'firebase-uid');
});

test('rejects invalid Firebase tokens and does not disguise database outages as auth failures', async (t) => {
  const originalAuth = admin.auth;
  const originalFindOne = Users.findOne;
  const originalConsoleError = console.error;
  t.after(() => {
    admin.auth = originalAuth;
    Users.findOne = originalFindOne;
    console.error = originalConsoleError;
  });
  console.error = () => {};
  admin.auth = () => ({
    verifyIdToken: async () => {
      throw Object.assign(new Error('invalid token'), { code: 'auth/argument-error' });
    },
  });

  const invalidResponse = mockResponse();
  await authorizingUser({
    headers: { authorization: 'Bearer invalid-token' },
    cookies: {},
    path: '/orders',
  }, invalidResponse, () => assert.fail('invalid token must not continue'));
  assert.equal(invalidResponse.statusCode, 401);

  admin.auth = () => ({
    verifyIdToken: async () => ({ uid: 'firebase-uid', email: 'customer@example.test' }),
  });
  Users.findOne = async () => {
    throw new Error('database unavailable');
  };
  const unavailableResponse = mockResponse();
  await authorizingUser({
    headers: { authorization: 'Bearer valid-token' },
    cookies: {},
    path: '/orders',
  }, unavailableResponse, () => assert.fail('database outage must not authorize'));
  assert.equal(unavailableResponse.statusCode, 503);
});

test('authorizes admin operations only after Firebase token verification and application role lookup', async (t) => {
  const originalAuth = admin.auth;
  const originalFindOne = Users.findOne;
  t.after(() => {
    admin.auth = originalAuth;
    Users.findOne = originalFindOne;
  });

  admin.auth = () => ({
    verifyIdToken: async () => ({ uid: 'admin-uid' }),
  });
  Users.findOne = async () => ({
    _id: 'admin-record-id',
    isAdmin: true,
  });

  const req = {
    headers: { authorization: 'Bearer admin-token' },
    cookies: {},
  };
  const res = mockResponse();
  let nextCalled = false;
  await verifyAdmin(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.userId, 'admin-record-id');
});
