const admin = require('firebase-admin');

// TODO: Replace the content of serviceAccount with your downloaded service account JSON key
// Or require it from a local file like: const serviceAccount = require('./serviceAccountKey.json');
// Make sure you DO NOT commit the serviceAccountKey.json to your public repository!

const projectId = process.env.FIREBASE_PROJECT_ID;
const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

let serviceAccount;
if (serviceAccountKey) {
  try {
    serviceAccount = JSON.parse(serviceAccountKey);
  } catch (e) {
    console.error("Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY");
  }
}

try {
  if (serviceAccount) {
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
  } else {
    // Basic initialization for development if cert is not provided
    admin.initializeApp({
      projectId: projectId
    });
  }
  console.log("Firebase Admin Initialized Successfully");
} catch (error) {
  console.log("Firebase Admin Initialization Error", error.stack);
}

module.exports = admin;
