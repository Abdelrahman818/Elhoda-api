const test = require('node:test');
const assert = require('node:assert/strict');

const Orders = require('../models/Orders');
const Users = require('../models/Users');
const AdminAuditLog = require('../models/AdminAuditLog');
const { updateOrder } = require('../controllers/orderController');
const {
  createUser,
  updateUserRole,
  updateUserStatus,
} = require('../controllers/usersController');

const actorId = '507f1f77bcf86cd799439011';
const targetId = '507f1f77bcf86cd799439012';

function makeResponse() {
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

test('superadmin account creation hashes passwords, assigns the admin role, and writes an audit record', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  const originalAuditCreate = AdminAuditLog.create;
  let createdData;
  const auditEntries = [];
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
    AdminAuditLog.create = originalAuditCreate;
  });

  Users.findOne = async (filter) => {
    assert.deepEqual(filter, {
      email: { $regex: '^new\\+admin@example\\.test$', $options: 'i' },
    });
    return null;
  };
  Users.create = async (data) => {
    createdData = data;
    return { _id: targetId, ...data };
  };
  AdminAuditLog.create = async (entry) => {
    auditEntries.push(entry);
    return entry;
  };

  const res = makeResponse();
  await createUser({
    userId: actorId,
    isSuperAdmin: true,
    body: {
      name: '  New administrator  ',
      email: 'New+Admin@Example.test',
      password: 'secure-password-1',
      role: 'admin',
    },
  }, res);

  assert.equal(res.statusCode, 201);
  assert.equal(createdData.name, 'New administrator');
  assert.equal(createdData.email, 'new+admin@example.test');
  assert.equal(await require('bcrypt').compare('secure-password-1', createdData.pwd), true);
  assert.equal(createdData.isAdmin, true);
  assert.deepEqual(res.body.data, {
    _id: targetId,
    name: 'New administrator',
    email: 'new+admin@example.test',
    role: 'admin',
    isAdmin: true,
    isSuperAdmin: false,
  });
  assert.deepEqual(auditEntries, [{
    actorUser: actorId,
    action: 'user.created',
    targetType: 'user',
    targetId,
    before: { exists: false },
    after: { role: 'admin' },
  }]);
  const auditDocument = new AdminAuditLog(auditEntries[0]);
  assert.equal(auditDocument.validateSync(), undefined);
});

test('admin account creation rejects invalid roles, extra fields, oversized passwords, and duplicate emails', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
  });

  let createCalls = 0;
  Users.create = async () => {
    createCalls += 1;
    return { _id: targetId };
  };
  Users.findOne = async () => null;
  const invalidRole = makeResponse();
  await createUser({
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'secure-password-1',
      role: 'superadmin',
    },
  }, invalidRole);
  assert.equal(invalidRole.statusCode, 400);

  const extraField = makeResponse();
  await createUser({
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'secure-password-1',
      role: 'client',
      authVersion: 99,
    },
  }, extraField);
  assert.equal(extraField.statusCode, 400);

  const oversizedPassword = makeResponse();
  await createUser({
    isSuperAdmin: true,
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'é'.repeat(37),
      role: 'admin',
    },
  }, oversizedPassword);
  assert.equal(oversizedPassword.statusCode, 400);
  assert.equal(createCalls, 0);

  Users.findOne = async () => ({ _id: targetId });
  const duplicate = makeResponse();
  await createUser({
    isSuperAdmin: true,
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'secure-password-1',
      role: 'admin',
    },
  }, duplicate);
  assert.equal(duplicate.statusCode, 409);
  assert.equal(createCalls, 0);

  const forbiddenAdmin = makeResponse();
  await createUser({
    isSuperAdmin: false,
    body: {
      name: 'New administrator',
      email: 'other-admin@example.test',
      password: 'secure-password-1',
      role: 'admin',
    },
  }, forbiddenAdmin);
  assert.equal(forbiddenAdmin.statusCode, 403);
  assert.equal(createCalls, 0);
});

test('admin account creation reports an audit failure after the account is saved', async (t) => {
  const originalFindOne = Users.findOne;
  const originalCreate = Users.create;
  const originalAuditCreate = AdminAuditLog.create;
  t.after(() => {
    Users.findOne = originalFindOne;
    Users.create = originalCreate;
    AdminAuditLog.create = originalAuditCreate;
  });

  Users.findOne = async () => null;
  Users.create = async (data) => ({ _id: targetId, ...data });
  AdminAuditLog.create = async () => {
    throw new Error('audit unavailable');
  };
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalConsoleError;
  });

  const res = makeResponse();
  await createUser({
    userId: actorId,
    isSuperAdmin: true,
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'secure-password-1',
      role: 'admin',
    },
  }, res);

  assert.equal(res.statusCode, 500);
  assert.match(res.body.msg, /account was created/i);
});

test('role changes use a separate endpoint and create an audit record', async (t) => {
  const originalFindById = Users.findById;
  const originalFindOneAndUpdate = Users.findOneAndUpdate;
  const originalAuditCreate = AdminAuditLog.create;
  const auditEntries = [];
  t.after(() => {
    Users.findById = originalFindById;
    Users.findOneAndUpdate = originalFindOneAndUpdate;
    AdminAuditLog.create = originalAuditCreate;
  });

  Users.findById = () => ({
    select(fields) {
      assert.equal(fields, 'isAdmin isSuperAdmin');
      return Promise.resolve({ _id: targetId, isAdmin: false, isSuperAdmin: false });
    },
  });
  Users.findOneAndUpdate = async (...args) => {
    assert.deepEqual(args[0], {
      _id: targetId,
      isSuperAdmin: { $ne: true },
      isAdmin: { $ne: true },
    });
    assert.deepEqual(args[1], { isAdmin: true });
    assert.deepEqual(args[2], { new: true, runValidators: true });
    return { _id: targetId, isAdmin: true };
  };
  AdminAuditLog.create = async (entry) => {
    auditEntries.push(entry);
    return entry;
  };

  const res = makeResponse();
  await updateUserRole({
    userId: actorId,
    isSuperAdmin: true,
    params: { id: targetId },
    body: { role: 'admin' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(auditEntries, [{
    actorUser: actorId,
    action: 'user.role.updated',
    targetType: 'user',
    targetId,
    before: { role: 'client' },
    after: { role: 'admin' },
  }]);

  const selfChange = makeResponse();
  await updateUserRole({
    userId: actorId,
    isSuperAdmin: true,
    params: { id: actorId },
    body: { role: 'client' },
  }, selfChange);
  assert.equal(selfChange.statusCode, 409);

  const unexpectedField = makeResponse();
  await updateUserRole({
    userId: actorId,
    isSuperAdmin: true,
    params: { id: targetId },
    body: { role: 'admin', authVersion: 99 },
  }, unexpectedField);
  assert.equal(unexpectedField.statusCode, 400);
});

test('users can only be suspended or reactivated, with role and self-protection', async (t) => {
  const originalFindById = Users.findById;
  const originalFindOneAndUpdate = Users.findOneAndUpdate;
  const originalAuditCreate = AdminAuditLog.create;
  const auditEntries = [];
  t.after(() => {
    Users.findById = originalFindById;
    Users.findOneAndUpdate = originalFindOneAndUpdate;
    AdminAuditLog.create = originalAuditCreate;
  });

  let target = {
    _id: targetId,
    isAdmin: false,
    isSuperAdmin: false,
    isActive: true,
    authVersion: 0,
  };
  Users.findById = () => ({
    select(fields) {
      assert.equal(fields, 'isAdmin isSuperAdmin isActive');
      return Promise.resolve(target);
    },
  });
  Users.findOneAndUpdate = async (filter, update, options) => {
    const nextIsActive = update.$set.isActive;
    assert.deepEqual(filter, {
      _id: targetId,
      isSuperAdmin: { $ne: true },
      isAdmin: { $ne: true },
      isActive: nextIsActive ? false : { $ne: false },
    });
    assert.deepEqual(update, {
      $set: { isActive: nextIsActive },
      $inc: { authVersion: 1 },
    });
    assert.deepEqual(options, { new: true, runValidators: true });
    target = {
      ...target,
      isActive: nextIsActive,
      authVersion: target.authVersion + 1,
    };
    return target;
  };
  AdminAuditLog.create = async (entry) => {
    auditEntries.push(entry);
    return entry;
  };

  const suspended = makeResponse();
  await updateUserStatus({
    userId: actorId,
    isSuperAdmin: false,
    params: { id: targetId },
    body: { status: 'suspended' },
  }, suspended);
  assert.equal(suspended.statusCode, 200);
  assert.equal(suspended.body.data.status, 'suspended');
  assert.equal(target.authVersion, 1);
  assert.equal(auditEntries[0].action, 'user.status.updated');

  const reactivated = makeResponse();
  await updateUserStatus({
    userId: actorId,
    isSuperAdmin: false,
    params: { id: targetId },
    body: { status: 'active' },
  }, reactivated);
  assert.equal(reactivated.statusCode, 200);
  assert.equal(reactivated.body.data.status, 'active');
  assert.equal(target.authVersion, 2);

  target = { ...target, isAdmin: true };
  const forbiddenAdminSuspend = makeResponse();
  await updateUserStatus({
    userId: actorId,
    isSuperAdmin: false,
    params: { id: targetId },
    body: { status: 'suspended' },
  }, forbiddenAdminSuspend);
  assert.equal(forbiddenAdminSuspend.statusCode, 403);

  target = { ...target, isSuperAdmin: true };
  const protectedRootSuspend = makeResponse();
  await updateUserStatus({
    userId: actorId,
    isSuperAdmin: true,
    params: { id: targetId },
    body: { status: 'suspended' },
  }, protectedRootSuspend);
  assert.equal(protectedRootSuspend.statusCode, 409);

  const selfSuspend = makeResponse();
  await updateUserStatus({
    userId: actorId,
    isSuperAdmin: true,
    params: { id: actorId },
    body: { status: 'suspended' },
  }, selfSuspend);
  assert.equal(selfSuspend.statusCode, 409);
});

test('order changes validate status transitions, model rules, and write audit records', async (t) => {
  const originalFindById = Orders.findById;
  const originalFindOneAndUpdate = Orders.findOneAndUpdate;
  const originalAuditCreate = AdminAuditLog.create;
  const auditEntries = [];
  let current = {
    _id: targetId,
    orderStatus: 'pending',
    paymentStatus: 'unpaid',
  };
  t.after(() => {
    Orders.findById = originalFindById;
    Orders.findOneAndUpdate = originalFindOneAndUpdate;
    AdminAuditLog.create = originalAuditCreate;
  });

  Orders.findById = async () => ({ ...current });
  Orders.findOneAndUpdate = async (filter, update, options) => {
    assert.deepEqual(filter, { _id: targetId, orderStatus: current.orderStatus });
    assert.deepEqual(options, { new: true, runValidators: true });
    current = { ...current, ...update };
    return { ...current };
  };
  AdminAuditLog.create = async (entry) => {
    auditEntries.push(entry);
    return entry;
  };

  const updated = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'processing' },
  }, updated);
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(auditEntries[0], {
    actorUser: actorId,
    action: 'order.status.updated',
    targetType: 'order',
    targetId,
    before: { orderStatus: 'pending' },
    after: { orderStatus: 'processing' },
  });

  const shipped = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'shipped' },
  }, shipped);
  assert.equal(shipped.statusCode, 200);

  const inDelivery = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'in delivery' },
  }, inDelivery);
  assert.equal(inDelivery.statusCode, 200);

  const cancelled = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'cancelled' },
  }, cancelled);
  assert.equal(cancelled.statusCode, 200);

  const invalidValue = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'completed' },
  }, invalidValue);
  assert.equal(invalidValue.statusCode, 400);

  const invalidTransition = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'pending' },
  }, invalidTransition);
  assert.equal(invalidTransition.statusCode, 409);

  current = { ...current, orderStatus: 'completed' };
  const legacyTransition = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'pending' },
  }, legacyTransition);
  assert.equal(legacyTransition.statusCode, 409);
  assert.equal(auditEntries.length, 4);
});
