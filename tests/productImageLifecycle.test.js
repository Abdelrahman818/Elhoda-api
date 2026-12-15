const test = require('node:test');
const assert = require('node:assert/strict');

process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-key';
process.env.CLOUDINARY_API_SECRET = 'test-secret';

const cloudinary = require('cloudinary').v2;
const Categories = require('../models/Categories');
const PendingImageDeletion = require('../models/PendingImageDeletion');
const Products = require('../models/Products');
const {
  addProduct,
  deleteProduct,
  deleteProductImage,
  updateProduct,
} = require('../controllers/productsController');
const { verifyAdmin } = require('../middleware/verifyUser');

const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function responseRecorder() {
  return {
    statusCode: 200,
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

function restoreMethod(t, object, method, replacement) {
  const original = object[method];
  object[method] = replacement;
  t.after(() => { object[method] = original; });
}

function stubUpload(t, callback) {
  restoreMethod(t, cloudinary.uploader, 'upload_stream', (options, done) => ({
    end() {
      callback(done);
    },
  }));
}

function stubReferenceLookups(t, productExists = async () => null) {
  restoreMethod(t, Products, 'exists', productExists);
  restoreMethod(t, Categories, 'exists', async () => null);
}

function stubCleanupQueue(t) {
  const originals = {
    findOneAndUpdate: PendingImageDeletion.findOneAndUpdate,
    deleteOne: PendingImageDeletion.deleteOne,
    updateOne: PendingImageDeletion.updateOne,
    countDocuments: PendingImageDeletion.countDocuments,
  };
  const jobs = new Map();
  let nextId = 0;

  PendingImageDeletion.findOneAndUpdate = async (filter, update) => {
    if (update.$setOnInsert) {
      let job = [...jobs.values()].find((candidate) => candidate.publicId === filter.publicId);
      if (!job) {
        job = {
          _id: `test-job-${++nextId}`,
          ...update.$setOnInsert,
          attempts: 0,
          lockedUntil: null,
        };
        jobs.set(job._id, job);
      }
      return job;
    }

    const job = [...jobs.values()].find((candidate) =>
      candidate.nextAttemptAt <= filter.nextAttemptAt.$lte &&
      (!candidate.lockedUntil || candidate.lockedUntil <= filter.nextAttemptAt.$lte)
    );
    if (!job) return null;
    job.attempts += 1;
    job.lockedUntil = update.$set.lockedUntil;
    return job;
  };
  PendingImageDeletion.deleteOne = async ({ _id }) => { jobs.delete(_id); };
  PendingImageDeletion.updateOne = async () => {};
  PendingImageDeletion.countDocuments = async ({ publicId }) =>
    [...jobs.values()].filter((job) => publicId.$in.includes(job.publicId)).length;

  t.after(() => { Object.assign(PendingImageDeletion, originals); });
}

test('admin upload middleware rejects unauthenticated product uploads before calling next', async () => {
  const res = responseRecorder();
  let nextCalled = false;

  await verifyAdmin(
    { headers: {}, cookies: {} },
    res,
    () => { nextCalled = true; }
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.successful, false);
  assert.equal(nextCalled, false);
});

test('creates size-priced products with Cloudinary URLs and preserves the image response shape', async (t) => {
  let savedProduct;
  restoreMethod(t, Products.prototype, 'save', async function save() {
    savedProduct = this;
    return this;
  });
  stubUpload(t, (done) => done(null, {
    secure_url: 'https://res.cloudinary.com/test/product.jpg',
    public_id: 'elhoda/products/product',
  }));

  const res = responseRecorder();
  await addProduct({
    body: {
      title: 'Test product',
      desc: 'Description',
      category: 'Test',
      price: '25',
      sizes: '["M","L"]',
      sizePrices: '[{"size":"M","price":25},{"size":"L","price":40}]',
      defaultSize: 'L',
      colors: '[]',
      isFeatured: 'true',
    },
    files: [{ buffer: pngBuffer, mimetype: 'image/png' }],
  }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body.data, ['https://res.cloudinary.com/test/product.jpg']);
  assert.deepEqual(savedProduct.images, res.body.data);
  assert.deepEqual(savedProduct.imagePublicIds, ['elhoda/products/product']);
  assert.equal(savedProduct.price, 40);
  assert.equal(savedProduct.defaultSize, 'L');
  assert.deepEqual(savedProduct.sizePrices.map(({ size, price }) => ({ size, price })), [
    { size: 'M', price: 25 },
    { size: 'L', price: 40 },
  ]);
});

test('admin product updates accept only explicit enabled and stock flags', async (t) => {
  const product = {
    _id: 'product-status',
    images: [],
    imagePublicIds: [],
    stock: true,
    isActive: true,
    async save() { return this; },
  };
  restoreMethod(t, Products, 'findById', async () => product);
  stubCleanupQueue(t);

  const response = responseRecorder();
  await updateProduct({
    params: { id: 'product-status' },
    body: { isActive: 'false', stock: 'false' },
    files: [],
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.isActive, false);
  assert.equal(response.body.data.stock, false);

  const invalidResponse = responseRecorder();
  await updateProduct({
    params: { id: 'product-status' },
    body: { stock: 'sold-out' },
    files: [],
  }, invalidResponse);
  assert.equal(invalidResponse.statusCode, 400);
});

test('replaces an image only after a successful upload and deletes the previous asset', async (t) => {
  const product = {
    _id: 'product-1',
    images: ['https://res.cloudinary.com/test/old.jpg'],
    imagePublicIds: ['old-image'],
    async save() { return this; },
  };
  restoreMethod(t, Products, 'findById', async () => product);
  stubReferenceLookups(t);
  stubCleanupQueue(t);
  stubUpload(t, (done) => done(null, {
    secure_url: 'https://res.cloudinary.com/test/new.jpg',
    public_id: 'new-image',
  }));
  const deleted = [];
  restoreMethod(t, cloudinary.uploader, 'destroy', async (publicId) => {
    deleted.push(publicId);
    return { result: 'ok' };
  });

  const res = responseRecorder();
  await updateProduct({
    params: { id: 'product-1' },
    body: { replaceImageIndex: '0' },
    files: [{ buffer: pngBuffer, mimetype: 'image/png' }],
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.images, ['https://res.cloudinary.com/test/new.jpg']);
  assert.deepEqual(res.body.data.imagePublicIds, ['new-image']);
  assert.deepEqual(deleted, ['old-image']);
});

test('keeps old product data and cleans the new asset when a database update fails', async (t) => {
  const product = {
    _id: 'product-2',
    images: ['https://res.cloudinary.com/test/old.jpg'],
    imagePublicIds: ['old-image'],
    async save() { throw new Error('database unavailable'); },
  };
  restoreMethod(t, Products, 'findById', async () => product);
  stubReferenceLookups(t);
  stubCleanupQueue(t);
  stubUpload(t, (done) => done(null, {
    secure_url: 'https://res.cloudinary.com/test/new.jpg',
    public_id: 'new-image',
  }));
  const deleted = [];
  restoreMethod(t, cloudinary.uploader, 'destroy', async (publicId) => {
    deleted.push(publicId);
    return { result: 'ok' };
  });

  const res = responseRecorder();
  await updateProduct({
    params: { id: 'product-2' },
    body: { replaceImageIndex: '0' },
    files: [{ buffer: pngBuffer, mimetype: 'image/png' }],
  }, res);

  assert.equal(res.statusCode, 500);
  assert.deepEqual(deleted, ['new-image']);
});

test('does not upload when the resulting product would exceed the image limit', async (t) => {
  const product = {
    images: Array.from({ length: 10 }, (_, index) => `https://example.test/${index}.jpg`),
    imagePublicIds: [],
    async save() { throw new Error('should not save'); },
  };
  restoreMethod(t, Products, 'findById', async () => product);
  let uploadCalled = false;
  stubUpload(t, () => { uploadCalled = true; });

  const res = responseRecorder();
  await updateProduct({
    params: { id: 'product-3' },
    body: {},
    files: [{ buffer: pngBuffer, mimetype: 'image/png' }],
  }, res);

  assert.equal(res.statusCode, 400);
  assert.equal(uploadCalled, false);
});

test('removes only the selected product URL and Cloudinary public ID', async (t) => {
  const product = {
    images: ['https://res.cloudinary.com/test/first.jpg', 'https://res.cloudinary.com/test/second.jpg'],
    imagePublicIds: ['first-id', 'second-id'],
    async save() { return this; },
  };
  restoreMethod(t, Products, 'findById', async () => product);
  stubReferenceLookups(t);
  stubCleanupQueue(t);
  const deleted = [];
  restoreMethod(t, cloudinary.uploader, 'destroy', async (publicId) => {
    deleted.push(publicId);
    return { result: 'ok' };
  });

  const res = responseRecorder();
  await deleteProductImage({ params: { id: 'product-4', index: '0' } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.images, ['https://res.cloudinary.com/test/second.jpg']);
  assert.deepEqual(res.body.data.imagePublicIds, ['second-id']);
  assert.deepEqual(deleted, ['first-id']);
});

test('deletes Cloudinary assets after the product record is deleted', async (t) => {
  const product = {
    images: ['https://res.cloudinary.com/test/product.jpg'],
    imagePublicIds: ['product-id'],
  };
  restoreMethod(t, Products, 'findById', async () => product);
  restoreMethod(t, Products, 'findByIdAndDelete', async () => product);
  stubReferenceLookups(t);
  stubCleanupQueue(t);
  const deleted = [];
  restoreMethod(t, cloudinary.uploader, 'destroy', async (publicId) => {
    deleted.push(publicId);
    return { result: 'ok' };
  });

  const res = responseRecorder();
  await deleteProduct({ params: { id: 'product-6' } }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.successful, true);
  assert.deepEqual(deleted, ['product-id']);
});

test('retains a Cloudinary image when another product still references its public ID', async (t) => {
  const product = {
    images: ['https://res.cloudinary.com/test/shared.jpg'],
    imagePublicIds: ['shared-id'],
    async save() { return this; },
  };
  restoreMethod(t, Products, 'findById', async () => product);
  stubReferenceLookups(t, async () => ({ _id: 'another-product' }));
  stubCleanupQueue(t);
  const deleted = [];
  restoreMethod(t, cloudinary.uploader, 'destroy', async (publicId) => {
    deleted.push(publicId);
    return { result: 'ok' };
  });

  const res = responseRecorder();
  await deleteProductImage({ params: { id: 'product-5', index: '0' } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(deleted, []);
});
