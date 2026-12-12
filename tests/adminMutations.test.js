const test = require('node:test');
const assert = require('node:assert/strict');

const Orders = require('../models/Orders');
const Users = require('../models/Users');
const AdminAuditLog = require('../models/AdminAuditLog');
const { updateOrder } = require('../controllers/orderController');
const {
  createUser,
  modifyUser,
  updateUserRole,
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

test('admin account creation hashes passwords, assigns the selected role, and writes an audit record', async (t) => {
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
    body: {
      name: '  New administrator  ',
      email: 'New+Admin@Example.test',
      password: 'secure-password-1',
      isAdmin: true,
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
    isAdmin: true,
  });
  assert.deepEqual(auditEntries, [{
    actorUser: actorId,
    action: 'user.created',
    targetType: 'user',
    targetId,
    before: { exists: false },
    after: { isAdmin: true },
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
      isAdmin: 'admin',
    },
  }, invalidRole);
  assert.equal(invalidRole.statusCode, 400);

  const extraField = makeResponse();
  await createUser({
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'secure-password-1',
      isAdmin: false,
      authVersion: 99,
    },
  }, extraField);
  assert.equal(extraField.statusCode, 400);

  const oversizedPassword = makeResponse();
  await createUser({
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'é'.repeat(37),
      isAdmin: false,
    },
  }, oversizedPassword);
  assert.equal(oversizedPassword.statusCode, 400);
  assert.equal(createCalls, 0);

  Users.findOne = async () => ({ _id: targetId });
  const duplicate = makeResponse();
  await createUser({
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'secure-password-1',
      isAdmin: false,
    },
  }, duplicate);
  assert.equal(duplicate.statusCode, 409);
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
    body: {
      name: 'New user',
      email: 'new@example.test',
      password: 'secure-password-1',
      isAdmin: false,
    },
  }, res);

  assert.equal(res.statusCode, 500);
  assert.match(res.body.msg, /account was created/i);
});

test('admin profile updates reject privileged fields and enable model validators', async (t) => {
  const originalUpdate = Users.findByIdAndUpdate;
  t.after(() => { Users.findByIdAndUpdate = originalUpdate; });

  let updateCall;
  Users.findByIdAndUpdate = async (...args) => {
    updateCall = args;
    return { _id: targetId, ...args[1] };
  };

  const rejected = makeResponse();
  await modifyUser({
    params: { id: targetId },
    body: { isAdmin: true },
  }, rejected);
  assert.equal(rejected.statusCode, 400);
  assert.equal(updateCall, undefined);

  const accepted = makeResponse();
  await modifyUser({
    params: { id: targetId },
    body: { name: '  Customer  ', isActive: false },
  }, accepted);
  assert.equal(accepted.statusCode, 200);
  assert.equal(updateCall[0], targetId);
  assert.deepEqual(updateCall[1], { name: 'Customer', isActive: false });
  assert.deepEqual(updateCall[2], { new: true, runValidators: true });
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
      assert.equal(fields, 'isAdmin');
      return Promise.resolve({ _id: targetId, isAdmin: false });
    },
  });
  Users.findOneAndUpdate = async (...args) => {
    assert.deepEqual(args[0], { _id: targetId, isAdmin: false });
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
    params: { id: targetId },
    body: { isAdmin: true },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(auditEntries, [{
    actorUser: actorId,
    action: 'user.role.updated',
    targetType: 'user',
    targetId,
    before: { isAdmin: false },
    after: { isAdmin: true },
  }]);

  const selfChange = makeResponse();
  await updateUserRole({
    userId: actorId,
    params: { id: actorId },
    body: { isAdmin: false },
  }, selfChange);
  assert.equal(selfChange.statusCode, 409);

  const unexpectedField = makeResponse();
  await updateUserRole({
    userId: actorId,
    params: { id: targetId },
    body: { isAdmin: true, authVersion: 99 },
  }, unexpectedField);
  assert.equal(unexpectedField.statusCode, 400);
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
    body: { orderStatus: 'in delivery' },
  }, updated);
  assert.equal(updated.statusCode, 200);
  assert.deepEqual(auditEntries[0], {
    actorUser: actorId,
    action: 'order.status.updated',
    targetType: 'order',
    targetId,
    before: { orderStatus: 'pending' },
    after: { orderStatus: 'in delivery' },
  });

  const invalidValue = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'shipped' },
  }, invalidValue);
  assert.equal(invalidValue.statusCode, 400);

  current = { ...current, orderStatus: 'completed' };
  const invalidTransition = makeResponse();
  await updateOrder({
    userId: actorId,
    params: { id: targetId },
    body: { orderStatus: 'pending' },
  }, invalidTransition);
  assert.equal(invalidTransition.statusCode, 409);
  assert.equal(auditEntries.length, 1);
});
