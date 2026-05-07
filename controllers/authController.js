const Users = require('../models/Users');

async function syncUser(req, res) {
  try {
    // req.user is populated by the authorizingUser middleware using the Firebase token
    if (!req.user || !req.user.uid) {
      return res.status(401).json({ successful: false, msg: "Unauthorized" });
    }

    const { uid, email, name, picture } = req.user;

    // Check if user exists by firebaseUid
    let user = await Users.findOne({ firebaseUid: uid });
    
    // Fallback mapping: If user doesn't have firebaseUid but matches by email
    if (!user && email) {
      const normalizedEmail = email.toLowerCase().trim();
      const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      user = await Users.findOne({ email: { $regex: new RegExp(`^${escapedEmail}$`, 'i') } });
      
      if (user) {
        // Link the existing user with the firebaseUid
        user.firebaseUid = uid;
        await user.save();
      }
    }

    if (!user) {
      // Create new user if they don't exist
      user = new Users({
        firebaseUid: uid,
        email: email ? email.toLowerCase().trim() : '',
        name: name || email?.split('@')[0] || 'User',
      });
      await user.save();
    }

    return res.status(200).json({
      successful: true,
      msg: 'User synced successfully',
      data: user,
    });
  } catch (error) {
    console.error("syncUser error:", error);
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

function logout(req, res) {
  // With Firebase Auth, the token is managed by the client.
  // The backend just sends a success response.
  return res.status(200).json({
    successful: true,
    msg: 'logged out',
  });
}

async function getCurrentUser(req, res) {
  try {
    // req.userId is set by the authorizingUser middleware
    if (!req.userId) {
      return res.status(401).json({
        successful: false,
        msg: 'Unauthorized',
      });
    }

    const user = await Users.findById(req.userId).select('-pwd');
    if (!user) {
      return res.status(404).json({
        successful: false,
        msg: 'User not found',
      });
    }

    return res.status(200).json({
      successful: true,
      data: user,
    });
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

module.exports = {
  syncUser,
  logout,
  getCurrentUser,
}
