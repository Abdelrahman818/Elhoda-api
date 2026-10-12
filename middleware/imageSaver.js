const multer = require('multer');
const path = require('path');

const MAX_IMAGE_SIZE = 3.5 * 1024 * 1024;
const MAX_TOTAL_IMAGE_SIZE = 3.5 * 1024 * 1024;
const MAX_REQUEST_BODY_SIZE = 4 * 1024 * 1024;
const MAX_PRODUCT_IMAGES = 10;
const MAX_FIELDS = 10;
const MAX_FIELD_SIZE = 16 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function createUploadLimitError(message) {
  const error = new Error(message);
  error.statusCode = 413;
  error.code = 'LIMIT_UPLOAD_SIZE';
  return error;
}

const storage = {
  _handleFile(req, file, callback) {
    const chunks = [];
    let size = 0;
    let finished = false;

    const complete = (error, info) => {
      if (finished) return;
      finished = true;
      chunks.length = 0;
      callback(error, info);
    };

    file.stream.on('data', (chunk) => {
      size += chunk.length;
      req.imageUploadBytes = (req.imageUploadBytes || 0) + chunk.length;

      if (req.imageUploadBytes > MAX_TOTAL_IMAGE_SIZE) {
        req.imageUploadAggregateTooLarge = true;
      }

      if (req.imageUploadAggregateTooLarge || req.imageUploadRequestTooLarge) {
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    file.stream.once('error', (error) => complete(error));
    file.stream.once('end', () => {
      if (req.imageUploadAggregateTooLarge) {
        return complete(createUploadLimitError(
          `Combined image files must not exceed ${MAX_TOTAL_IMAGE_SIZE / (1024 * 1024)} MiB`
        ));
      }
      if (req.imageUploadRequestTooLarge) {
        return complete(createUploadLimitError(
          `Upload request must not exceed ${MAX_REQUEST_BODY_SIZE / (1024 * 1024)} MiB`
        ));
      }
      return complete(null, { buffer: Buffer.concat(chunks, size), size });
    });
  },

  _removeFile(req, file, callback) {
    delete file.buffer;
    callback(null);
  },
};

const parser = multer({
  storage,
  limits: {
    fileSize: MAX_IMAGE_SIZE,
    files: MAX_PRODUCT_IMAGES,
    fields: MAX_FIELDS,
    fieldSize: MAX_FIELD_SIZE,
    parts: MAX_PRODUCT_IMAGES + MAX_FIELDS,
    fieldNameSize: 100,
  },
  fileFilter: (req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    const supportedExtensions = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
    };

    if (
      ALLOWED_IMAGE_TYPES.has(file.mimetype) &&
      supportedExtensions[extension] === file.mimetype
    ) {
      return callback(null, true);
    }

    const error = new Error('Only JPEG, PNG, and WebP images are allowed');
    error.statusCode = 400;
    return callback(error);
  },
});

function limitRequestBody(multerMiddleware) {
  return (req, res, next) => {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_SIZE) {
      req.resume();
      return next(createUploadLimitError(
        `Upload request must not exceed ${MAX_REQUEST_BODY_SIZE / (1024 * 1024)} MiB`
      ));
    }

    let requestBytes = 0;
    const countRequestBytes = (chunk) => {
      requestBytes += chunk.length;
      if (requestBytes > MAX_REQUEST_BODY_SIZE) {
        req.imageUploadRequestTooLarge = true;
      }
    };
    req.on('data', countRequestBytes);

    return multerMiddleware(req, res, (error) => {
      req.removeListener('data', countRequestBytes);
      if (error) return next(error);
      if (req.imageUploadRequestTooLarge) {
        for (const file of req.files || []) delete file.buffer;
        return next(createUploadLimitError(
          `Upload request must not exceed ${MAX_REQUEST_BODY_SIZE / (1024 * 1024)} MiB`
        ));
      }
      return next();
    });
  };
}

function array(fieldName, maxCount) {
  return limitRequestBody(parser.array(fieldName, maxCount));
}

function single(fieldName) {
  return limitRequestBody(parser.single(fieldName));
}

module.exports = {
  array,
  single,
  MAX_IMAGE_SIZE,
  MAX_TOTAL_IMAGE_SIZE,
  MAX_REQUEST_BODY_SIZE,
  MAX_PRODUCT_IMAGES,
};
