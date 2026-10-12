const Users = require('../models/Users');
const admin = require('../firebase-admin'); // Import our initialized firebase-admin instance

// Old email verification, Firebase handles this now.
// Keeping export to avoid breaking other old routes that might depend on it, but it just calls next().
function verifyUser(req, res, next) {
  if (next) next();
}

async function authorizingUser(req, res, next) {
  try {
    let token = req.headers.authorization?.split(' ')[1];
    if (!token) {
      // In case they still send the cookie by accident or legacy code
      token = req.cookies?.token;
    }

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
    const user = await Users.findOne({ 
      $or: [
        { firebaseUid: decodedToken.uid }, 
        { email: decodedToken.email }
      ]
    });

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
    let token = req.headers.authorization?.split(' ')[1];
    if (!token) {
      token = req.cookies?.token;
    }

    if (!token) {
      return res.status(401).json({
        successful: false,
        msg: 'No token provided',
      });
    }

    const decodedToken = await admin.auth().verifyIdToken(token);
    const user = await Users.findOne({ 
      $or: [
        { firebaseUid: decodedToken.uid }, 
        { email: decodedToken.email }
      ]
    });

    if (!user || (!user.isAdmin && !decodedToken.admin)) {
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
  try {
    let token = req.headers.authorization?.split(' ')[1];
    if (!token) {
      token = req.cookies?.token;
    }

    if (!token) {
      return res.status(401).json({
        successful: false,
        msg: 'No token provided'
      });
    }

    const decodedToken = await admin.auth().verifyIdToken(token);
    const user = await Users.findOne({ 
      $or: [
        { firebaseUid: decodedToken.uid }, 
        { email: decodedToken.email }
      ]
    }).select('isAdmin');

    return res.status(200).json({
      successful: true,
      isAdmin: user ? user.isAdmin : false,
    });

  } catch (error) {
    return res.status(401).json({
      successful: false,
      msg: 'Invalid or expired token',
    });
  }
}

module.exports = {
  verifyAdmin,
  verifyUser,
  authorizingUser,
  defineRole,
};
