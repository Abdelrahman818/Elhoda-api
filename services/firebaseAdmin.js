const appName = 'elhoda-customer-auth';

function getFirebaseAdminAuth() {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID is not configured');
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  const hasServiceAccountValue = Boolean(clientEmail || privateKey);
  if (hasServiceAccountValue && (!clientEmail || !privateKey)) {
    throw new Error('Firebase service-account configuration is incomplete');
  }

  const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  const app = getApps().find((existingApp) => existingApp.name === appName) ||
    initializeApp({
      projectId,
      credential: clientEmail && privateKey
        ? cert({ projectId, clientEmail, privateKey })
        : applicationDefault(),
    }, appName);

  return getAuth(app);
}

module.exports = { getFirebaseAdminAuth };
