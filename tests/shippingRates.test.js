const test = require('node:test');
const assert = require('node:assert/strict');

const ShippingRates = require('../models/ShippingRates');
const shippingRateValidation = require('../middleware/shippingRateValidation');
const {
  getShippingRates,
  updateShippingRates,
} = require('../controllers/shippingRateController');

function validate(body) {
  let statusCode = 200;
  let response;
  let nextCalled = false;
  shippingRateValidation({ body }, {
    status(code) {
      statusCode = code;
      return this;
    },
    json(value) {
      response = value;
      return this;
    },
  }, () => { nextCalled = true; });
  return { statusCode, response, nextCalled };
}

test('validates administrator-managed delivery areas and fees', () => {
  assert.equal(validate({ rates: [{ governorate: 'Cairo', fee: 80 }] }).nextCalled, true);
  assert.equal(validate({ rates: [] }).nextCalled, true);
  assert.equal(
    validate({ rates: [{ governorate: 'Cairo', fee: -1 }] }).statusCode,
    400
  );
  assert.equal(
    validate({ rates: [{ governorate: 'Cairo', fee: 80 }, { governorate: ' cairo ', fee: 90 }] }).statusCode,
    400
  );
});

test('returns only public shipping area names and estimate amounts', async (t) => {
  const originalFindOne = ShippingRates.findOne;
  t.after(() => { ShippingRates.findOne = originalFindOne; });
  ShippingRates.findOne = () => ({
    lean: async () => ({
      key: 'default',
      rates: [{ governorate: 'Cairo', fee: 80 }],
      updatedAt: new Date(),
    }),
  });

  const res = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  await getShippingRates({}, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, [{ governorate: 'Cairo', fee: 80 }]);
});

test('saves delivery rates through the admin controller', async (t) => {
  const originalFindOneAndUpdate = ShippingRates.findOneAndUpdate;
  t.after(() => { ShippingRates.findOneAndUpdate = originalFindOneAndUpdate; });
  let update;
  ShippingRates.findOneAndUpdate = (filter, value) => ({
    lean: async () => {
      update = { filter, value };
      return { rates: value.$set.rates };
    },
  });

  const res = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  await updateShippingRates({ body: { rates: [{ governorate: 'Giza', fee: 90 }] } }, res);

  assert.deepEqual(update.filter, { key: 'default' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, [{ governorate: 'Giza', fee: 90 }]);
});
