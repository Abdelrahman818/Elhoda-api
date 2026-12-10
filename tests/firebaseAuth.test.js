const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const Users = require('../models/Users');
const firebaseAdmin = require('../services/firebaseAdmin');
const { exchangeFirebaseToken } = require('../controllers/authController');

const originalTokenSecret = process.env.TOKEN_SECRET_KEY;
process.env.TOKEN_SECRET_KEY = 'unit-test-api-secret-that-is-not-a-real-credential';

test.after(() => {
  if (originalTokenSecret === undefined) delete process.env.TOKEN_SECRET_KEY;
  else process.env.TOKEN_SECRET_KEY = originalTokenSecret;
});

test('allows Firebase customers without a legacy password', () => {
  const firebaseCustomer = new Users({
    name: 'Firebase customer',
    email: 'firebase@example.test',
    firebaseUid: 'firebase-customer-uid',
  });

  assert.equal(firebaseCustomer.validateSync(), undefined);
  assert.equal(Users.schema.path('firebaseUid').options.sparse, true);
  assert.equal(firebaseCustomer.toJSON().firebaseUid, undefined);
});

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

function mockFirebase(t, verifyIdToken) {
  const originalGetFirebaseAdminAuth = firebaseAdmin.getFirebaseAdminAuth;
  firebaseAdmin.getFirebaseAdminAuth = () => ({ verifyIdToken });
  t.after(() => {
    firebaseAdmin.getFirebaseAdminAuth = originalGetFirebaseAdminAuth;
  });
}

test('exchanges a verified Firebase identity for a customer API token', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  let createdUser;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
  });
  mockFirebase(t, async (idToken, checkRevoked) => {
    assert.equal(idToken, 'verified-firebase-token');
    assert.equal(checkRevoked, true);
    return {
      uid: 'firebase-customer-uid',
      email: 'Customer@example.test',
      email_verified: true,
      name: 'Customer',
    };
  });
  Users.findOne = () => ({ select: async () => null });
  Users.create = async (data) => {
    createdUser = { ...data, _id: 'customer-record-id', authVersion: 0 };
    return createdUser;
  };

  const res = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'verified-firebase-token' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(createdUser.firebaseUid, 'firebase-customer-uid');
  assert.equal(createdUser.email, 'customer@example.test');
  assert.equal(createdUser.pwd, undefined);
  assert.equal(res.body.data.user.isAdmin, false);
  const payload = jwt.verify(res.body.data.token, process.env.TOKEN_SECRET_KEY, {
    algorithms: ['HS256'],
    issuer: 'elhoda-api',
    audience: 'elhoda-client',
  });
  assert.equal(payload.sub, 'customer-record-id');
});

test('links a verified Firebase email to an existing customer record', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  let saved = false;
  const existingUser = {
    _id: 'existing-customer-id',
    name: 'Existing customer',
    email: 'customer@example.test',
    firebaseUid: undefined,
    authVersion: 2,
    isAdmin: false,
    isActive: true,
    save: async () => { saved = true; },
  };
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
  });
  mockFirebase(t, async () => ({
    uid: 'firebase-customer-uid',
    email: 'customer@example.test',
    email_verified: true,
  }));
  Users.findOne = (filter) => ({
    select: async () => filter.firebaseUid ? null : existingUser,
  });
  Users.create = async () => assert.fail('an existing customer must be linked, not recreated');

  const res = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'verified-firebase-token' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(saved, true);
  assert.equal(existingUser.firebaseUid, 'firebase-customer-uid');
  assert.equal(res.body.data.user._id, 'existing-customer-id');
});

test('requires a verified email and keeps Firebase sign-in separate from admin login', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
  });
  let databaseLookups = 0;
  Users.findOne = () => {
    databaseLookups += 1;
    return { select: async () => null };
  };
  Users.create = async () => assert.fail('invalid or admin Firebase identities must not create customers');

  let decodedIdentity = {
    uid: 'unverified-firebase-uid',
    email: 'customer@example.test',
    email_verified: false,
  };
  mockFirebase(t, async () => decodedIdentity);
  const unverifiedResponse = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'unverified-firebase-token' } }, unverifiedResponse);
  assert.equal(unverifiedResponse.statusCode, 403);
  assert.equal(databaseLookups, 0);

  decodedIdentity = {
    uid: 'firebase-admin-uid',
    email: 'admin@example.test',
    email_verified: true,
  };
  Users.findOne = (filter) => ({
    select: async () => filter.firebaseUid ? null : ({
      _id: 'admin-record-id',
      email: 'admin@example.test',
      isAdmin: true,
      isActive: true,
    }),
  });
  const adminResponse = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'admin-firebase-token' } }, adminResponse);
  assert.equal(adminResponse.statusCode, 403);
});

test('rejects invalid Firebase tokens and reports verifier configuration failures', async (t) => {
  let verifier = async () => {
    const error = new Error('expired');
    error.code = 'auth/id-token-expired';
    throw error;
  };
  mockFirebase(t, (...args) => verifier(...args));
  const invalidResponse = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'expired-token' } }, invalidResponse);
  assert.equal(invalidResponse.statusCode, 401);

  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });
  verifier = async () => {
    const error = new Error('firebase credentials unavailable');
    error.code = 'app/invalid-credential';
    throw error;
  };
  const unavailableResponse = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'token' } }, unavailableResponse);
  assert.equal(unavailableResponse.statusCode, 503);
});

test('logs a safe database error code for Firebase customer sign-in failures', async (t) => {
  const originalFindOne = Users.findOne;
  const originalConsoleError = console.error;
  const databaseError = Object.assign(new Error('do not log this message'), {
    name: 'MongoServerError',
    code: 91,
  });
  let log;
  t.after(() => {
    Users.findOne = originalFindOne;
    console.error = originalConsoleError;
  });
  mockFirebase(t, async () => ({
    uid: 'firebase-customer-uid',
    email: 'customer@example.test',
    email_verified: true,
  }));
  Users.findOne = () => ({
    select: () => Promise.reject(databaseError),
  });
  console.error = (...args) => { log = args; };

  const res = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'verified-firebase-token' } }, res);

  assert.equal(res.statusCode, 500);
  assert.equal(log[0], 'Firebase customer sign-in failed');
  assert.deepEqual(log[1], { error: 'MongoServerError', code: 91 });
});

test('rejects malformed Firebase exchange requests', async () => {
  const res = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'token', extra: true } }, res);
  assert.equal(res.statusCode, 400);
});
