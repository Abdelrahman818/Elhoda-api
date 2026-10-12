const Users = require('../models/Users');
const admin = require('../firebase-admin'); // Import our initialized firebase-admin instance

function getTokenFromRequest(req) {
  const authorization = req.headers.authorization;
  const bearerToken = typeof authorization === 'string'
    ? authorization.match(/^Bearer\s+(.+)$/i)?.[1]
    : null;
  return bearerToken || req.cookies?.token;
}

async function findUserForVerifiedIdentity(decodedToken) {
  const userByUid = await Users.findOne({ firebaseUid: decodedToken.uid });
  if (userByUid || !decodedToken.email || decodedToken.email_verified !== true) {
    return userByUid;
  }

  return Users.findOne({
    email: { $regex: `^${escapeRegExp(decodedToken.email.trim())}$`, $options: 'i' },
  });
}

function isAdminUser(user) {
  return user?.isAdmin === true;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Old email verification, Firebase handles this now.
// Keeping export to avoid breaking other old routes that might depend on it, but it just calls next().
function verifyUser(req, res, next) {
  if (next) next();
}

async function authorizingUser(req, res, next) {
  try {
    const token = getTokenFromRequest(req);

    if (!token) {
      return res.status(401).json({
        successful: false,
        msg: 'No token provided',
      });
    }

    // Verify Firebase ID Token
    const decodedToken = await admin.auth().verifyIdToken(token);
    req.user = decodedToken; // Assign decoded payload to req.user
    
    // Find corresponding user in DB
    const user = await findUserForVerifiedIdentity(decodedToken);

    if (!user && req.path !== '/sync') {
      return res.status(401).json({
        successful: false,
        msg: 'User is not registered',
      });
    }

    if (user) {
      req.userId = user._id;
      // also assign isAdmin logic if needed
      req.isAdmin = user.isAdmin;
    }

    next();
  } catch (error) {
    const isAuthError = error.code?.startsWith('auth/');
    console.error('User authorization failed', { error: error.name || 'Error' });
    return res.status(isAuthError ? 401 : 503).json({
      successful: false,
      msg: isAuthError
        ? 'Invalid or expired token'
        : 'Authorization service is temporarily unavailable',
    });
  }
}

async function verifyAdmin(req, res, next) {
  try {
    const token = getTokenFromRequest(req);

    if (!token) {
      return res.status(401).json({
        successful: false,
        msg: 'No token provided',
      });
    }

    const decodedToken = await admin.auth().verifyIdToken(token);
    const user = await findUserForVerifiedIdentity(decodedToken);

    if (!isAdminUser(user)) {
      return res.status(401).json({
        successful: false,
        msg: 'You are not an admin',
      });
    }
    
    req.userId = user._id;
    next();
  } catch (error) {
    console.error('Admin authorization failed', { error: error.name || 'Error' });
    return res.status(error.code?.startsWith('auth/') ? 401 : 503).json({
      successful: false,
      msg: error.code?.startsWith('auth/')
        ? 'Invalid or expired token'
        : 'Authorization service is temporarily unavailable',
    });
  }
}

async function defineRole(req, res) {
  const token = getTokenFromRequest(req);
  if (!token) {
    return res.status(401).json({
      successful: false,
      msg: 'No token provided',
    });
  }

  try {
    const decodedToken = await admin.auth().verifyIdToken(token);
    const user = await findUserForVerifiedIdentity(decodedToken);

    return res.status(200).json({
      successful: true,
      isAdmin: isAdminUser(user),
    });

  } catch (error) {
    const isAuthError = error.code?.startsWith('auth/');
    console.error('Role lookup failed', { error: error.name || 'Error' });
    return res.status(isAuthError ? 401 : 503).json({
      successful: false,
      msg: isAuthError ? 'Invalid or expired token' : 'Authorization service is temporarily unavailable',
    });
  }
}

module.exports = {
  verifyAdmin,
  verifyUser,
  authorizingUser,
  defineRole,
  findUserForVerifiedIdentity,
  isAdminUser,
};
