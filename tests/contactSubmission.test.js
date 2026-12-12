const test = require('node:test');
const assert = require('node:assert/strict');

const Contacts = require('../models/Contact');
const validateContactData = require('../middleware/contactValidation');
const {
  addNewMsg,
  getAllMsgs,
} = require('../controllers/contactController');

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

test('contact listing combines status and search filters with oldest-first sorting', async (t) => {
  const originalFind = Contacts.find;
  t.after(() => {
    Contacts.find = originalFind;
  });

  const message = { _id: 'contact-1', isRead: false };
  const queryDetails = {};
  Contacts.find = (filter) => {
    queryDetails.filter = filter;
    return {
      sort(sort) {
        queryDetails.sort = sort;
        return this;
      },
      skip(skip) {
        queryDetails.skip = skip;
        return this;
      },
      limit(limit) {
        queryDetails.limit = limit;
        return Promise.resolve([message]);
      },
    };
  };

  const response = mockResponse();
  await getAllMsgs({
    query: {
      search: 'Customer.*',
      status: 'unread',
      sort: 'oldest',
      page: '2',
      limit: '2',
    },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(queryDetails.filter, {
    $and: [
      { isRead: false },
      {
        $or: [
          { name: { $regex: 'Customer\\.\\*', $options: 'i' } },
          { email: { $regex: 'Customer\\.\\*', $options: 'i' } },
          { subj: { $regex: 'Customer\\.\\*', $options: 'i' } },
          { phone: { $regex: 'Customer\\.\\*', $options: 'i' } },
        ],
      },
    ],
  });
  assert.deepEqual(queryDetails.sort, { createdAt: 1, _id: 1 });
  assert.equal(queryDetails.skip, 2);
  assert.equal(queryDetails.limit, 3);
  assert.deepEqual(response.body.data, [message]);
});

test('contact listing rejects unsupported filters and sort orders', async () => {
  for (const query of [
    { status: 'archived' },
    { sort: 'random' },
    { search: 'x'.repeat(101) },
  ]) {
    const response = mockResponse();
    await getAllMsgs({ query }, response);
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.successful, false);
  }
});

test('contact listing preserves unfiltered newest-first defaults', async (t) => {
  const originalFind = Contacts.find;
  t.after(() => {
    Contacts.find = originalFind;
  });

  const queryDetails = {};
  Contacts.find = (filter) => {
    queryDetails.filter = filter;
    return {
      sort(sort) {
        queryDetails.sort = sort;
        return this;
      },
      skip() {
        return this;
      },
      limit() {
        return Promise.resolve([]);
      },
    };
  };

  const response = mockResponse();
  await getAllMsgs({ query: {} }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(queryDetails.filter, {});
  assert.deepEqual(queryDetails.sort, { createdAt: -1, _id: -1 });
});
