require('./config/loadEnvironment')();

const { validateRuntimeEnvironment } = require('./config/runtime');
const runtime = validateRuntimeEnvironment();
const mongoose = require('mongoose');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const { connectToDatabase, ensureDatabaseIndexes } = require('./config/database');
const ensureDatabaseConnection = require('./middleware/ensureDatabaseConnection');
const { startImageDeletionWorker, stopImageDeletionWorker } = require('./services/imageStorage');
const { ensureConfiguredInitialSuperAdmin } = require('./services/initialSuperAdmin');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', runtime.trustProxy);

app.use(helmet());
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || runtime.frontendOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
}));
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.get('/health/live', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.get('/health/ready', async (req, res) => {
  try {
    await connectToDatabase();
    return res.status(200).json({
      status: 'ready',
      database: 'connected',
    });
  } catch (error) {
    console.error('Database readiness check failed', {
      error: error.name || 'Error',
      code: error.code || 'UNKNOWN',
    });
    return res.status(503).json({
      status: 'not_ready',
      database: 'disconnected',
    });
  }
});

app.use('/api/cron', require('./routes/cron'));
app.use('/api', ensureDatabaseConnection);
app.use('/api/auth', require('./middleware/rateLimits').authLimiter);
app.use('/api/auth', require('./routes/auth'));
app.use('/api/shipping-rates', require('./routes/shippingRates'));
app.use('/api/products', require('./routes/products'));
app.use('/api/cart', require('./routes/cart'));
app.use('/api/contact', require('./routes/contact'));
app.use('/api/users', require('./routes/users'));
app.use('/api/categories', require('./routes/categories'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/fav', require('./routes/fav'));
app.use('/api/dashboard', require('./routes/dashboard'));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  const isMulterError = err instanceof require('multer').MulterError;
  const isUploadLimitError = err.code === 'LIMIT_UPLOAD_SIZE' ||
    (isMulterError && [
      'LIMIT_FILE_SIZE',
      'LIMIT_FILE_COUNT',
      'LIMIT_PART_COUNT',
      'LIMIT_FIELD_VALUE',
      'LIMIT_UNEXPECTED_FILE',
    ].includes(err.code));
  const statusCode = isMulterError
    ? (isUploadLimitError ? 413 : 400)
    : (Number.isInteger(err.statusCode) && err.statusCode >= 400 && err.statusCode < 500
      ? err.statusCode
      : 500);

  console.error('API request failed', {
    method: req.method,
    path: req.path,
    error: err.name || 'Error',
  });

  return res.status(statusCode).json({
    successful: false,
    msg: statusCode >= 500
      ? 'Something went wrong. Please try again later.'
      : (isMulterError && err.code === 'LIMIT_FILE_SIZE'
        ? `File is too large! Maximum limit is ${require('./middleware/imageSaver').MAX_IMAGE_SIZE / (1024 * 1024)} MiB.`
        : err.message || 'Invalid request'),
  });
});

async function startServer() {
  try {
    await connectToDatabase();
  } catch (error) {
    console.error('Database connection failed during startup', {
      error: error.name || 'Error',
      code: error.code || 'UNKNOWN',
    });
    process.exitCode = 1;
    return null;
  }

  try {
    await ensureDatabaseIndexes();
  } catch (error) {
    console.error('Required database indexes could not be verified during startup', {
      error: error.name || 'Error',
      code: error.code || 'UNKNOWN',
    });
    await mongoose.disconnect();
    process.exitCode = 1;
    return null;
  }

  try {
    await ensureConfiguredInitialSuperAdmin();
  } catch (error) {
    console.error('Initial superadmin bootstrap failed', {
      error: error.name || 'Error',
      message: error.message || 'Unknown bootstrap failure',
    });
    await mongoose.disconnect();
    process.exitCode = 1;
    return null;
  }

  const server = await new Promise((resolve, reject) => {
    const listeningServer = app.listen(runtime.port, () => resolve(listeningServer));
    listeningServer.once('error', reject);
  });

  startImageDeletionWorker();
  console.log(`API is listening on port ${runtime.port}`);

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopImageDeletionWorker();
    console.log(`Received ${signal}; shutting down gracefully`);

    const timeout = setTimeout(() => {
      console.error('Graceful shutdown timed out');
      process.exit(1);
    }, 10000);
    timeout.unref();

    server.close(async (error) => {
      if (error) {
        console.error('HTTP server shutdown failed', { error: error.name || 'Error' });
        process.exitCode = 1;
      }
      try {
        await mongoose.disconnect();
      } catch (disconnectError) {
        console.error('Database disconnect failed', {
          error: disconnectError.name || 'Error',
        });
        process.exitCode = 1;
      }
      clearTimeout(timeout);
      if (error || process.exitCode) process.exit(process.exitCode || 1);
    });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  return server;
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('API startup failed', { error: error.name || 'Error' });
    process.exitCode = 1;
  });
}

module.exports = {
  app,
  startServer,
};
