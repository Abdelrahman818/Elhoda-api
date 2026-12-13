const test = require('node:test');
const assert = require('node:assert/strict');

const Categories = require('../models/Categories');
const Products = require('../models/Products');
const {
  getAllProducts,
  getProductById,
} = require('../controllers/productsController');
const { getAllCategories } = require('../controllers/categoryController');
const productsRouter = require('../routes/products');
const categoriesRouter = require('../routes/categories');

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

function pagedQuery(items) {
  return {
    sort(sort) {
      assert.deepEqual(sort, { createdAt: -1, _id: -1 });
      return this;
    },
    skip(skip) {
      assert.equal(skip, 0);
      return this;
    },
    limit(limit) {
      assert.equal(limit, 101);
      return Promise.resolve(items);
    },
  };
}

test('root product and category lists support optional admin authorization', () => {
  for (const router of [productsRouter, categoriesRouter]) {
    const rootGet = router.stack
      .map((layer) => layer.route)
      .find((route) => route?.path === '/' && route.methods.get);
    assert.equal(rootGet.stack[0].name, 'optionallyAuthorizingUser');
  }
});

test('public catalog queries exclude disabled products and categories while admins can list all', async (t) => {
  const originalProductFind = Products.find;
  const originalCategoryFind = Categories.find;
  t.after(() => {
    Products.find = originalProductFind;
    Categories.find = originalCategoryFind;
  });

  const product = { _id: 'product-id', category: 'Bedroom', isActive: true };
  let expectedFilter;
  Products.find = (filter) => {
    assert.deepEqual(filter, expectedFilter);
    return pagedQuery([product]);
  };
  Categories.find = (filter) => {
    assert.deepEqual(filter, { isActive: { $ne: false } });
    return {
      distinct: async (field) => {
        assert.equal(field, 'name');
        return ['Bedroom'];
      },
    };
  };

  expectedFilter = {
    isActive: { $ne: false },
    category: { $in: ['Bedroom'] },
  };
  const publicResponse = makeResponse();
  await getAllProducts({ query: { limit: '100' } }, publicResponse);
  assert.equal(publicResponse.statusCode, 200);
  assert.deepEqual(publicResponse.body.data, [product]);

  expectedFilter = {};
  const adminResponse = makeResponse();
  await getAllProducts({ isAdmin: true, query: { limit: '100' } }, adminResponse);
  assert.equal(adminResponse.statusCode, 200);
});

test('disabled products and products in disabled categories are not publicly addressable', async (t) => {
  const originalProductFindById = Products.findById;
  const originalCategoryFind = Categories.find;
  t.after(() => {
    Products.findById = originalProductFindById;
    Categories.find = originalCategoryFind;
  });

  let product = {
    _id: 'product-id',
    category: 'Bedroom',
    isActive: false,
  };
  Products.findById = async () => product;
  Categories.find = () => ({
    distinct: async () => [],
  });

  const response = makeResponse();
  await getProductById({ params: { id: 'product-id' } }, response);
  assert.equal(response.statusCode, 404);
  assert.equal(response.body.successful, false);

  product = { ...product, isActive: true };
  const disabledCategoryResponse = makeResponse();
  await getProductById({ params: { id: 'product-id' } }, disabledCategoryResponse);
  assert.equal(disabledCategoryResponse.statusCode, 404);
});

test('public category list hides disabled categories but admin list includes them', async (t) => {
  const originalCategoryFind = Categories.find;
  const originalProductCount = Products.countDocuments;
  t.after(() => {
    Categories.find = originalCategoryFind;
    Products.countDocuments = originalProductCount;
  });

  const category = { _id: 'category-id', name: 'Bedroom', isActive: false };
  let expectedFilter;
  Categories.find = async (filter) => {
    assert.deepEqual(filter, expectedFilter);
    return Object.keys(filter).length === 0 ? [category] : [];
  };
  Products.countDocuments = async ({ category: name }) => {
    assert.equal(name, 'Bedroom');
    return 0;
  };

  expectedFilter = { isActive: { $ne: false } };
  const publicResponse = makeResponse();
  await getAllCategories({}, publicResponse);
  assert.deepEqual(publicResponse.body.data, []);

  expectedFilter = {};
  const adminResponse = makeResponse();
  await getAllCategories({ isAdmin: true }, adminResponse);
  assert.equal(adminResponse.body.data[0].isActive, false);
});
