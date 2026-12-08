const test = require('node:test');
const assert = require('node:assert/strict');

const Contacts = require('../models/Contact');
const validateContactData = require('../middleware/contactValidation');
const { addNewMsg } = require('../controllers/contactController');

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

test('contact form validates, normalizes, and saves guest submissions', async (t) => {
  const originalSave = Contacts.prototype.save;
  t.after(() => {
    Contacts.prototype.save = originalSave;
  });

  let savedContact;
  Contacts.prototype.save = async function save() {
    savedContact = this;
    return this;
  };

  const req = {
    body: {
      name: '  Test Customer ',
      email: ' customer@example.com ',
      subj: ' Product question ',
      msg: ' Please contact me. ',
      isLoggedIn: false,
    },
  };
  const validationResponse = mockResponse();
  let nextCalled = false;
  validateContactData(req, validationResponse, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(validationResponse.statusCode, null);
  assert.deepEqual(req.body, {
    name: 'Test Customer',
    email: 'customer@example.com',
    subj: 'Product question',
    msg: 'Please contact me.',
    isLoggedIn: false,
  });

  const response = mockResponse();
  await addNewMsg(req, response);
  assert.equal(response.statusCode, 201);
  assert.equal(response.body.successful, true);
  assert.equal(savedContact.name, 'Test Customer');
  assert.equal(savedContact.email, 'customer@example.com');
  assert.equal(savedContact.subj, 'Product question');
  assert.equal(savedContact.msg, 'Please contact me.');
  assert.equal(savedContact.isLoggedIn, false);
});

test('contact form rejects authenticated claims and oversized fields', () => {
  for (const body of [
    {
      name: 'Customer',
      email: 'customer@example.com',
      subj: 'Question',
      msg: 'Message',
      isLoggedIn: true,
    },
    {
      name: 'Customer',
      email: 'customer@example.com',
      subj: 'Question',
      msg: 'x'.repeat(5001),
      isLoggedIn: false,
    },
  ]) {
    const response = mockResponse();
    let nextCalled = false;
    validateContactData({ body }, response, () => {
      nextCalled = true;
    });

    assert.equal(response.statusCode, 400);
    assert.equal(response.body.successful, false);
    assert.equal(nextCalled, false);
  }
});
