const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { authLimiter } = require('../middleware/rateLimits');

test('authentication rate limiting accepts Vercel forwarded headers with proxy trust enabled', async (t) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(authLimiter);
  app.post('/auth', (_req, res) => res.sendStatus(204));

  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await new Promise((resolve) => server.once('listening', resolve));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/auth`, {
    method: 'POST',
    headers: {
      'Forwarded': 'for=203.0.113.7;proto=https',
      'X-Forwarded-For': '203.0.113.7',
    },
  });

  assert.equal(response.status, 204);
});
