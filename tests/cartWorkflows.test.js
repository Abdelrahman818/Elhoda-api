const test = require('node:test');
const assert = require('node:assert/strict');

const Cart = require('../models/Cart');
const Products = require('../models/Products');
const cartValidation = require('../middleware/cartValidation');
const {
  getUserCart,
  addItemToCart,
  updateCartItemQuantity,
} = require('../controllers/cartController');

function makeResponse() {
  return {
    statusCode: 200,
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

function validate(body) {
  let response;
  let nextCalled = false;
  const res = {
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(value) {
      response = { statusCode: this.statusCode, body: value };
      return this;
    },
  };

  cartValidation({ body }, res, () => { nextCalled = true; });
  return { response, nextCalled };
}

test('cart add validation rejects non-ObjectId products and invalid quantities', () => {
  assert.equal(validate({
    productId: '507f1f77bcf86cd799439011',
    quantity: 1,
  }).nextCalled, true);

  for (const body of [
    { productId: 'demo-prod-001', quantity: 1 },
    { productId: '507f1f77bcf86cd799439011', quantity: 1.5 },
    { productId: '507f1f77bcf86cd799439011', quantity: 100 },
    { productId: '507f1f77bcf86cd799439011', quantity: 1, price: 1 },
  ]) {
    assert.equal(validate(body).response.statusCode, 400);
  }
});

test('cart API reads Mongo items and enriches current product data', async (t) => {
  const originalFindOne = Cart.findOne;
  const originalFindById = Products.findById;
  t.after(() => {
    Cart.findOne = originalFindOne;
    Products.findById = originalFindById;
  });

  Cart.findOne = async (filter) => {
    assert.deepEqual(filter, { userId: 'user-id' });
    return {
      items: [{
        _id: 'cart-item-id',
        productId: '507f1f77bcf86cd799439011',
        quantity: '2',
        color: 'Blue',
        size: 'M',
      }],
    };
  };
  Products.findById = async () => ({
    title: 'Bedsheet',
    price: 100,
    salePrice: 80,
    images: ['bedsheet.jpg'],
    stock: true,
  });

  const res = makeResponse();
  await getUserCart({ userId: 'user-id' }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, [{
    _id: 'cart-item-id',
    productId: '507f1f77bcf86cd799439011',
    title: 'Bedsheet',
    price: 100,
    salePrice: 80,
    image: 'bedsheet.jpg',
    quantity: 2,
    color: 'Blue',
    size: 'M',
    stock: true,
  }]);
});

test('adding a cart item validates the product and saves the authenticated user cart', async (t) => {
  const originalFindOne = Cart.findOne;
  const originalFindById = Products.findById;
  t.after(() => {
    Cart.findOne = originalFindOne;
    Products.findById = originalFindById;
  });

  const cart = {
    items: [{
      productId: '507f1f77bcf86cd799439011',
      quantity: '95',
      color: null,
      size: null,
    }],
    async save() {
      this.saved = true;
    },
  };
  Cart.findOne = async (filter) => {
    assert.deepEqual(filter, { userId: 'user-id' });
    return cart;
  };
  Products.findById = async () => ({
    stock: true,
    colors: [],
    size: [],
  });

  const tooManyResponse = makeResponse();
  await addItemToCart({
    userId: 'user-id',
    body: {
      productId: '507f1f77bcf86cd799439011',
      quantity: 5,
    },
  }, tooManyResponse);
  assert.equal(tooManyResponse.statusCode, 400);
  assert.equal(cart.saved, undefined);

  const addedResponse = makeResponse();
  await addItemToCart({
    userId: 'user-id',
    body: {
      productId: '507f1f77bcf86cd799439011',
      quantity: 4,
    },
  }, addedResponse);
  assert.equal(addedResponse.statusCode, 201);
  assert.equal(cart.items[0].quantity, '99');
  assert.equal(cart.saved, true);
});

test('cart additions require a valid size when the product has size-based pricing', async (t) => {
  const originalFindOne = Cart.findOne;
  const originalFindById = Products.findById;
  t.after(() => {
    Cart.findOne = originalFindOne;
    Products.findById = originalFindById;
  });
  let cartLookupCount = 0;
  Cart.findOne = async () => {
    cartLookupCount += 1;
    return { items: [], save: async () => {} };
  };
  Products.findById = async () => ({
    stock: true,
    colors: [],
    size: ['M', 'L'],
    sizePrices: [
      { size: 'M', price: 100 },
      { size: 'L', price: 150 },
    ],
    defaultSize: 'L',
  });

  for (const size of [undefined, 'XL']) {
    const res = makeResponse();
    await addItemToCart({
      userId: 'user-id',
      body: { productId: '507f1f77bcf86cd799439011', quantity: 1, size },
    }, res);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(cartLookupCount, 0);

  const res = makeResponse();
  await addItemToCart({
    userId: 'user-id',
    body: { productId: '507f1f77bcf86cd799439011', quantity: 1, size: 'M' },
  }, res);
  assert.equal(res.statusCode, 201);
  assert.equal(cartLookupCount, 1);
});

test('cart quantity updates reject fractional and out-of-range values before querying MongoDB', async () => {
  const originalFindOneAndUpdate = Cart.findOneAndUpdate;
  let queryCount = 0;
  Cart.findOneAndUpdate = async () => {
    queryCount += 1;
    return null;
  };
  try {
    for (const quantity of [0, 1.5, 100]) {
      const res = makeResponse();
      await updateCartItemQuantity({
        userId: 'user-id',
        params: { itemId: 'cart-item-id' },
        body: { quantity },
      }, res);
      assert.equal(res.statusCode, 400);
    }
    assert.equal(queryCount, 0);
  } finally {
    Cart.findOneAndUpdate = originalFindOneAndUpdate;
  }
});
