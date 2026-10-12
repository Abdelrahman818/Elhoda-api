const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'https://store.example.test';
process.env.DATABASE_CONNECTION_STRING = 'mongodb://unit-test.invalid/elhoda';
process.env.CRON_SECRET = 'test-cron-secret';
process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-key';
process.env.CLOUDINARY_API_SECRET = 'test-secret';

const mongoose = require('mongoose');
const cloudinary = require('cloudinary').v2;
const PendingImageDeletion = require('../models/PendingImageDeletion');
const imageReferences = require('../services/imageReferences');
const { app } = require('../connection');

async function startTestServer(t) {
  const server = app.listen(0);
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

function mockQueue(t, publicIds) {
  const originals = {
    findOneAndUpdate: PendingImageDeletion.findOneAndUpdate,
    deleteOne: PendingImageDeletion.deleteOne,
    updateOne: PendingImageDeletion.updateOne,
  };
  const jobs = new Map(publicIds.map((publicId, index) => {
    const id = `job-${index}`;
    return [id, {
      _id: id,
      publicId,
      context: 'test cleanup',
      attempts: 0,
      nextAttemptAt: new Date(0),
      lockedUntil: null,
    }];
  }));

  PendingImageDeletion.findOneAndUpdate = async (filter, update) => {
    const now = filter.nextAttemptAt.$lte;
    const job = [...jobs.values()]
      .filter((candidate) => candidate.nextAttemptAt <= now &&
        (!candidate.lockedUntil || candidate.lockedUntil <= now))
      .sort((left, right) => left.nextAttemptAt - right.nextAttemptAt)[0];
    if (!job) return null;

    job.attempts += update.$inc.attempts;
    job.lockedUntil = update.$set.lockedUntil;
    return job;
  };
  PendingImageDeletion.deleteOne = async ({ _id }) => {
    jobs.delete(_id);
  };
  PendingImageDeletion.updateOne = async ({ _id }, update) => {
    Object.assign(jobs.get(_id), update.$set);
  };

  t.after(() => Object.assign(PendingImageDeletion, originals));
  return jobs;
}

function mockRuntime(t, { readyState = 0, connect } = {}) {
  const originals = {
    readyState: mongoose.connection._readyState,
    connect: mongoose.connect,
    isImageReferenced: imageReferences.isImageReferenced,
    destroy: cloudinary.uploader.destroy,
    consoleError: console.error,
  };
  mongoose.connection._readyState = readyState;
  mongoose.connect = connect || (async () => {
    mongoose.connection._readyState = 1;
    return mongoose;
  });
  imageReferences.isImageReferenced = async () => false;
  cloudinary.uploader.destroy = async () => ({ result: 'ok' });
  console.error = () => {};

  t.after(() => {
    mongoose.connection._readyState = originals.readyState;
    mongoose.connect = originals.connect;
    imageReferences.isImageReferenced = originals.isImageReferenced;
    cloudinary.uploader.destroy = originals.destroy;
    console.error = originals.consoleError;
  });
}

test('rejects missing and invalid cron authorization without connecting to MongoDB', async (t) => {
  let connectionAttempts = 0;
  mockRuntime(t, {
    connect: async () => {
      connectionAttempts += 1;
      throw new Error('unexpected database connection');
    },
  });
  const baseUrl = await startTestServer(t);

  for (const headers of [{}, { Authorization: 'Bearer wrong-secret' }]) {
    const response = await fetch(`${baseUrl}/api/cron/image-deletions`, { headers });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      successful: false,
      msg: 'Unauthorized',
    });
  }

  assert.equal(connectionAttempts, 0);
});

test('authorized requests connect and process no more than one batch of 20 jobs', async (t) => {
  const jobs = mockQueue(t, Array.from({ length: 23 }, (_, index) => `asset-${index}`));
  let connectionAttempts = 0;
  mockRuntime(t, {
    connect: async () => {
      connectionAttempts += 1;
      mongoose.connection._readyState = 1;
      return mongoose;
    },
  });
  const deleted = [];
  cloudinary.uploader.destroy = async (publicId) => {
    deleted.push(publicId);
    return { result: 'ok' };
  };

  const baseUrl = await startTestServer(t);
  const response = await fetch(`${baseUrl}/api/cron/image-deletions`, {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    successful: true,
    processed: 20,
    pending: 0,
  });
  assert.equal(connectionAttempts, 1);
  assert.equal(deleted.length, 20);
  assert.equal(jobs.size, 3);
});

test('keeps provider failures retryable with the existing backoff behavior', async (t) => {
  const jobs = mockQueue(t, ['retryable-asset']);
  mockRuntime(t);
  cloudinary.uploader.destroy = async () => {
    throw new Error('temporary provider failure');
  };

  const baseUrl = await startTestServer(t);
  const response = await fetch(`${baseUrl}/api/cron/image-deletions`, {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    successful: true,
    processed: 0,
    pending: 1,
  });
  const [job] = jobs.values();
  assert.equal(job.attempts, 1);
  assert.ok(job.nextAttemptAt > new Date());
  assert.equal(job.lockedUntil, null);
});

test('does not delete an image that is still referenced', async (t) => {
  const jobs = mockQueue(t, ['referenced-asset']);
  mockRuntime(t);
  imageReferences.isImageReferenced = async () => true;
  let deleteCalls = 0;
  cloudinary.uploader.destroy = async () => {
    deleteCalls += 1;
    return { result: 'ok' };
  };

  const baseUrl = await startTestServer(t);
  const response = await fetch(`${baseUrl}/api/cron/image-deletions`, {
    headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    successful: true,
    processed: 1,
    pending: 0,
  });
  assert.equal(deleteCalls, 0);
  assert.equal(jobs.size, 0);
});
