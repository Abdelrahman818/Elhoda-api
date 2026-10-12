const test = require('node:test');
const assert = require('node:assert/strict');

const nodemailer = require('nodemailer');
const sendMail = require('../middleware/varificationMail');

test('sends a single verification message through the Nodemailer API without external delivery', async (t) => {
  const originals = {
    createTransport: nodemailer.createTransport,
    tokenSecret: process.env.TOKEN_SECRET_KEY,
    frontendUrl: process.env.FRONTEND_URL,
    gmailPassword: process.env.GMAIL_APP_PASS,
    consoleLog: console.log,
  };
  t.after(() => {
    nodemailer.createTransport = originals.createTransport;
    if (originals.tokenSecret === undefined) delete process.env.TOKEN_SECRET_KEY;
    else process.env.TOKEN_SECRET_KEY = originals.tokenSecret;
    if (originals.frontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originals.frontendUrl;
    if (originals.gmailPassword === undefined) delete process.env.GMAIL_APP_PASS;
    else process.env.GMAIL_APP_PASS = originals.gmailPassword;
    console.log = originals.consoleLog;
  });

  process.env.TOKEN_SECRET_KEY = 'unit-test-secret-that-is-not-a-real-credential';
  process.env.FRONTEND_URL = 'https://store.example.test';
  process.env.GMAIL_APP_PASS = 'mocked-mail-provider-secret';
  let transportOptions;
  let message;
  let logCalls = 0;
  console.log = () => { logCalls += 1; };
  nodemailer.createTransport = (options) => {
    transportOptions = options;
    return {
      async sendMail(mail) {
        message = mail;
        return { accepted: [mail.to] };
      },
    };
  };

  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  await sendMail({
    body: {
      name: 'Test Customer',
      email: 'Customer@example.test',
      pwd: 'test-only-password',
    },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.successful, true);
  assert.equal(transportOptions.auth.pass, 'mocked-mail-provider-secret');
  assert.equal(message.to, 'customer@example.test');
  assert.match(message.html, /https:\/\/store\.example\.test\/auth\/verify\//);
  assert.doesNotMatch(message.html, /test-only-password/);
  assert.equal(logCalls, 0);
});
