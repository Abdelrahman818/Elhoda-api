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
  CLOUDINARY_CLOUD_NAME: 'elhoda',
  CLOUDINARY_API_KEY: 'test-api-key',
  CLOUDINARY_API_SECRET: 'test-api-secret',
  INITIAL_ADMIN_EMAIL: 'root@example.test',
  INITIAL_ADMIN_PASSWORD: 'secure-test-password-1',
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
    () => validateRuntimeEnvironment({ ...productionEnvironment, INITIAL_ADMIN_PASSWORD: '' }),
    /INITIAL_ADMIN_PASSWORD/
  );
  assert.throws(
    () => validateRuntimeEnvironment({ ...productionEnvironment, INITIAL_ADMIN_PASSWORD: 'short' }),
    /12 and 72 bytes/
  );
  assert.throws(
    () => validateRuntimeEnvironment({ ...productionEnvironment, INITIAL_ADMIN_EMAIL: 'invalid' }),
    /valid email/
  );
});

test('Firebase configuration is optional for API startup', () => {
  assert.doesNotThrow(() => validateRuntimeEnvironment(productionEnvironment));
  assert.doesNotThrow(() => validateRuntimeEnvironment({
    ...productionEnvironment,
    FIREBASE_CLIENT_EMAIL: 'firebase-admin@example.test',
  }));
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

test('allows both exact first-party storefront origins when either is configured', () => {
  assert.deepEqual(
    getFrontendOrigins('https://www.elhodah.shop', 'production'),
    ['https://www.elhodah.shop', 'https://elhodah.shop']
  );
  assert.deepEqual(
    getFrontendOrigins('https://elhodah.shop', 'production'),
    ['https://elhodah.shop', 'https://www.elhodah.shop']
  );
  assert.deepEqual(
    getFrontendOrigins('https://preview.example.com', 'production'),
    ['https://preview.example.com']
  );
});

test('uses one trusted proxy hop on Vercel and keeps trust disabled elsewhere by default', () => {
  assert.equal(
    validateRuntimeEnvironment({
      ...productionEnvironment,
      TRUST_PROXY: 'false',
      VERCEL: '1',
    }).trustProxy,
    1
  );
  assert.equal(getTrustProxy(undefined), false);
  assert.equal(getTrustProxy(undefined, '1'), 1);
  assert.equal(getTrustProxy('false', '1'), 1);
  assert.equal(getTrustProxy('true'), true);
  assert.equal(getTrustProxy('1'), 1);
  assert.throws(() => getTrustProxy('-1'), /TRUST_PROXY/);
});
