
const jwt = require('jsonwebtoken');
const { isConnected } = require('../config/db');
const User = require('../models/User');
const { mem } = require('../services/store');
const {
  isMustChangePasswordEnforced,
  isAllowedDuringPasswordChangeEnforcement
} = require('../utils/passwordPolicy');

const protect = async (req, res, next) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({
      message: 'Authentication required. No token provided.'
    });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(500).json({
      message: 'Server authentication configuration error.'
    });
  }

  try {
    const decoded = jwt.verify(token, secret);
    let user = null;

    if (isConnected()) {
      // MongoDB mode: authenticate only against MongoDB.
      user = await User.findById(decoded.id).select('-passwordHash');
    } else if (process.env.NODE_ENV !== 'production') {
      // Development-only memory mode.
      const memUser = mem.users.find(
        u => u._id === decoded.id || u.staffId === decoded.staffId
      );
      if (memUser) {
        const { passwordHash: _ignored, ...safeMemUser } = memUser;
        user = safeMemUser;
      }
    }

    if (!user || !user.active) {
      return res.status(401).json({
        message: 'User account not found or deactivated.'
      });
    }

    const userTokenVersion = Number.isInteger(user.tokenVersion) ? user.tokenVersion : 0;
    const decodedTokenVersion = Number.isInteger(decoded.tokenVersion) ? decoded.tokenVersion : 0;
    if (decodedTokenVersion !== userTokenVersion) {
      return res.status(401).json({
        message: 'Session invalidated. Please sign in again.'
      });
    }

    req.user = user;

    if (
      isMustChangePasswordEnforced() &&
      req.user.mustChangePassword === true &&
      !isAllowedDuringPasswordChangeEnforcement(req.method, req.originalUrl)
    ) {
      return res.status(403).json({
        message: 'Password change required before accessing this resource.',
        code: 'MUST_CHANGE_PASSWORD'
      });
    }

    return next();

  } catch (err) {
    return res.status(401).json({
      message: 'Invalid or expired authorization token.'
    });
  }
};

module.exports = protect;
