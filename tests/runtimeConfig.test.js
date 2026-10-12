const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getFrontendOrigins,
  getTrustProxy,
  validateRuntimeEnvironment,
} = require('../config/runtime');

const productionEnvironment = {
  NODE_ENV: 'production',
  PORT: '8080',
  DATABASE_CONNECTION_STRING: 'mongodb+srv://example.invalid/elhoda',
  FRONTEND_URL: 'https://store.example.com',
  TOKEN_SECRET_KEY: 'a'.repeat(64),
  FIREBASE_PROJECT_ID: 'elhoda-production',
  GOOGLE_APPLICATION_CREDENTIALS: '/var/run/secrets/firebase.json',
  CLOUDINARY_CLOUD_NAME: 'elhoda',
  CLOUDINARY_API_KEY: 'test-api-key',
  CLOUDINARY_API_SECRET: 'test-api-secret',
};

test('requires secrets and HTTPS origins in production', () => {
  assert.deepEqual(validateRuntimeEnvironment(productionEnvironment), {
    frontendOrigins: ['https://store.example.com'],
    trustProxy: false,
    port: 8080,
  });

  assert.throws(
    () => validateRuntimeEnvironment({ ...productionEnvironment, CLOUDINARY_API_SECRET: '' }),
    /CLOUDINARY_API_SECRET/
  );
  assert.throws(
    () => validateRuntimeEnvironment({ ...productionEnvironment, FRONTEND_URL: 'http://store.example.com' }),
    /HTTPS/
  );
  assert.throws(
    () => validateRuntimeEnvironment({ ...productionEnvironment, TOKEN_SECRET_KEY: 'short' }),
    /at least 32 characters/
  );
  assert.throws(
    () => validateRuntimeEnvironment({ ...productionEnvironment, GOOGLE_APPLICATION_CREDENTIALS: '' }),
    /Firebase Admin credentials/
  );
  assert.deepEqual(
    validateRuntimeEnvironment({
      ...productionEnvironment,
      GOOGLE_APPLICATION_CREDENTIALS: '',
      FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS: 'true',
    }).frontendOrigins,
    ['https://store.example.com']
  );
});

test('accepts comma-separated exact origins and rejects paths', () => {
  assert.deepEqual(
    getFrontendOrigins('https://store.example.com,https://admin.example.com', 'production'),
    ['https://store.example.com', 'https://admin.example.com']
  );
  assert.throws(
    () => getFrontendOrigins('https://store.example.com/admin', 'production'),
    /exact HTTPS origins/
  );
});

test('parses proxy trust explicitly rather than enabling it by default', () => {
  assert.equal(getTrustProxy(undefined), false);
  assert.equal(getTrustProxy('true'), true);
  assert.equal(getTrustProxy('1'), 1);
  assert.throws(() => getTrustProxy('-1'), /TRUST_PROXY/);
});
