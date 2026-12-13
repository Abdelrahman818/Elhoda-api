const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const {
  ensureConfiguredInitialSuperAdmin,
  getConfiguredInitialAdminCredentials,
} = require('../services/initialSuperAdmin');

const credentials = {
  INITIAL_ADMIN_NAME: 'Platform Root',
  INITIAL_ADMIN_EMAIL: 'ROOT@example.test',
  INITIAL_ADMIN_PASSWORD: 'initial-superadmin-password',
};

test('requires complete valid initial administrator credentials when configured', () => {
  assert.equal(getConfiguredInitialAdminCredentials({}), null);
  assert.throws(
    () => getConfiguredInitialAdminCredentials({ INITIAL_ADMIN_EMAIL: credentials.INITIAL_ADMIN_EMAIL }),
    /required together/,
  );
  assert.deepEqual(getConfiguredInitialAdminCredentials(credentials), {
    name: 'Platform Root',
    email: 'root@example.test',
    password: 'initial-superadmin-password',
  });
});

test('bootstraps the environment account as a superadministrator', async () => {
  let createdUser;
  let demotionQuery;
  const UsersModel = {
    async findOne(filter) {
      assert.deepEqual(filter, { email: 'root@example.test' });
      return null;
    },
    async create(data) {
      createdUser = { ...data, _id: 'root-id', isActive: true };
      return createdUser;
    },
    async updateMany(...args) {
      demotionQuery = args;
    },
  };

  const user = await ensureConfiguredInitialSuperAdmin({
    env: credentials,
    UsersModel,
  });

  assert.equal(user, createdUser);
  assert.equal(createdUser.name, 'Platform Root');
  assert.equal(createdUser.isAdmin, true);
  assert.equal(createdUser.isSuperAdmin, true);
  assert.equal(await bcrypt.compare(credentials.INITIAL_ADMIN_PASSWORD, createdUser.pwd), true);
  assert.deepEqual(demotionQuery, [
    { isSuperAdmin: true, _id: { $ne: 'root-id' } },
    { $set: { isSuperAdmin: false } },
  ]);
});

test('promotes only an existing configured administrator and demotes other superadmins', async () => {
  const existingAdmin = {
    _id: 'root-id',
    isAdmin: true,
    isSuperAdmin: false,
    isActive: true,
    async save() {},
  };
  let demotionQuery;
  const UsersModel = {
    async findOne() {
      return existingAdmin;
    },
    async updateMany(...args) {
      demotionQuery = args;
    },
  };

  const user = await ensureConfiguredInitialSuperAdmin({
    env: credentials,
    UsersModel,
  });

  assert.equal(user.isSuperAdmin, true);
  assert.deepEqual(demotionQuery[0], {
    isSuperAdmin: true,
    _id: { $ne: 'root-id' },
  });
});

test('does not elevate a customer whose email matches the configured superadmin', async () => {
  const existingCustomer = { _id: 'customer-id', isAdmin: false };
  const UsersModel = {
    async findOne() {
      return existingCustomer;
    },
    async create() {
      assert.fail('must not create or promote over an existing customer');
    },
    async updateMany() {
      assert.fail('must not change superadmin roles after a conflict');
    },
  };

  await assert.rejects(
    ensureConfiguredInitialSuperAdmin({ env: credentials, UsersModel }),
    /already belongs to a non-admin account/,
  );
  assert.equal(existingCustomer.isSuperAdmin, undefined);
});
