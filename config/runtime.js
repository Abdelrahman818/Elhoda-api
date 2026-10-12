const REQUIRED_PRODUCTION_VARIABLES = [
  'DATABASE_CONNECTION_STRING',
  'FRONTEND_URL',
  'TOKEN_SECRET_KEY',
  'FIREBASE_PROJECT_ID',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
];

function getFrontendOrigins(value, nodeEnv = process.env.NODE_ENV) {
  const origins = String(value || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  for (const origin of origins) {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error('FRONTEND_URL must contain one or more valid origins');
    }

    if (
      parsed.origin !== origin ||
      (nodeEnv === 'production' && parsed.protocol !== 'https:')
    ) {
      throw new Error('FRONTEND_URL must contain exact HTTPS origins in production');
    }
  }

  return origins;
}

function getTrustProxy(value) {
  if (value === undefined || value === '') return false;
  if (value === 'true') return true;
  if (value === 'false') return false;

  const hops = Number(value);
  if (!Number.isInteger(hops) || hops < 0) {
    throw new Error('TRUST_PROXY must be true, false, or a non-negative hop count');
  }
  return hops;
}

function validateRuntimeEnvironment(env = process.env) {
  if (env.NODE_ENV !== 'production') {
    return {
      frontendOrigins: getFrontendOrigins(env.FRONTEND_URL, env.NODE_ENV),
      trustProxy: getTrustProxy(env.TRUST_PROXY),
      port: Number(env.PORT) || 8080,
    };
  }

  const missing = REQUIRED_PRODUCTION_VARIABLES.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required production environment variables: ${missing.join(', ')}`);
  }

  if (
    !env.FIREBASE_SERVICE_ACCOUNT_KEY &&
    !env.GOOGLE_APPLICATION_CREDENTIALS &&
    env.FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS !== 'true'
  ) {
    throw new Error(
      'Firebase Admin credentials are required in production (service account key or application default credentials)'
    );
  }

  const tokenSecret = env.TOKEN_SECRET_KEY;
  if (tokenSecret.length < 32) {
    throw new Error('TOKEN_SECRET_KEY must be at least 32 characters in production');
  }

  if (env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    try {
      JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_KEY);
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY must contain valid JSON');
    }
  }

  const port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a valid TCP port');
  }

  const frontendOrigins = getFrontendOrigins(env.FRONTEND_URL, env.NODE_ENV);
  if (frontendOrigins.length === 0) {
    throw new Error('FRONTEND_URL must contain at least one production origin');
  }

  return {
    frontendOrigins,
    trustProxy: getTrustProxy(env.TRUST_PROXY),
    port,
  };
}

module.exports = {
  getFrontendOrigins,
  getTrustProxy,
  validateRuntimeEnvironment,
};
