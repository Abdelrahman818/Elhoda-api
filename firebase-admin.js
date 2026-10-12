const { cert, getApps, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

const projectId = process.env.FIREBASE_PROJECT_ID;
const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

let serviceAccount;
if (serviceAccountKey) {
  try {
    serviceAccount = JSON.parse(serviceAccountKey);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY must contain valid JSON');
  }
}

let app = getApps()[0];
if (!app) {
  if (serviceAccount) {
    app = initializeApp({
      credential: cert(serviceAccount),
      projectId,
    });
  } else {
    app = initializeApp({ projectId });
  }
}

module.exports = {
  app,
  auth: () => getAuth(app),
};
