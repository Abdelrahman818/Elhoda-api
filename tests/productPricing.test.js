const assert = require('node:assert/strict');
const test = require('node:test');
const { getProductPrice } = require('../utils/productPricing');

test('product pricing uses the selected or default size and preserves legacy prices', () => {
  const product = {
    price: 250,
    salePrice: 250,
    size: ['M', 'L'],
    defaultSize: 'L',
    sizePrices: [
      { size: 'M', price: 180 },
      { size: 'L', price: 250 },
    ],
  };

  assert.equal(getProductPrice(product, 'M'), 180);
  assert.equal(getProductPrice(product), 250);
  assert.equal(getProductPrice({ price: 100, salePrice: 80 }), 80);
  assert.equal(getProductPrice(product, 'XL'), Number.NaN);
});
