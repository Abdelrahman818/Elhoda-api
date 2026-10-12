const { connectToDatabase } = require('../config/database');

async function ensureDatabaseConnection(req, res, next) {
  try {
    await connectToDatabase();
    return next();
  } catch (error) {
    console.error('Database connection failed for API request', {
      error: error.name || 'Error',
      code: error.code || 'UNKNOWN',
    });
    return res.status(503).json({
      successful: false,
      msg: 'Database is temporarily unavailable. Please try again later.',
    });
  }
}

module.exports = ensureDatabaseConnection;
