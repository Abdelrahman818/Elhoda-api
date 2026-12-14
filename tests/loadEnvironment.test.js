const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const loadEnvironment = require('../config/loadEnvironment');

test('loads local values before .env without overriding process environment', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'elhoda-env-'));
  const envFile = path.join(directory, '.env');
  const localFile = path.join(directory, '.env.local');
  const localKey = 'ELHODA_TEST_LOCAL_ENV';
  const fallbackKey = 'ELHODA_TEST_FALLBACK_ENV';
  const processKey = 'ELHODA_TEST_PROCESS_ENV';
  const originalValues = new Map(
    [localKey, fallbackKey, processKey].map((key) => [key, process.env[key]])
  );
  t.after(() => {
    for (const [key, value] of originalValues) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });

  fs.writeFileSync(envFile, `${localKey}=from-env\n${fallbackKey}=fallback\n${processKey}=from-env\n`);
  fs.writeFileSync(localFile, `${localKey}=from-local\n${processKey}=from-local\n`);
  delete process.env[localKey];
  delete process.env[fallbackKey];
  process.env[processKey] = 'from-process';

  const result = loadEnvironment(directory);

  assert.ifError(result.error);
  assert.equal(process.env[localKey], 'from-local');
  assert.equal(process.env[fallbackKey], 'fallback');
  assert.equal(process.env[processKey], 'from-process');
});
