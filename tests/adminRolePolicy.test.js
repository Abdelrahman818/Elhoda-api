const test = require('node:test');
const assert = require('node:assert/strict');

const admin = require('../firebase-admin');
const Users = require('../models/Users');
const { syncUser } = require('../controllers/authController');
const { defineRole, verifyAdmin } = require('../middleware/verifyUser');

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

function mockRequest(token = 'firebase-token') {
  return {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    cookies: {},
  };
}

function mockFirebaseAndUser(t, { decodedToken, user, verifyError } = {}) {
  const originalAuth = admin.auth;
  const originalFindOne = Users.findOne;
  t.after(() => {
    admin.auth = originalAuth;
    Users.findOne = originalFindOne;
  });

  admin.auth = () => ({
    verifyIdToken: async () => {
      if (verifyError) throw verifyError;
      return decodedToken || { uid: 'firebase-user-id' };
    },
  });
  Users.findOne = async (query) => {
    if (query.firebaseUid) return user || null;
    if (query.email) return user || null;
    return null;
  };
}

async function checkRole(req) {
  const res = mockResponse();
  await defineRole(req, res);
  return res;
}

async function checkProtectedRoute(req) {
  const res = mockResponse();
  let nextCalled = false;
  await verifyAdmin(req, res, () => { nextCalled = true; });
  return { res, nextCalled };
}

test('MongoDB admin is reported by getRole and can pass verifyAdmin', async (t) => {
  mockFirebaseAndUser(t, {
    decodedToken: { uid: 'firebase-user-id', admin: false },
    user: { _id: 'admin-record', isAdmin: true },
  });

  const role = await checkRole(mockRequest());
  const { res, nextCalled } = await checkProtectedRoute(mockRequest());

  assert.equal(role.statusCode, 200);
  assert.equal(role.body.isAdmin, true);
  assert.equal(nextCalled, true);
  assert.equal(res.statusCode, null);
});

test('ordinary MongoDB user remains non-admin even when the verified token contains an admin claim', async (t) => {
  mockFirebaseAndUser(t, {
    decodedToken: { uid: 'firebase-user-id', admin: true },
    user: { _id: 'customer-record', isAdmin: false },
  });

  const role = await checkRole(mockRequest());
  const { res, nextCalled } = await checkProtectedRoute(mockRequest());

  assert.equal(role.statusCode, 200);
  assert.equal(role.body.isAdmin, false);
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('MongoDB role wins when it conflicts with the Firebase token admin claim', async (t) => {
  mockFirebaseAndUser(t, {
    decodedToken: { uid: 'firebase-user-id', admin: false },
    user: { _id: 'admin-record', isAdmin: true },
  });

  const { nextCalled } = await checkProtectedRoute(mockRequest());
  assert.equal(nextCalled, true);
});

test('missing MongoDB user is not authorized by a Firebase admin claim', async (t) => {
  mockFirebaseAndUser(t, {
    decodedToken: { uid: 'unmapped-id', admin: true },
    user: null,
  });

  const role = await checkRole(mockRequest());
  const { res, nextCalled } = await checkProtectedRoute(mockRequest());

  assert.equal(role.statusCode, 200);
  assert.equal(role.body.isAdmin, false);
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('verified email may match an existing account, but unverified email cannot map an admin identity', async (t) => {
  const originalAuth = admin.auth;
  const originalFindOne = Users.findOne;
  t.after(() => {
    admin.auth = originalAuth;
    Users.findOne = originalFindOne;
  });

  let queries = 0;
  admin.auth = () => ({
    verifyIdToken: async () => ({
      uid: 'new-firebase-id',
      email: 'admin@example.test',
      email_verified: false,
    }),
  });
  Users.findOne = async (query) => {
    queries += 1;
    assert.deepEqual(query, { firebaseUid: 'new-firebase-id' });
    return null;
  };

  const role = await checkRole(mockRequest());
  const { res, nextCalled } = await checkProtectedRoute(mockRequest());

  assert.equal(queries, 2);
  assert.equal(role.body.isAdmin, false);
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('invalid and expired Firebase tokens are rejected by role checks and protected routes', async (t) => {
  const originalAuth = admin.auth;
  const originalFindOne = Users.findOne;
  const originalConsoleError = console.error;
  t.after(() => {
    admin.auth = originalAuth;
    Users.findOne = originalFindOne;
    console.error = originalConsoleError;
  });
  console.error = () => {};

  for (const code of ['auth/invalid-id-token', 'auth/id-token-expired']) {
    admin.auth = () => ({
      verifyIdToken: async () => {
        throw Object.assign(new Error(code), { code });
      },
    });
    Users.findOne = async () => assert.fail('invalid token must not query users');

    const role = await checkRole(mockRequest());
    const { res, nextCalled } = await checkProtectedRoute(mockRequest());
    assert.equal(role.statusCode, 401);
    assert.equal(role.body.isAdmin, undefined);
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  }
});

test('missing authentication is rejected by role checks and protected routes', async (t) => {
  mockFirebaseAndUser(t, {
    user: { _id: 'admin-record', isAdmin: true },
  });
  Users.findOne = async () => assert.fail('missing token must not query users');

  const role = await checkRole(mockRequest(null));
  const { res, nextCalled } = await checkProtectedRoute(mockRequest(null));
  assert.equal(role.statusCode, 401);
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('sync refuses to link an existing account when Firebase email is unverified', async (t) => {
  const originalFindOne = Users.findOne;
  const originalSave = Users.prototype.save;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.prototype.save = originalSave;
  });

  let queryCount = 0;
  const existingAccount = { _id: 'admin-record', email: 'admin@example.test', isAdmin: true };
  Users.findOne = async (query) => {
    queryCount += 1;
    if (query.firebaseUid) return null;
    if (query.email) return existingAccount;
    return null;
  };
  Users.prototype.save = async () => assert.fail('unverified identity must not be linked or created');

  const res = mockResponse();
  await syncUser({
    user: {
      uid: 'unverified-firebase-id',
      email: 'admin@example.test',
      email_verified: false,
    },
  }, res);

  assert.equal(queryCount, 2);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.successful, false);
  assert.equal(existingAccount.firebaseUid, undefined);
});
