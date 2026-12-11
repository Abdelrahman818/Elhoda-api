const Users = require('../models/Users');
const Joi = require('joi');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { timingSafeEqual } = require('node:crypto');
const firebaseAdmin = require('../services/firebaseAdmin');

const passwordHashRounds = 12;
const dummyPasswordHash = bcrypt.hashSync('invalid-password-placeholder', passwordHashRounds);

const registerSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120).required(),
  email: Joi.string().trim().email({ tlds: { allow: false } }).max(254).required(),
  password: Joi.string().min(8).max(72).required(),
}).unknown(false);

const loginSchema = Joi.object({
  email: Joi.string().trim().email({ tlds: { allow: false } }).max(254).required(),
  password: Joi.string().required(),
}).unknown(false);

const firebaseTokenSchema = Joi.object({
  idToken: Joi.string().trim().min(1).max(16384).required(),
}).unknown(false);

function validateCredentials(schema, body) {
  const { error, value } = schema.validate(body, { abortEarly: true });
  if (error) return { error: error.details[0].message };
  if (Buffer.byteLength(value.password, 'utf8') > 72) {
    return { error: 'Password must be no more than 72 bytes' };
  }
  value.email = value.email.toLowerCase();
  return { value };
}

function findUserByEmail(email) {
  const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Users.findOne({
    email: { $regex: `^${escapedEmail}$`, $options: 'i' },
  });
}

function getConfiguredAdminCredentials() {
  const email = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.INITIAL_ADMIN_PASSWORD;
  const passwordBytes = Buffer.byteLength(password || '', 'utf8');
  if (!email || (password || '').length < 12 || passwordBytes > 72) return null;

  const { error } = loginSchema.validate({ email, password });
  return error ? null : { email, password };
}

function matchesConfiguredAdminCredentials(value, credentials) {
  if (!credentials || value.email !== credentials.email) return false;
  const suppliedPassword = Buffer.from(value.password, 'utf8');
  const configuredPassword = Buffer.from(credentials.password, 'utf8');
  return suppliedPassword.length === configuredPassword.length &&
    timingSafeEqual(suppliedPassword, configuredPassword);
}

async function loginWithConfiguredAdmin(credentials) {
  let user = await findUserByEmail(credentials.email).select('+pwd +authVersion');
  const adminFilter = { isAdmin: true };
  if (user) adminFilter._id = { $ne: user._id };
  if (await Users.countDocuments(adminFilter) > 0) return null;

  if (user) {
    return user.isAdmin === true && user.isActive !== false ? user : null;
  }

  if (await Users.countDocuments({ isAdmin: true }) > 0) return null;

  try {
    user = await Users.create({
      name: process.env.INITIAL_ADMIN_NAME?.trim() || credentials.email.split('@')[0],
      email: credentials.email,
      pwd: await bcrypt.hash(credentials.password, passwordHashRounds),
      isAdmin: true,
    });
  } catch (error) {
    if (error.code !== 11000) throw error;

    user = await findUserByEmail(credentials.email).select('+pwd +authVersion');
    if (user?.isAdmin !== true || user.isActive === false) return null;
  }

  const adminsBesidesConfiguredUser = await Users.countDocuments({
    isAdmin: true,
    _id: { $ne: user._id },
  });
  if (adminsBesidesConfiguredUser > 0) return null;

  return user;
}

function createAccessToken(user) {
  return jwt.sign(
    { ver: user.authVersion || 0 },
    process.env.TOKEN_SECRET_KEY,
    {
      algorithm: 'HS256',
      subject: String(user._id),
      issuer: 'elhoda-api',
      audience: 'elhoda-client',
      expiresIn: '7d',
    }
  );
}

function safeUser(user) {
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    isAdmin: user.isAdmin === true,
    phone: user.phone,
    address: user.address,
    governorate: user.governorate,
  };
}

async function register(req, res) {
  try {
    const { error, value } = validateCredentials(registerSchema, req.body);
    if (error) {
      return res.status(400).json({ successful: false, msg: error });
    }

    const existingUser = await findUserByEmail(value.email).select('+pwd');
    if (existingUser) {
      return res.status(409).json({
        successful: false,
        msg: 'An account with this email already exists',
      });
    }

    const user = await Users.create({
      name: value.name,
      email: value.email,
      pwd: await bcrypt.hash(value.password, passwordHashRounds),
      isAdmin: false,
    });

    return res.status(201).json({
      successful: true,
      data: {
        token: createAccessToken(user),
        user: safeUser(user),
      },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        successful: false,
        msg: 'An account with this email already exists',
      });
    }
    console.error('Account registration failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to create account right now',
    });
  }
}

async function login(req, res) {
  try {
    const { error, value } = validateCredentials(loginSchema, req.body);
    if (error) {
      return res.status(400).json({ successful: false, msg: error });
    }

    const configuredAdmin = getConfiguredAdminCredentials();
    if (matchesConfiguredAdminCredentials(value, configuredAdmin)) {
      const admin = await loginWithConfiguredAdmin(configuredAdmin);
      if (!admin) {
        return res.status(401).json({
          successful: false,
          msg: 'Email or password is incorrect',
        });
      }

      return res.status(200).json({
        successful: true,
        data: {
          token: createAccessToken(admin),
          user: safeUser(admin),
        },
      });
    }

    const user = await findUserByEmail(value.email).select('+pwd +authVersion');
    const passwordMatches = await bcrypt.compare(value.password, user?.pwd || dummyPasswordHash);
    if (!user || !passwordMatches || user.isActive === false) {
      return res.status(401).json({
        successful: false,
        msg: 'Email or password is incorrect',
      });
    }

    return res.status(200).json({
      successful: true,
      data: {
        token: createAccessToken(user),
        user: safeUser(user),
      },
    });
  } catch (error) {
    console.error('Account login failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to sign in right now',
    });
  }
}

async function logout(req, res) {
  try {
    const result = await Users.updateOne(
      { _id: req.userId },
      { $inc: { authVersion: 1 } }
    );
    if (result.matchedCount !== 1) {
      return res.status(401).json({
        successful: false,
        msg: 'Account no longer exists',
      });
    }
    return res.status(200).json({
      successful: true,
      msg: 'Logged out successfully',
    });
  } catch (error) {
    console.error('Account logout failed', { error: error.name || 'Error' });
    return res.status(500).json({
      successful: false,
      msg: 'Unable to log out right now',
    });
  }
}

async function getCurrentUser(req, res) {
  return res.status(200).json({
    successful: true,
    data: safeUser(req.user),
  });
}

async function exchangeFirebaseToken(req, res) {
  const { error, value } = firebaseTokenSchema.validate(req.body, { abortEarly: true });
  if (error) {
    return res.status(400).json({ successful: false, msg: error.details[0].message });
  }

  let firebaseAuth;
  try {
    firebaseAuth = firebaseAdmin.getFirebaseAdminAuth();
  } catch (initializationError) {
    console.error('Firebase Admin initialization failed', {
      error: initializationError.name || 'Error',
      code: initializationError.code || 'unknown',
      nodeVersion: process.version,
      projectIdConfigured: Boolean(process.env.FIREBASE_PROJECT_ID?.trim()),
      clientEmailConfigured: Boolean(process.env.FIREBASE_CLIENT_EMAIL?.trim()),
      privateKeyConfigured: Boolean(process.env.FIREBASE_PRIVATE_KEY?.trim()),
    });
    return res.status(503).json({
      successful: false,
      msg: 'Customer sign-in is temporarily unavailable',
    });
  }

  let decodedToken;
  try {
    decodedToken = await firebaseAuth.verifyIdToken(value.idToken, true);
  } catch (verificationError) {
    const invalidTokenCodes = new Set([
      'auth/argument-error',
      'auth/id-token-expired',
      'auth/id-token-revoked',
      'auth/invalid-id-token',
    ]);
    if (invalidTokenCodes.has(verificationError.code)) {
      return res.status(401).json({
        successful: false,
        msg: 'Firebase sign-in is invalid or expired',
      });
    }

    console.error('Firebase token verification failed', {
      error: verificationError.name || 'Error',
      code: verificationError.code || 'unknown',
      nodeVersion: process.version,
    });
    return res.status(503).json({
      successful: false,
      msg: 'Customer sign-in is temporarily unavailable',
    });
  }

  if (!decodedToken || typeof decodedToken !== 'object' ||
    typeof decodedToken.uid !== 'string' || !decodedToken.uid ||
    typeof decodedToken.email !== 'string' || !decodedToken.email.trim()) {
    return res.status(401).json({
      successful: false,
      msg: 'Firebase sign-in did not provide a valid email address',
    });
  }
  if (decodedToken.email_verified !== true) {
    return res.status(403).json({
      successful: false,
      msg: 'Verify your email address before signing in',
    });
  }

  const email = decodedToken.email.trim().toLowerCase();
  let failurePhase = 'account-lookup';
  try {
    const [userByFirebaseUid, userByEmail] = await Promise.all([
      Users.findOne({ firebaseUid: decodedToken.uid }).select('+authVersion'),
      findUserByEmail(email).select('+authVersion'),
    ]);

    if (userByFirebaseUid && userByEmail &&
      String(userByFirebaseUid._id) !== String(userByEmail._id)) {
      return res.status(409).json({
        successful: false,
        msg: 'This email is already connected to another account',
      });
    }

    let user = userByFirebaseUid || userByEmail;
    if (user?.isAdmin === true) {
      return res.status(403).json({
        successful: false,
        msg: 'Administrator accounts must use dashboard sign-in',
      });
    }
    if (user?.isActive === false) {
      return res.status(403).json({
        successful: false,
        msg: 'This account is currently unavailable',
      });
    }
    if (user?.firebaseUid && user.firebaseUid !== decodedToken.uid) {
      return res.status(409).json({
        successful: false,
        msg: 'This account is connected to a different Firebase user',
      });
    }

    if (user) {
      failurePhase = 'account-link';
      user.firebaseUid = decodedToken.uid;
      user.email = email;
      await user.save();
    } else {
      failurePhase = 'account-create';
      const name = typeof decodedToken.name === 'string'
        ? decodedToken.name.trim().slice(0, 120)
        : '';
      user = await Users.create({
        name: name || email.split('@')[0],
        email,
        firebaseUid: decodedToken.uid,
        isAdmin: false,
      });
    }

    failurePhase = 'api-token-issue';
    const token = createAccessToken(user);
    return res.status(200).json({
      successful: true,
      data: {
        token,
        user: safeUser(user),
      },
    });
  } catch (databaseError) {
    if (databaseError.code === 11000) {
      return res.status(409).json({
        successful: false,
        msg: 'This email or Firebase account is already connected',
      });
    }
    const failureDetails = {
      phase: failurePhase,
      error: databaseError.name || 'Error',
      code: databaseError.code || 'UNKNOWN',
    };
    if (databaseError.name === 'ValidationError') {
      failureDetails.fields = Object.keys(databaseError.errors || {});
    }
    console.error('Firebase customer sign-in failed', failureDetails);
    return res.status(500).json({
      successful: false,
      msg: 'Unable to sign in right now',
    });
  }
}

module.exports = {
  register,
  login,
  logout,
  getCurrentUser,
  exchangeFirebaseToken,
};
