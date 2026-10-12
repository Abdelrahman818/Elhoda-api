const cloudinary = require('cloudinary').v2;
const PendingImageDeletion = require('../models/PendingImageDeletion');

const IMAGE_DELETION_BATCH_SIZE = 20;
const IMAGE_DELETION_LOCK_MS = 2 * 60 * 1000;
const IMAGE_DELETION_RETRY_BASE_MS = 60 * 1000;
const IMAGE_DELETION_RETRY_MAX_MS = 24 * 60 * 60 * 1000;
const IMAGE_DELETION_WORKER_INTERVAL_MS = 60 * 1000;

let imageDeletionWorker;
let processingDeletions = false;

const IMAGE_SIGNATURES = {
  'image/jpeg': (buffer) => buffer.length >= 3 &&
    buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  'image/png': (buffer) => buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (buffer) => buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP',
};

function createImageError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isSupportedImage(buffer, mimetype) {
  return Buffer.isBuffer(buffer) &&
    Boolean(IMAGE_SIGNATURES[mimetype]) &&
    IMAGE_SIGNATURES[mimetype](buffer);
}

function configureCloudinary() {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw createImageError('Cloudinary is not configured on the server', 503);
  }

  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  });
}

function uploadImage(file, folder, uploadOptions = {}) {
  if (!file || !isSupportedImage(file.buffer, file.mimetype)) {
    return Promise.reject(createImageError('The uploaded file is not a valid JPEG, PNG, or WebP image', 400));
  }

  try {
    configureCloudinary();
  } catch (error) {
    return Promise.reject(error);
  }

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { ...uploadOptions, folder, resource_type: 'image' },
      (error, result) => {
        if (error) {
          return reject(createImageError('Cloudinary image upload failed', 502));
        }
        if (!result?.secure_url || !result?.public_id) {
          return reject(createImageError('Cloudinary returned an incomplete image result', 502));
        }
        return resolve({
          url: result.secure_url,
          publicId: result.public_id,
        });
      }
    );
    stream.end(file.buffer);
  });
}

async function processPendingImageDeletions({
  isReferenced = require('./imageReferences').isImageReferenced,
  maxItems = IMAGE_DELETION_BATCH_SIZE,
} = {}) {
  if (processingDeletions) return { processed: 0, pending: 0 };
  processingDeletions = true;
  let processed = 0;
  let pending = 0;

  try {
    for (let index = 0; index < maxItems; index += 1) {
      const now = new Date();
      const job = await PendingImageDeletion.findOneAndUpdate(
        {
          nextAttemptAt: { $lte: now },
          $or: [
            { lockedUntil: null },
            { lockedUntil: { $exists: false } },
            { lockedUntil: { $lte: now } },
          ],
        },
        {
          $inc: { attempts: 1 },
          $set: { lockedUntil: new Date(now.getTime() + IMAGE_DELETION_LOCK_MS) },
        },
        { new: true, sort: { nextAttemptAt: 1 } }
      );
      if (!job) break;

      try {
        if (await isReferenced(job.publicId)) {
          await PendingImageDeletion.deleteOne({ _id: job._id });
          processed += 1;
          continue;
        }

        configureCloudinary();
        const result = await cloudinary.uploader.destroy(job.publicId, {
          resource_type: 'image',
          invalidate: true,
        });
        if (result?.result !== 'ok' && result?.result !== 'not found') {
          throw new Error('Unexpected Cloudinary deletion result');
        }

        await PendingImageDeletion.deleteOne({ _id: job._id });
        processed += 1;
      } catch (error) {
        const retryDelay = Math.min(
          IMAGE_DELETION_RETRY_BASE_MS * (2 ** Math.min(job.attempts - 1, 10)),
          IMAGE_DELETION_RETRY_MAX_MS
        );
        await PendingImageDeletion.updateOne(
          { _id: job._id },
          {
            $set: {
              nextAttemptAt: new Date(Date.now() + retryDelay),
              lockedUntil: null,
              lastError: error.name || 'Error',
            },
          }
        );
        pending += 1;
        console.error(
          `Cloudinary cleanup will retry for ${job.context} (${job.publicId}); error type: ${error.name || 'Error'}`
        );
      }
    }
  } finally {
    processingDeletions = false;
  }

  return { processed, pending };
}

async function deleteUnusedImages(
  publicIds,
  isReferenced = require('./imageReferences').isImageReferenced,
  context = 'asset cleanup'
) {
  const uniquePublicIds = [...new Set(publicIds.filter(Boolean))];
  let cleanupPending = 0;

  for (const publicId of uniquePublicIds) {
    try {
      if (await isReferenced(publicId)) continue;
      await PendingImageDeletion.findOneAndUpdate(
        { publicId },
        {
          $setOnInsert: {
            publicId,
            context,
            attempts: 0,
            nextAttemptAt: new Date(),
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (error) {
      cleanupPending += 1;
      console.error(
        `Cloudinary cleanup could not be queued for ${context} (${publicId}); error type: ${error.name || 'Error'}`
      );
    }
  }

  try {
    await processPendingImageDeletions({ isReferenced });
    const pendingCount = await PendingImageDeletion.countDocuments({
      publicId: { $in: uniquePublicIds },
    });
    cleanupPending += pendingCount;
  } catch (error) {
    cleanupPending += uniquePublicIds.length;
    console.error('Cloudinary cleanup queue processing failed', {
      error: error.name || 'Error',
    });
  }

  return cleanupPending;
}

function startImageDeletionWorker() {
  if (imageDeletionWorker) return imageDeletionWorker;

  const processQueue = () => {
    processPendingImageDeletions().catch((error) => {
      console.error('Cloudinary cleanup worker failed', { error: error.name || 'Error' });
    });
  };
  imageDeletionWorker = setInterval(processQueue, IMAGE_DELETION_WORKER_INTERVAL_MS);
  imageDeletionWorker.unref();
  processQueue();
  return imageDeletionWorker;
}

function stopImageDeletionWorker() {
  if (!imageDeletionWorker) return;
  clearInterval(imageDeletionWorker);
  imageDeletionWorker = null;
}

async function uploadImages(files, folder) {
  const invalidFile = files.find((file) => !isSupportedImage(file.buffer, file.mimetype));
  if (invalidFile) {
    throw createImageError('The uploaded file is not a valid JPEG, PNG, or WebP image', 400);
  }

  const results = await Promise.allSettled(files.map((file) => uploadImage(file, folder)));
  const uploaded = results
    .filter((result) => result.status === 'fulfilled')
    .map((result) => result.value);
  const failed = results.find((result) => result.status === 'rejected');

  if (failed) {
    await deleteUnusedImages(
      uploaded.map((image) => image.publicId),
      async () => false,
      'failed upload batch'
    );
    throw failed.reason;
  }

  return uploaded;
}

module.exports = {
  configureCloudinary,
  deleteUnusedImages,
  isSupportedImage,
  processPendingImageDeletions,
  startImageDeletionWorker,
  stopImageDeletionWorker,
  uploadImage,
  uploadImages,
};
