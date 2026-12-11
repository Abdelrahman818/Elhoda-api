const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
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

test('Firebase Admin auth loads when CommonJS cannot require ESM modules', () => {
  assert.doesNotThrow(() => {
    execFileSync(process.execPath, [
      '--no-experimental-require-module',
      '-e',
      "require('firebase-admin/auth')",
    ], {
      cwd: path.resolve(__dirname, '..'),
      stdio: 'pipe',
    });
  });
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

test('Firebase users require no password and never expose their Firebase UID', () => {
  const firebaseCustomer = new Users({
    name: 'Firebase customer',
    email: 'firebase@example.test',
    firebaseUid: 'firebase-customer-uid',
  });

  assert.equal(firebaseCustomer.validateSync(), undefined);
  assert.equal(Users.schema.path('firebaseUid').options.sparse, true);
  assert.equal(firebaseCustomer.toJSON().firebaseUid, undefined);
});

test('exchanges a verified Firebase identity for an API token and creates a customer', async (t) => {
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

  const response = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'verified-firebase-token' } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(createdUser.firebaseUid, 'firebase-customer-uid');
  assert.equal(createdUser.email, 'customer@example.test');
  assert.equal(createdUser.pwd, undefined);
  assert.equal(response.body.data.user.isAdmin, false);
  assert.equal(response.body.data.user.firebaseUid, undefined);
  const payload = jwt.verify(response.body.data.token, process.env.TOKEN_SECRET_KEY, {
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
    select: async () => (filter.firebaseUid ? null : existingUser),
  });
  Users.create = async () => assert.fail('an existing customer must be linked, not recreated');

  const response = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'verified-firebase-token' } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(saved, true);
  assert.equal(existingUser.firebaseUid, 'firebase-customer-uid');
  assert.equal(response.body.data.user._id, 'existing-customer-id');
});

test('rejects unverified Firebase identities before looking up or creating accounts', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  let lookups = 0;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
  });
  mockFirebase(t, async () => ({
    uid: 'unverified-firebase-uid',
    email: 'customer@example.test',
    email_verified: false,
  }));
  Users.findOne = () => {
    lookups += 1;
    return { select: async () => null };
  };
  Users.create = async () => assert.fail('unverified identities must not create accounts');

  const response = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'unverified-token' } }, response);

  assert.equal(response.statusCode, 403);
  assert.equal(lookups, 0);
});

test('rejects admin Firebase sign-in and malformed token requests', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
  });
  mockFirebase(t, async () => ({
    uid: 'firebase-admin-uid',
    email: 'admin@example.test',
    email_verified: true,
  }));
  Users.findOne = (filter) => ({
    select: async () => (filter.firebaseUid ? null : ({
      _id: 'admin-record-id',
      email: 'admin@example.test',
      isAdmin: true,
      isActive: true,
    })),
  });
  Users.create = async () => assert.fail('Firebase sign-in must not create an admin account');

  const adminResponse = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'firebase-token' } }, adminResponse);
  assert.equal(adminResponse.statusCode, 403);

  const malformedResponse = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'firebase-token', extra: true } }, malformedResponse);
  assert.equal(malformedResponse.statusCode, 400);
});

test('rejects invalid Firebase tokens and reports verifier outages', async (t) => {
  const originalConsoleError = console.error;
  t.after(() => {
    console.error = originalConsoleError;
  });

  let verifierError = Object.assign(new Error('expired'), {
    code: 'auth/id-token-expired',
  });
  mockFirebase(t, async () => { throw verifierError; });
  const invalidResponse = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'expired-token' } }, invalidResponse);
  assert.equal(invalidResponse.statusCode, 401);

  console.error = () => {};
  verifierError = Object.assign(new Error('firebase credentials unavailable'), {
    code: 'app/invalid-credential',
  });
  const unavailableResponse = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'token' } }, unavailableResponse);
  assert.equal(unavailableResponse.statusCode, 503);
});

test('logs a safe failure phase when the Firebase account lookup fails', async (t) => {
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

  const response = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'verified-firebase-token' } }, response);

  assert.equal(response.statusCode, 500);
  assert.equal(log[0], 'Firebase customer sign-in failed');
  assert.deepEqual(log[1], {
    phase: 'account-lookup',
    error: 'MongoServerError',
    code: 91,
  });
});

test('returns service unavailable for missing Firebase config without failing the API process', async (t) => {
  const firebaseVariables = [
    'FIREBASE_PROJECT_ID',
    'FIREBASE_CLIENT_EMAIL',
    'FIREBASE_PRIVATE_KEY',
  ];
  const originalValues = Object.fromEntries(
    firebaseVariables.map((name) => [name, process.env[name]])
  );
  const originalConsoleError = console.error;
  let log;
  for (const name of firebaseVariables) delete process.env[name];
  console.error = (...args) => { log = args; };
  t.after(() => {
    for (const name of firebaseVariables) {
      if (originalValues[name] === undefined) delete process.env[name];
      else process.env[name] = originalValues[name];
    }
    console.error = originalConsoleError;
  });

  const response = mockResponse();
  await exchangeFirebaseToken({ body: { idToken: 'verified-firebase-token' } }, response);

  assert.equal(response.statusCode, 503);
  assert.deepEqual(log, [
    'Firebase Admin initialization failed',
    {
      error: 'Error',
      code: 'unknown',
      nodeVersion: process.version,
      projectIdConfigured: false,
      clientEmailConfigured: false,
      privateKeyConfigured: false,
    },
  ]);
});
