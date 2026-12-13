const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const Users = require('../models/Users');
const authController = require('../controllers/authController');
const {
  authorizingUser,
  optionallyAuthorizingUser,
  verifyAdmin,
  verifySuperAdmin,
  defineRole,
} = require('../middleware/verifyUser');

const originalTokenSecret = process.env.TOKEN_SECRET_KEY;
process.env.TOKEN_SECRET_KEY = 'unit-test-api-secret-that-is-not-a-real-credential';

test.after(() => {
  if (originalTokenSecret === undefined) delete process.env.TOKEN_SECRET_KEY;
  else process.env.TOKEN_SECRET_KEY = originalTokenSecret;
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

function makeRequest(token) {
  return {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  };
}

function mockUserQuery(user) {
  return {
    select: async () => user,
  };
}

test('registers a customer with a hashed password and API-signed access token', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  let createdData;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
  });

  Users.findOne = () => ({ select: async () => null });
  Users.create = async (data) => {
    createdData = data;
    return { ...data, _id: 'customer-record-id', authVersion: 0 };
  };

  const res = mockResponse();
  await authController.register({
    body: {
      name: 'Customer',
      email: 'Customer@example.test',
      password: 'secure-password-1',
    },
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.successful, true);
  assert.notEqual(createdData.pwd, 'secure-password-1');
  assert.equal(await require('bcrypt').compare('secure-password-1', createdData.pwd), true);
  assert.equal(res.body.data.user.isAdmin, false);
  assert.equal(res.body.data.user.role, 'client');
  assert.equal(res.body.data.user.pwd, undefined);
  const payload = jwt.verify(res.body.data.token, process.env.TOKEN_SECRET_KEY, {
    algorithms: ['HS256'],
    issuer: 'elhoda-api',
    audience: 'elhoda-client',
  });
  assert.equal(payload.sub, 'customer-record-id');
  assert.equal(payload.ver, 0);
});

test('authenticates with the stored password and does not reveal whether an email exists', async (t) => {
  const bcrypt = require('bcrypt');
  const originalFindOne = Users.findOne;
  t.after(() => {
    Users.findOne = originalFindOne;
  });

  const user = {
    _id: 'customer-record-id',
    name: 'Customer',
    email: 'customer@example.test',
    pwd: await bcrypt.hash('secure-password-1', 4),
    authVersion: 2,
    isActive: true,
    isAdmin: false,
  };
  let selectedFields;
  Users.findOne = () => ({
    select(fields) {
      selectedFields = fields;
      return Promise.resolve(user);
    },
  });

  const res = mockResponse();
  await authController.login({
    body: { email: 'CUSTOMER@example.test', password: 'secure-password-1' },
  }, res);

  assert.equal(selectedFields, '+pwd +authVersion');
  assert.equal(res.statusCode, 200);
  const payload = jwt.verify(res.body.data.token, process.env.TOKEN_SECRET_KEY);
  assert.equal(payload.sub, 'customer-record-id');
  assert.equal(payload.ver, 2);

  const wrongPasswordResponse = mockResponse();
  await authController.login({
    body: { email: 'customer@example.test', password: 'wrong-password-1' },
  }, wrongPasswordResponse);
  assert.equal(wrongPasswordResponse.statusCode, 401);
  assert.equal(wrongPasswordResponse.body.msg, 'Email or password is incorrect');

  Users.findOne = () => ({ select: async () => null });
  const missingUserResponse = mockResponse();
  await authController.login({
    body: { email: 'missing@example.test', password: 'secure-password-1' },
  }, missingUserResponse);
  assert.equal(missingUserResponse.statusCode, 401);
  assert.equal(missingUserResponse.body.msg, wrongPasswordResponse.body.msg);
});

test('creates the configured initial admin on login when no admin exists', async (t) => {
  const bcrypt = require('bcrypt');
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  const originalCountDocuments = Users.countDocuments;
  const originalAdminEmail = process.env.INITIAL_ADMIN_EMAIL;
  const originalAdminName = process.env.INITIAL_ADMIN_NAME;
  const originalAdminPassword = process.env.INITIAL_ADMIN_PASSWORD;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
    Users.countDocuments = originalCountDocuments;
    if (originalAdminEmail === undefined) delete process.env.INITIAL_ADMIN_EMAIL;
    else process.env.INITIAL_ADMIN_EMAIL = originalAdminEmail;
    if (originalAdminName === undefined) delete process.env.INITIAL_ADMIN_NAME;
    else process.env.INITIAL_ADMIN_NAME = originalAdminName;
    if (originalAdminPassword === undefined) delete process.env.INITIAL_ADMIN_PASSWORD;
    else process.env.INITIAL_ADMIN_PASSWORD = originalAdminPassword;
  });

  process.env.INITIAL_ADMIN_EMAIL = 'admin@example.test';
  process.env.INITIAL_ADMIN_NAME = 'Platform Admin';
  process.env.INITIAL_ADMIN_PASSWORD = 'initial-admin-password-1';
  Users.countDocuments = async () => 0;
  let createdUser;
  Users.findOne = () => ({ select: async () => createdUser });
  Users.create = async (data) => {
    createdUser = { ...data, _id: 'initial-admin-id', authVersion: 0 };
    return createdUser;
  };

  const res = mockResponse();
  await authController.login({
    body: {
      email: 'ADMIN@example.test',
      password: 'initial-admin-password-1',
    },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(createdUser.name, 'Platform Admin');
  assert.equal(createdUser.email, 'admin@example.test');
  assert.equal(createdUser.isAdmin, true);
  assert.equal(createdUser.isSuperAdmin, true);
  assert.equal(await bcrypt.compare('initial-admin-password-1', createdUser.pwd), true);
  assert.equal(res.body.data.user.isAdmin, true);
  assert.equal(res.body.data.user.isSuperAdmin, true);
  assert.equal(res.body.data.user.role, 'superadmin');
  const payload = jwt.verify(res.body.data.token, process.env.TOKEN_SECRET_KEY);
  assert.equal(payload.sub, 'initial-admin-id');

  const subsequentLogin = mockResponse();
  await authController.login({
    body: {
      email: 'admin@example.test',
      password: 'initial-admin-password-1',
    },
  }, subsequentLogin);
  assert.equal(subsequentLogin.statusCode, 200);
  assert.equal(subsequentLogin.body.data.user.isAdmin, true);
});

test('configured initial admin credentials bootstrap the superadmin despite other admins', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  const originalAdminEmail = process.env.INITIAL_ADMIN_EMAIL;
  const originalAdminPassword = process.env.INITIAL_ADMIN_PASSWORD;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
    if (originalAdminEmail === undefined) delete process.env.INITIAL_ADMIN_EMAIL;
    else process.env.INITIAL_ADMIN_EMAIL = originalAdminEmail;
    if (originalAdminPassword === undefined) delete process.env.INITIAL_ADMIN_PASSWORD;
    else process.env.INITIAL_ADMIN_PASSWORD = originalAdminPassword;
  });

  process.env.INITIAL_ADMIN_EMAIL = 'admin@example.test';
  process.env.INITIAL_ADMIN_PASSWORD = 'initial-admin-password-1';
  let createdUser;
  Users.findOne = () => ({ select: async () => createdUser });
  Users.create = async (data) => {
    createdUser = { ...data, _id: 'initial-admin-id', authVersion: 0 };
    return createdUser;
  };

  const res = mockResponse();
  await authController.login({
    body: {
      email: 'admin@example.test',
      password: 'initial-admin-password-1',
    },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(createdUser.isSuperAdmin, true);
});

test('allows configured credentials for the existing active initial admin after other admins are added', async (t) => {
  const originalFindOne = Users.findOne;
  const originalAdminEmail = process.env.INITIAL_ADMIN_EMAIL;
  const originalAdminPassword = process.env.INITIAL_ADMIN_PASSWORD;
  t.after(() => {
    Users.findOne = originalFindOne;
    if (originalAdminEmail === undefined) delete process.env.INITIAL_ADMIN_EMAIL;
    else process.env.INITIAL_ADMIN_EMAIL = originalAdminEmail;
    if (originalAdminPassword === undefined) delete process.env.INITIAL_ADMIN_PASSWORD;
    else process.env.INITIAL_ADMIN_PASSWORD = originalAdminPassword;
  });

  process.env.INITIAL_ADMIN_EMAIL = 'admin@example.test';
  process.env.INITIAL_ADMIN_PASSWORD = 'initial-admin-password-1';
  Users.findOne = () => ({
    select: async () => ({
      _id: 'initial-admin-id',
      email: 'admin@example.test',
      isAdmin: true,
      isSuperAdmin: true,
      isActive: true,
      authVersion: 0,
    }),
  });

  const res = mockResponse();
  await authController.login({
    body: {
      email: 'admin@example.test',
      password: 'initial-admin-password-1',
    },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.user.isAdmin, true);
  assert.equal(res.body.data.user.isSuperAdmin, true);
  const payload = jwt.verify(res.body.data.token, process.env.TOKEN_SECRET_KEY);
  assert.equal(payload.sub, 'initial-admin-id');
});

test('does not promote a registered customer using configured admin credentials', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  const originalAdminEmail = process.env.INITIAL_ADMIN_EMAIL;
  const originalAdminPassword = process.env.INITIAL_ADMIN_PASSWORD;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
    if (originalAdminEmail === undefined) delete process.env.INITIAL_ADMIN_EMAIL;
    else process.env.INITIAL_ADMIN_EMAIL = originalAdminEmail;
    if (originalAdminPassword === undefined) delete process.env.INITIAL_ADMIN_PASSWORD;
    else process.env.INITIAL_ADMIN_PASSWORD = originalAdminPassword;
  });

  process.env.INITIAL_ADMIN_EMAIL = 'admin@example.test';
  process.env.INITIAL_ADMIN_PASSWORD = 'initial-admin-password-1';
  Users.findOne = () => ({
    select: async () => ({
      _id: 'customer-record-id',
      email: 'admin@example.test',
      isAdmin: false,
      isActive: true,
    }),
  });
  Users.create = async () => assert.fail('must not promote an existing customer');

  const res = mockResponse();
  await authController.login({
    body: {
      email: 'admin@example.test',
      password: 'initial-admin-password-1',
    },
  }, res);

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.msg, 'Email or password is incorrect');
});

test('does not let public registration claim an existing account without a password', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
  });

  Users.findOne = () => ({
    select: async () => ({ _id: 'legacy-account-id', email: 'existing@example.test' }),
  });
  Users.create = async () => assert.fail('an existing account must never be replaced');
  const res = mockResponse();
  await authController.register({
    body: {
      name: 'Account claimant',
      email: 'existing@example.test',
      password: 'new-account-password',
    },
  }, res);

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.successful, false);
});

test('accepts a valid API token and attaches the current database user', async (t) => {
  const originalFindById = Users.findById;
  t.after(() => {
    Users.findById = originalFindById;
  });

  const user = {
    _id: 'customer-record-id',
    name: 'Customer',
    email: 'customer@example.test',
    isAdmin: false,
    isActive: true,
    authVersion: 3,
  };
  let selectedFields;
  Users.findById = (id) => {
    assert.equal(id, user._id);
    return {
      select(fields) {
        selectedFields = fields;
        return Promise.resolve(user);
      },
    };
  };
  const token = jwt.sign(
    { ver: 3 },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: user._id,
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
    }
  );
  const req = makeRequest(token);
  const res = mockResponse();
  let nextCalled = false;
  await authorizingUser(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(selectedFields.includes('+authVersion'), true);
  assert.equal(req.userId, user._id);
  assert.equal(req.isAdmin, false);
  assert.equal(res.statusCode, null);
});

test('optional catalog authorization preserves public access and recognizes admins', async (t) => {
  const originalFindById = Users.findById;
  t.after(() => {
    Users.findById = originalFindById;
  });

  const anonymousRequest = makeRequest();
  const anonymousResponse = mockResponse();
  let anonymousNextCalled = false;
  await optionallyAuthorizingUser(anonymousRequest, anonymousResponse, () => {
    anonymousNextCalled = true;
  });
  assert.equal(anonymousNextCalled, true);
  assert.equal(anonymousRequest.isAdmin, false);
  assert.equal(anonymousRequest.isSuperAdmin, false);
  assert.equal(anonymousResponse.statusCode, null);

  const admin = {
    _id: 'admin-record-id',
    isAdmin: true,
    isSuperAdmin: true,
    isActive: true,
    authVersion: 0,
  };
  Users.findById = () => mockUserQuery(admin);
  const token = jwt.sign(
    { ver: 0 },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: admin._id,
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
    }
  );
  const adminRequest = makeRequest(token);
  const adminResponse = mockResponse();
  let adminNextCalled = false;
  await optionallyAuthorizingUser(adminRequest, adminResponse, () => {
    adminNextCalled = true;
  });
  assert.equal(adminNextCalled, true);
  assert.equal(adminRequest.isAdmin, true);
  assert.equal(adminRequest.isSuperAdmin, true);
  assert.equal(adminResponse.statusCode, null);

  const invalidResponse = mockResponse();
  await optionallyAuthorizingUser(makeRequest('invalid-token'), invalidResponse, () => {
    assert.fail('an invalid token must not receive anonymous access');
  });
  assert.equal(invalidResponse.statusCode, 401);
});

test('rejects invalid, expired, inactive, and revoked tokens', async (t) => {
  const originalFindById = Users.findById;
  const originalConsoleError = console.error;
  t.after(() => {
    Users.findById = originalFindById;
    console.error = originalConsoleError;
  });
  console.error = () => {};

  const invalidResponse = mockResponse();
  await authorizingUser(makeRequest('invalid-token'), invalidResponse, () => {
    assert.fail('invalid token must not continue');
  });
  assert.equal(invalidResponse.statusCode, 401);

  const tokenFor = (version) => jwt.sign(
    { ver: version },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: 'customer-record-id',
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
      expiresIn: -1,
    }
  );
  const expiredResponse = mockResponse();
  await authorizingUser(makeRequest(tokenFor(0)), expiredResponse, () => {
    assert.fail('expired token must not continue');
  });
  assert.equal(expiredResponse.statusCode, 401);

  Users.findById = () => mockUserQuery({
    _id: 'customer-record-id',
    isAdmin: false,
    isActive: false,
    authVersion: 0,
  });
  const activeToken = jwt.sign(
    { ver: 0 },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: 'customer-record-id',
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
    }
  );
  const inactiveResponse = mockResponse();
  await authorizingUser(makeRequest(activeToken), inactiveResponse, () => {
    assert.fail('inactive user must not continue');
  });
  assert.equal(inactiveResponse.statusCode, 401);

  Users.findById = () => mockUserQuery({
    _id: 'customer-record-id',
    isAdmin: false,
    isActive: true,
    authVersion: 1,
  });
  const revokedResponse = mockResponse();
  await authorizingUser(makeRequest(activeToken), revokedResponse, () => {
    assert.fail('revoked token must not continue');
  });
  assert.equal(revokedResponse.statusCode, 401);
});

test('admin access uses the current database role, not a client-provided claim', async (t) => {
  const originalFindById = Users.findById;
  t.after(() => {
    Users.findById = originalFindById;
  });

  const token = jwt.sign(
    { ver: 0, isAdmin: true },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: 'customer-record-id',
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
    }
  );
  Users.findById = () => mockUserQuery({
    _id: 'customer-record-id',
    isAdmin: false,
    isActive: true,
    authVersion: 0,
  });

  const roleResponse = mockResponse();
  let roleNextCalled = false;
  const roleRequest = makeRequest(token);
  await authorizingUser(roleRequest, roleResponse, () => {
    roleNextCalled = true;
    defineRole(roleRequest, roleResponse);
  });
  assert.equal(roleNextCalled, true);
  assert.equal(roleResponse.body.isAdmin, false);
  assert.equal(roleResponse.body.isSuperAdmin, false);
  assert.equal(roleResponse.body.role, 'client');

  const adminResponse = mockResponse();
  let adminNextCalled = false;
  await verifyAdmin(makeRequest(token), adminResponse, () => { adminNextCalled = true; });
  assert.equal(adminNextCalled, false);
  assert.equal(adminResponse.statusCode, 403);
});

test('superadministrator access requires the current database superadmin flag', async (t) => {
  const originalFindById = Users.findById;
  t.after(() => {
    Users.findById = originalFindById;
  });

  const token = jwt.sign(
    { ver: 0, isAdmin: true, isSuperAdmin: true },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: 'administrator-id',
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
    }
  );
  Users.findById = () => mockUserQuery({
    _id: 'administrator-id',
    isAdmin: true,
    isSuperAdmin: false,
    isActive: true,
    authVersion: 0,
  });

  const denied = mockResponse();
  await verifySuperAdmin(makeRequest(token), denied, () => {
    assert.fail('an administrator must not receive superadmin access from token claims');
  });
  assert.equal(denied.statusCode, 403);

  Users.findById = () => mockUserQuery({
    _id: 'administrator-id',
    isAdmin: true,
    isSuperAdmin: true,
    isActive: true,
    authVersion: 0,
  });
  const allowed = mockResponse();
  let nextCalled = false;
  const request = makeRequest(token);
  await verifySuperAdmin(request, allowed, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(request.isSuperAdmin, true);
  assert.equal(allowed.statusCode, null);
});

test('logout invalidates existing tokens by incrementing the account token version', async (t) => {
  const originalUpdateOne = Users.updateOne;
  t.after(() => {
    Users.updateOne = originalUpdateOne;
  });

  let update;
  Users.updateOne = async (...args) => {
    update = args;
    return { matchedCount: 1 };
  };
  const res = mockResponse();
  await authController.logout({ userId: 'customer-record-id' }, res);

  assert.deepEqual(update, [
    { _id: 'customer-record-id' },
    { $inc: { authVersion: 1 } },
  ]);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.successful, true);
});
