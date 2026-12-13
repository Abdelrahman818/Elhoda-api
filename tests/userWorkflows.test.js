const test = require('node:test');
const assert = require('node:assert/strict');

const Fav = require('../models/Fav');
const Products = require('../models/Products');
const Users = require('../models/Users');
const Contacts = require('../models/Contact');
const usersRouter = require('../routes/users');
const adminRouter = require('../routes/admin');
const {
  getAllUsers,
  getMatchedUsers,
  filteredUsers,
} = require('../controllers/usersController');
const {
  getUserFavs,
  addToFav,
  removeFromFav,
} = require('../controllers/favController');
const { updateProfile } = require('../controllers/usersController');
const { getMatchedMsgs } = require('../controllers/contactController');

function pagedQuery(items) {
  return {
    select(fields) {
      assert.equal(fields, '-pwd');
      return this;
    },
    sort(sort) {
      assert.deepEqual(sort, { createdAt: -1, _id: -1 });
      return this;
    },
    skip(skip) {
      assert.equal(skip, 0);
      return this;
    },
    limit(limit) {
      assert.equal(limit, 26);
      return Promise.resolve(items);
    },
  };
}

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

test('admin account creation is separate and user role transitions have no route', () => {
  assert.equal(adminRouter.stack[0].name, 'verifyAdmin');

  const routes = usersRouter.stack.map((layer) => layer.route).filter(Boolean);
  assert.equal(
    routes.some((route) => route.path === '/:id' && route.methods.delete),
    false,
  );
  assert.equal(routes.some((route) => route.path === '/' && route.methods.post), false);
  assert.equal(routes.some((route) => route.path === '/:id/role' && route.methods.patch), false);

  const adminCreateRoute = adminRouter.stack
    .map((layer) => layer.route)
    .find((route) => route?.path === '/admins' && route.methods.post);
  assert.deepEqual(adminCreateRoute.stack.map((handler) => handler.name), [
    'verifySuperAdmin',
    'createAdminAccount',
  ]);

  const profileRoute = routes.find((route) => route.path === '/profile');
  assert.deepEqual(profileRoute.stack.map((handler) => handler.name), [
    'authorizingUser',
    'updateProfile',
  ]);
  const statusRoute = routes.find((route) => route.path === '/:id/status');
  assert.deepEqual(statusRoute.stack.map((handler) => handler.name), [
    'verifyAdmin',
    'updateUserStatus',
  ]);
});

test('favorites use the authenticated application user for every operation', async (t) => {
  const originalFind = Fav.find;
  const originalFindOne = Fav.findOne;
  const originalFindOneAndDelete = Fav.findOneAndDelete;
  const originalSave = Fav.prototype.save;
  const originalFindById = Products.findById;
  t.after(() => {
    Fav.find = originalFind;
    Fav.findOne = originalFindOne;
    Fav.findOneAndDelete = originalFindOneAndDelete;
    Fav.prototype.save = originalSave;
    Products.findById = originalFindById;
  });

  const userId = '507f1f77bcf86cd799439011';
  const productId = '507f1f77bcf86cd799439012';
  const favorites = [{ productId }];

  Fav.find = (query) => {
    assert.deepEqual(query, { userId });
    return { populate: async (field) => {
      assert.equal(field, 'productId');
      return favorites;
    } };
  };
  Fav.findOne = async (query) => {
    assert.deepEqual(query, { userId, productId });
    return null;
  };
  Fav.findOneAndDelete = async (query) => {
    assert.deepEqual(query, { userId, productId });
    return favorites[0];
  };
  Products.findById = async (id) => {
    assert.equal(id, productId);
    return { _id: productId };
  };
  Fav.prototype.save = async function save() {
    assert.equal(String(this.userId), userId);
    assert.equal(String(this.productId), productId);
    return this;
  };

  const request = { userId, body: { productId }, params: { productId } };
  const listResponse = mockResponse();
  await getUserFavs(request, listResponse);
  assert.equal(listResponse.statusCode, 200);
  assert.deepEqual(listResponse.body.data, favorites);

  const addResponse = mockResponse();
  await addToFav(request, addResponse);
  assert.equal(addResponse.statusCode, 201);
  assert.equal(addResponse.body.successful, true);

  const removeResponse = mockResponse();
  await removeFromFav(request, removeResponse);
  assert.equal(removeResponse.statusCode, 200);
  assert.equal(removeResponse.body.successful, true);
});

test('profile updates use req.userId and reject privileged fields', async (t) => {
  const originalFindByIdAndUpdate = Users.findByIdAndUpdate;
  t.after(() => {
    Users.findByIdAndUpdate = originalFindByIdAndUpdate;
  });

  const userId = '507f1f77bcf86cd799439011';
  let updateCall;
  Users.findByIdAndUpdate = async (...args) => {
    updateCall = args;
    return new Users({
      _id: userId,
      name: 'Updated name',
      email: 'legacy@example.test',
      pwd: 'stored-hash',
    });
  };

  const res = mockResponse();
  await updateProfile({
    userId,
    body: {
      name: '  Updated name  ',
      phone: '12345',
      address: 'Updated address',
      governorate: 'Cairo',
    },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(updateCall[0], userId);
  assert.deepEqual(updateCall[1], {
    name: 'Updated name',
    phone: '12345',
    address: 'Updated address',
    governorate: 'Cairo',
  });
  assert.deepEqual(updateCall[2], { new: true, runValidators: true });
  assert.equal(JSON.parse(JSON.stringify(res.body)).data.pwd, undefined);

  const invalidResponse = mockResponse();
  await updateProfile({
    userId,
    body: { isAdmin: true },
  }, invalidResponse);
  assert.equal(invalidResponse.statusCode, 400);
});

test('admin user list, search, and filters exclude legacy password fields', async (t) => {
  const originalFind = Users.find;
  t.after(() => {
    Users.find = originalFind;
  });

  const legacyUser = new Users({
    name: 'Legacy customer',
    email: 'legacy@example.test',
    pwd: 'stored-hash',
  });
  const assertQuery = (expectedFilter) => (filter) => {
    assert.deepEqual(filter || {}, expectedFilter);
    return pagedQuery([legacyUser]);
  };

  Users.find = assertQuery({ isSuperAdmin: { $ne: true } });
  const listResponse = mockResponse();
  await getAllUsers({ query: {} }, listResponse);
  assert.equal(listResponse.statusCode, 200);
  assert.equal(JSON.parse(JSON.stringify(listResponse.body)).data[0].pwd, undefined);

  Users.find = assertQuery({
    isSuperAdmin: { $ne: true },
    isAdmin: true,
    $or: [
      { name: { $regex: 'legacy', $options: 'i' } },
      { email: { $regex: 'legacy', $options: 'i' } },
    ],
  });
  const combinedFilterResponse = mockResponse();
  await getAllUsers({
    query: { roleFilter: 'admin', search: 'legacy' },
  }, combinedFilterResponse);
  assert.equal(combinedFilterResponse.statusCode, 200);

  Users.find = assertQuery({
    isSuperAdmin: { $ne: true },
    $or: [
      { name: { $regex: 'legacy', $options: 'i' } },
      { email: { $regex: 'legacy', $options: 'i' } },
    ],
  });
  const searchResponse = mockResponse();
  await getMatchedUsers({ params: { search: 'legacy' }, query: {} }, searchResponse);
  assert.equal(searchResponse.statusCode, 200);
  assert.equal(JSON.parse(JSON.stringify(searchResponse.body)).data[0].pwd, undefined);

  Users.find = assertQuery({
    isSuperAdmin: { $ne: true },
    isAdmin: { $ne: true },
    isActive: { $ne: false },
  });
  const filterResponse = mockResponse();
  await filteredUsers({
    query: { roleFilter: 'client', statusFilter: 'active' },
  }, filterResponse);
  assert.equal(filterResponse.statusCode, 200);
  assert.equal(JSON.parse(JSON.stringify(filterResponse.body)).data[0].pwd, undefined);

  Users.find = assertQuery({
    isSuperAdmin: { $ne: true },
    isAdmin: { $ne: true },
    isActive: false,
    $or: [
      { name: { $regex: 'legacy', $options: 'i' } },
      { email: { $regex: 'legacy', $options: 'i' } },
    ],
  });
  const suspendedClientsResponse = mockResponse();
  await getAllUsers({
    query: {
      roleFilter: 'client',
      statusFilter: 'suspended',
      search: 'legacy',
    },
  }, suspendedClientsResponse);
  assert.equal(suspendedClientsResponse.statusCode, 200);
});

test('legacy password fields are excluded from user query results and JSON responses', () => {
  const legacyUser = new Users({
    name: 'Legacy customer',
    email: 'legacy@example.test',
    pwd: 'stored-hash',
  });

  assert.equal(Users.schema.path('pwd').options.select, false);
  assert.equal(legacyUser.toJSON().pwd, undefined);
  assert.equal(JSON.parse(JSON.stringify(legacyUser)).pwd, undefined);
});

test('contact search returns a success status for matching results', async (t) => {
  const originalFind = Contacts.find;
  t.after(() => {
    Contacts.find = originalFind;
  });

  const messages = [{ _id: 'contact-id' }];
  Contacts.find = (query) => {
    assert.deepEqual(query, {
      $or: [
        { name: { $regex: 'hello', $options: 'i' } },
        { email: { $regex: 'hello', $options: 'i' } },
        { subj: { $regex: 'hello', $options: 'i' } },
        { phone: { $regex: 'hello', $options: 'i' } },
      ],
    });
    return pagedQuery(messages);
  };

  const res = mockResponse();
  await getMatchedMsgs({ params: { search: 'hello' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, messages);
  assert.deepEqual(res.body.pagination, { page: 1, limit: 25, hasMore: false });
});
