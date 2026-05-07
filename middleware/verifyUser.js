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

    if (user) {
      req.userId = user._id;
      // also assign isAdmin logic if needed
      req.isAdmin = user.isAdmin;
    }

    next();
  } catch (error) {
    console.error('authorizingUser - Error:', error.message);
    return res.status(401).json({
      successful: false,
      msg: 'invalid or expired token',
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
    return res.status(500).json({
      successful: false,
      msg: error.message,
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
