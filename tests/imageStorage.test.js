const test = require('node:test');
const assert = require('node:assert/strict');

process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-key';
process.env.CLOUDINARY_API_SECRET = 'test-secret';

const cloudinary = require('cloudinary').v2;
const PendingImageDeletion = require('../models/PendingImageDeletion');
const {
  deleteUnusedImages,
  isSupportedImage,
  processPendingImageDeletions,
  uploadImage,
  uploadImages,
} = require('../services/imageStorage');

const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function mockPendingQueue(t) {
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
          _id: `job-${++nextId}`,
          ...update.$setOnInsert,
          lockedUntil: null,
        };
        jobs.set(job._id, job);
      }
      return job;
    }

    const now = filter.nextAttemptAt.$lte;
    const job = [...jobs.values()].find((candidate) =>
      candidate.nextAttemptAt <= now &&
      (!candidate.lockedUntil || candidate.lockedUntil <= now)
    );
    if (!job) return null;

    job.attempts += 1;
    job.lockedUntil = update.$set.lockedUntil;
    return job;
  };
  PendingImageDeletion.deleteOne = async ({ _id }) => {
    jobs.delete(_id);
  };
  PendingImageDeletion.updateOne = async ({ _id }, update) => {
    Object.assign(jobs.get(_id), update.$set);
  };
  PendingImageDeletion.countDocuments = async ({ publicId }) =>
    [...jobs.values()].filter((job) => publicId.$in.includes(job.publicId)).length;

  t.after(() => {
    Object.assign(PendingImageDeletion, originals);
  });

  return jobs;
}

test('accepts only supported image signatures that match their declared MIME type', () => {
  assert.equal(isSupportedImage(pngBuffer, 'image/png'), true);
  assert.equal(isSupportedImage(pngBuffer, 'image/jpeg'), false);
  assert.equal(isSupportedImage(Buffer.from('not an image'), 'image/png'), false);
  assert.equal(isSupportedImage(Buffer.from('RIFF0000WEBP'), 'image/webp'), true);
  assert.equal(isSupportedImage(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg'), true);
});

test('uploads valid images through the server SDK and returns only URL and public ID', async (t) => {
  const originalUpload = cloudinary.uploader.upload_stream;
  t.after(() => { cloudinary.uploader.upload_stream = originalUpload; });
  let uploadOptions;

  cloudinary.uploader.upload_stream = (options, callback) => {
    uploadOptions = options;
    return {
      end() {
        callback(null, {
          secure_url: 'https://res.cloudinary.com/test/image/upload/sample.png',
          public_id: 'elhoda/products/sample',
        });
      },
    };
  };

  assert.deepEqual(
    await uploadImage({ buffer: pngBuffer, mimetype: 'image/png' }, 'elhoda/products'),
    {
      url: 'https://res.cloudinary.com/test/image/upload/sample.png',
      publicId: 'elhoda/products/sample',
    }
  );
  assert.deepEqual(uploadOptions, { folder: 'elhoda/products', resource_type: 'image' });
  assert.equal(cloudinary.config().api_secret, 'test-secret');
});

test('uploads valid JPEG, PNG, and WebP images after signature validation', async (t) => {
  const originalUpload = cloudinary.uploader.upload_stream;
  t.after(() => { cloudinary.uploader.upload_stream = originalUpload; });
  let nextId = 0;
  cloudinary.uploader.upload_stream = (options, callback) => ({
    end() {
      nextId += 1;
      callback(null, {
        secure_url: `https://res.cloudinary.com/test/image/upload/${nextId}`,
        public_id: `elhoda/products/${nextId}`,
      });
    },
  });

  const images = await uploadImages([
    { buffer: Buffer.from([0xff, 0xd8, 0xff]), mimetype: 'image/jpeg' },
    { buffer: pngBuffer, mimetype: 'image/png' },
    { buffer: Buffer.from('RIFF0000WEBP'), mimetype: 'image/webp' },
  ], 'elhoda/products');

  assert.deepEqual(images.map((image) => image.publicId), [
    'elhoda/products/1',
    'elhoda/products/2',
    'elhoda/products/3',
  ]);
});

test('rejects invalid buffers before calling Cloudinary', async (t) => {
  const originalUpload = cloudinary.uploader.upload_stream;
  t.after(() => { cloudinary.uploader.upload_stream = originalUpload; });
  let called = false;
  cloudinary.uploader.upload_stream = () => { called = true; };

  await assert.rejects(
    uploadImage({ buffer: Buffer.from('bad'), mimetype: 'image/png' }, 'elhoda/products'),
    { statusCode: 400 }
  );
  assert.equal(called, false);
});

test('reports Cloudinary upload failures and cleans successful uploads in a failed batch', async (t) => {
  mockPendingQueue(t);
  const originalUpload = cloudinary.uploader.upload_stream;
  const originalDestroy = cloudinary.uploader.destroy;
  t.after(() => {
    cloudinary.uploader.upload_stream = originalUpload;
    cloudinary.uploader.destroy = originalDestroy;
  });
  const deleted = [];
  let uploadCount = 0;
  cloudinary.uploader.upload_stream = (options, callback) => ({
    end() {
      uploadCount += 1;
      if (uploadCount === 2) callback(new Error('provider failure'));
      else callback(null, { secure_url: 'https://res.cloudinary.com/test/upload/ok', public_id: 'ok' });
    },
  });
  cloudinary.uploader.destroy = async (publicId) => {
    deleted.push(publicId);
    return { result: 'ok' };
  };

  await assert.rejects(
    uploadImages([
      { buffer: pngBuffer, mimetype: 'image/png' },
      { buffer: pngBuffer, mimetype: 'image/png' },
    ], 'elhoda/products'),
    { statusCode: 502 }
  );
  assert.deepEqual(deleted, ['ok']);
});

test('does not delete referenced assets and deletes unreferenced assets', async (t) => {
  mockPendingQueue(t);
  const originalDestroy = cloudinary.uploader.destroy;
  t.after(() => { cloudinary.uploader.destroy = originalDestroy; });
  const deleted = [];
  cloudinary.uploader.destroy = async (publicId) => {
    deleted.push(publicId);
    return { result: 'ok' };
  };

  const pending = await deleteUnusedImages(
    ['shared', 'unused'],
    async (publicId) => publicId === 'shared',
    'unit test'
  );
  assert.equal(pending, 0);
  assert.deepEqual(deleted, ['unused']);
});

test('reports Cloudinary deletion failures as pending cleanup', async (t) => {
  mockPendingQueue(t);
  const originalDestroy = cloudinary.uploader.destroy;
  const originalConsoleError = console.error;
  t.after(() => {
    cloudinary.uploader.destroy = originalDestroy;
    console.error = originalConsoleError;
  });
  cloudinary.uploader.destroy = async () => {
    throw new Error('provider failure');
  };
  console.error = () => {};

  const pending = await deleteUnusedImages(
    ['failed-delete'],
    async () => false,
    'unit test'
  );
  assert.equal(pending, 1);
});

test('persists failed cleanup and rechecks references before retry deletion', async (t) => {
  const jobs = mockPendingQueue(t);
  const originalDestroy = cloudinary.uploader.destroy;
  const originalConsoleError = console.error;
  t.after(() => {
    cloudinary.uploader.destroy = originalDestroy;
    console.error = originalConsoleError;
  });
  let destroyCalls = 0;
  cloudinary.uploader.destroy = async () => {
    destroyCalls += 1;
    throw new Error('temporary provider failure');
  };
  console.error = () => {};

  const pending = await deleteUnusedImages(
    ['retryable-asset'],
    async () => false,
    'unit test'
  );
  assert.equal(pending, 1);
  assert.equal(jobs.size, 1);
  const [job] = jobs.values();
  assert.equal(job.attempts, 1);
  assert.ok(job.nextAttemptAt > new Date());
  assert.equal(job.lockedUntil, null);

  job.nextAttemptAt = new Date(0);
  const result = await processPendingImageDeletions({
    isReferenced: async () => true,
  });
  assert.deepEqual(result, { processed: 1, pending: 0 });
  assert.equal(jobs.size, 0);
  assert.equal(destroyCalls, 1);
});
