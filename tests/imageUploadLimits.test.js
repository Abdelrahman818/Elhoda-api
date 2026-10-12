const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const multer = require('multer');

process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
process.env.CLOUDINARY_API_KEY = 'test-key';
process.env.CLOUDINARY_API_SECRET = 'test-secret';

const cloudinary = require('cloudinary').v2;
const upload = require('../middleware/imageSaver');
const { verifyAdmin } = require('../middleware/verifyUser');
const { uploadImages } = require('../services/imageStorage');

function createApp() {
  const app = express();
  app.post('/upload', (req, res, next) => next(), upload.array('images', 10), async (req, res, next) => {
    try {
      const result = await uploadImages(req.files, 'elhoda/products');
      return res.status(200).json({ publicIds: result.map((image) => image.publicId) });
    } catch (error) {
      return next(error);
    }
  });
  app.post('/admin-upload', verifyAdmin, upload.array('images', 10), (req, res) => {
    res.status(200).json({ accepted: true });
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const isMulterError = error instanceof multer.MulterError;
    const limitError = error.code === 'LIMIT_UPLOAD_SIZE' ||
      (isMulterError && [
        'LIMIT_FILE_SIZE',
        'LIMIT_FILE_COUNT',
        'LIMIT_PART_COUNT',
        'LIMIT_FIELD_VALUE',
        'LIMIT_UNEXPECTED_FILE',
      ].includes(error.code));
    const status = isMulterError
      ? (limitError ? 413 : 400)
      : (error.statusCode || 500);
    return res.status(status).json({ successful: false, msg: error.message });
  });
  return app;
}

async function startServer(t) {
  const server = createApp().listen(0);
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

function makeForm(files) {
  const form = new FormData();
  for (const file of files) {
    form.append('images', new Blob([file.buffer], { type: file.type }), file.name);
  }
  return form;
}

test('accepts authorized JPEG, PNG, and WebP files and uploads them to Cloudinary', async (t) => {
  const originalUpload = cloudinary.uploader.upload_stream;
  t.after(() => { cloudinary.uploader.upload_stream = originalUpload; });
  let nextId = 0;
  cloudinary.uploader.upload_stream = (options, callback) => ({
    end() {
      nextId += 1;
      callback(null, {
        secure_url: `https://res.cloudinary.com/test/upload/${nextId}`,
        public_id: `elhoda/products/${nextId}`,
      });
    },
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/upload`, {
    method: 'POST',
    body: makeForm([
      { name: 'photo.jpg', type: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff]) },
      { name: 'photo.png', type: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
      { name: 'photo.webp', type: 'image/webp', buffer: Buffer.from('RIFF0000WEBP') },
    ]),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    publicIds: ['elhoda/products/1', 'elhoda/products/2', 'elhoda/products/3'],
  });
});

test('rejects unsupported image types before accepting the upload', async (t) => {
  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/upload`, {
    method: 'POST',
    body: makeForm([{ name: 'photo.gif', type: 'image/gif', buffer: Buffer.from('GIF89a') }]),
  });

  assert.equal(response.status, 400);
  assert.match((await response.json()).msg, /Only JPEG, PNG, and WebP/);
});

test('rejects files over the per-file limit', async (t) => {
  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/upload`, {
    method: 'POST',
    body: makeForm([{
      name: 'large.png',
      type: 'image/png',
      buffer: Buffer.alloc(upload.MAX_IMAGE_SIZE + 1),
    }]),
  });

  assert.equal(response.status, 413);
});

test('rejects a multipart request over the full-body limit before parsing it', async (t) => {
  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/form-data; boundary=oversized' },
    body: Buffer.alloc(upload.MAX_REQUEST_BODY_SIZE + 1),
  });

  assert.equal(response.status, 413);
  assert.match((await response.json()).msg, /Upload request must not exceed 4 MiB/);
});

test('rejects uploads over the aggregate image-byte limit', async (t) => {
  const baseUrl = await startServer(t);
  const fileBuffer = Buffer.alloc(1.8 * 1024 * 1024);
  const response = await fetch(`${baseUrl}/upload`, {
    method: 'POST',
    body: makeForm([
      { name: 'first.png', type: 'image/png', buffer: fileBuffer },
      { name: 'second.png', type: 'image/png', buffer: fileBuffer },
    ]),
  });

  assert.equal(response.status, 413);
  assert.match((await response.json()).msg, /Combined image files/);
});

test('rejects requests containing more than ten image files', async (t) => {
  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/upload`, {
    method: 'POST',
    body: makeForm(Array.from({ length: 11 }, (_, index) => ({
      name: `photo-${index}.png`,
      type: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    }))),
  });

  assert.equal(response.status, 413);
});

test('rejects an unauthenticated upload before parsing multipart data', async (t) => {
  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/admin-upload`, {
    method: 'POST',
    body: makeForm([{ name: 'invalid.gif', type: 'image/gif', buffer: Buffer.from('GIF89a') }]),
  });

  assert.equal(response.status, 401);
  assert.equal((await response.json()).successful, false);
});
