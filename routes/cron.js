const crypto = require('crypto');
const express = require('express');
const { connectToDatabase } = require('../config/database');
const { processPendingImageDeletions } = require('../services/imageStorage');

const router = express.Router();

function hasValidCronAuthorization(header, secret) {
  if (typeof header !== 'string' || !secret) return false;

  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;

  const provided = Buffer.from(match[1]);
  const expected = Buffer.from(secret);
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

router.get('/image-deletions', async (req, res, next) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return res.status(503).json({
      successful: false,
      msg: 'Scheduled cleanup is not configured',
    });
  }

  if (!hasValidCronAuthorization(req.get('authorization'), secret)) {
    return res.status(401).json({
      successful: false,
      msg: 'Unauthorized',
    });
  }

  try {
    await connectToDatabase();
    const result = await processPendingImageDeletions();
    return res.status(200).json({
      successful: true,
      ...result,
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
