const { rateLimit } = require('express-rate-limit');

function createRateLimiter(windowMs, limit, message) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      successful: false,
      msg: message,
    },
  });
}

const authLimiter = createRateLimiter(
  15 * 60 * 1000,
  30,
  'Too many authentication requests. Please try again later.'
);

const uploadLimiter = createRateLimiter(
  15 * 60 * 1000,
  30,
  'Too many image upload requests. Please try again later.'
);

const publicWriteLimiter = createRateLimiter(
  60 * 60 * 1000,
  20,
  'Too many requests. Please try again later.'
);

module.exports = {
  authLimiter,
  publicWriteLimiter,
  uploadLimiter,
};
