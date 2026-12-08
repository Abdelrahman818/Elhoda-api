const Users = require('../models/Users');
const jwt = require('jsonwebtoken');

function getTokenFromRequest(req) {
  const authorization = req.headers.authorization;
  return typeof authorization === 'string'
    ? authorization.match(/^Bearer\s+(.+)$/i)?.[1]
    : null;
}

function isTokenError(error) {
  return error instanceof jwt.JsonWebTokenError ||
    error instanceof jwt.TokenExpiredError ||
    error instanceof jwt.NotBeforeError;
}

async function getAuthenticatedUser(req) {
  const token = getTokenFromRequest(req);
  if (!token) {
    const error = new Error('No token provided');
    error.statusCode = 401;
    throw error;
  }

  const payload = jwt.verify(token, process.env.TOKEN_SECRET_KEY, {
    algorithms: ['HS256'],
    issuer: 'elhoda-api',
    audience: 'elhoda-client',
  });
  if (!payload || typeof payload !== 'object' ||
    typeof payload.sub !== 'string' || !Number.isInteger(payload.ver)) {
    const error = new Error('Invalid token payload');
    error.statusCode = 401;
    throw error;
  }

  const user = await Users.findById(payload.sub).select('_id name email isAdmin isActive +authVersion');
  if (!user || user.isActive === false || user.authVersion !== payload.ver) {
    const error = new Error('Invalid or expired token');
    error.statusCode = 401;
    throw error;
  }

  return user;
}

async function authorizingUser(req, res, next) {
  try {
    const user = await getAuthenticatedUser(req);
    req.user = user;
    req.userId = user._id;
    req.isAdmin = user.isAdmin === true;
    next();
  } catch (error) {
    const statusCode = error.statusCode || (isTokenError(error) ? 401 : 503);
    if (statusCode === 503) {
      console.error('User authorization failed', { error: error.name || 'Error' });
    }
    return res.status(statusCode).json({
      successful: false,
      msg: statusCode === 401
        ? error.message
        : 'Authorization is temporarily unavailable',
    });
  }
}

async function verifyAdmin(req, res, next) {
  try {
    const user = await getAuthenticatedUser(req);
    if (user.isAdmin !== true) {
      return res.status(403).json({
        successful: false,
        msg: 'Administrator access is required',
      });
    }
    req.user = user;
    req.userId = user._id;
    req.isAdmin = true;
    return next();
  } catch (error) {
    const statusCode = error.statusCode || (isTokenError(error) ? 401 : 503);
    if (statusCode === 503) {
      console.error('Admin authorization failed', { error: error.name || 'Error' });
    }
    return res.status(statusCode).json({
      successful: false,
      msg: statusCode === 401
        ? error.message
        : 'Authorization is temporarily unavailable',
    });
  }
}

function defineRole(req, res) {
  return res.status(200).json({
    successful: true,
    isAdmin: req.isAdmin === true,
  });
}

module.exports = {
  verifyAdmin,
  authorizingUser,
  defineRole,
  getAuthenticatedUser,
};
