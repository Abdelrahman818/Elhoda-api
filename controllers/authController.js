const Users = require('../models/Users');
const Joi = require('joi');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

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

module.exports = {
  register,
  login,
  logout,
  getCurrentUser,
};
