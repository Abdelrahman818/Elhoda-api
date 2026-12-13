const Joi = require('joi');

const REQUIRED_PRODUCTION_VARIABLES = [
  'DATABASE_CONNECTION_STRING',
  'FRONTEND_URL',
  'TOKEN_SECRET_KEY',
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
  'INITIAL_ADMIN_EMAIL',
  'INITIAL_ADMIN_PASSWORD',
];

const PRODUCTION_ORIGIN_ALIASES = new Map([
  ['https://elhodah.shop', 'https://www.elhodah.shop'],
  ['https://www.elhodah.shop', 'https://elhodah.shop'],
]);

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

  if (nodeEnv === 'production') {
    for (const origin of [...origins]) {
      const alias = PRODUCTION_ORIGIN_ALIASES.get(origin);
      if (alias) origins.push(alias);
    }
  }

  return [...new Set(origins)];
}

function getTrustProxy(value, vercel = process.env.VERCEL) {
  if (vercel === '1') return 1;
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
      trustProxy: getTrustProxy(env.TRUST_PROXY, env.VERCEL),
      port: Number(env.PORT) || 8080,
    };
  }

  const missing = REQUIRED_PRODUCTION_VARIABLES.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required production environment variables: ${missing.join(', ')}`);
  }
  const { error: initialAdminEmailError } = Joi.string()
    .trim()
    .email({ tlds: { allow: false } })
    .max(254)
    .validate(env.INITIAL_ADMIN_EMAIL);
  if (initialAdminEmailError) {
    throw new Error('INITIAL_ADMIN_EMAIL must be a valid email address');
  }
  if (env.INITIAL_ADMIN_PASSWORD.length < 12 ||
    Buffer.byteLength(env.INITIAL_ADMIN_PASSWORD, 'utf8') > 72) {
    throw new Error('INITIAL_ADMIN_PASSWORD must be between 12 and 72 bytes');
  }
  const tokenSecret = env.TOKEN_SECRET_KEY;
  if (tokenSecret.length < 32) {
    throw new Error('TOKEN_SECRET_KEY must be at least 32 characters in production');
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
    trustProxy: getTrustProxy(env.TRUST_PROXY, env.VERCEL),
    port,
  };
}

module.exports = {
  getFrontendOrigins,
  getTrustProxy,
  validateRuntimeEnvironment,
};
