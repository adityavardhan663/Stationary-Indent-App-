const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { isConnected } = require('../config/db');
const User = require('../models/User');
const { mem } = require('../services/store');
const { logAction } = require('../services/auditService');
const { validatePasswordPolicy } = require('../utils/passwordPolicy');

function buildAuthUserPayload(user) {
  return {
    id: user._id,
    staffId: user.staffId,
    name: user.name,
    department: user.department ?? '',
    departments: Array.isArray(user.departments)
      ? user.departments
      : (user.department ? [user.department] : []),
    role: user.role,
    available: user.available !== false,
    mustChangePassword: Boolean(user.mustChangePassword),
    email: user.email,
    phone: user.phone,
    devices: user.devices || []
  };
}

function getJwtSecret() {
  return process.env.JWT_SECRET;
}

function signAuthToken(user, secret) {
  const tokenVersion = Number.isInteger(user.tokenVersion) ? user.tokenVersion : 0;
  return jwt.sign(
    {
      id: user._id,
      staffId: user.staffId,
      role: user.role,
      tokenVersion
    },
    secret,
    { expiresIn: '24h' }
  );
}

exports.login = async (req, res, next) => {
  try {
    const { staffId, password, deviceId } = req.body;
    if (!staffId || !password) {
      return res.status(400).json({ message: 'Staff ID and password are required' });
    }

    const cleanStaffId = String(staffId).trim().toUpperCase();
    let user = null;

    if (isConnected()) {
      user = await User.findOne({ staffId: cleanStaffId });
    } else if (process.env.NODE_ENV !== 'production') {
      user = mem.users.find(u => u.staffId === cleanStaffId);
    } else {
      return res.status(500).json({
        message: 'Database connection unavailable in production.'
      });
    }

    if (!user || !user.active) {
      await logAction({ action: 'LOGIN_FAIL', details: { staffId: cleanStaffId, reason: 'User not found or inactive' }, req });
      return res.status(401).json({ message: 'Invalid Staff ID or password' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      await logAction({ actorId: user._id, action: 'LOGIN_FAIL', details: { staffId: cleanStaffId, reason: 'Incorrect password' }, req });
      return res.status(401).json({ message: 'Invalid Staff ID or password' });
    }

    // Auto-record device if provided (defaults to unapproved; preserves existing approval)
    if (deviceId && typeof deviceId === 'string' && deviceId.trim()) {
      const cleanDeviceId = deviceId.trim();
      if (!Array.isArray(user.devices)) {
        user.devices = [];
      }
      const alreadyRegistered = user.devices.some(d => d.deviceId === cleanDeviceId);
      if (!alreadyRegistered) {
        const newDevice = {
          deviceId: cleanDeviceId,
          label: req.body.deviceLabel ? String(req.body.deviceLabel).trim() : 'Mobile Phone',
          approved: false,
          registeredAt: new Date()
        };
        user.devices.push(newDevice);

        if (isConnected()) {
          await User.findByIdAndUpdate(user._id, { devices: user.devices });
        }
      }
    }

    const secret = getJwtSecret();
    if (!secret) {
      return res.status(500).json({
        message: 'Server authentication configuration error.'
      });
    }

    const token = signAuthToken(user, secret);

    await logAction({ actorId: user._id, action: 'LOGIN_SUCCESS', details: { staffId: user.staffId, role: user.role }, req });

    res.json({
      data: {
        token,
        user: buildAuthUserPayload(user)
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.changePassword = async (req, res, next) => {
  try {
    const body = req.body || {};
    const currentPassword = body.oldPassword !== undefined ? body.oldPassword : body.currentPassword;
    const { newPassword } = body;

    if (
      typeof currentPassword !== 'string' ||
      currentPassword.length === 0 ||
      typeof newPassword !== 'string' ||
      newPassword.length === 0
    ) {
      return res.status(400).json({ message: 'Current password and new password are required' });
    }

    let user = null;
    if (isConnected()) {
      user = await User.findById(req.user._id);
    } else if (process.env.NODE_ENV !== 'production') {
      user = mem.users.find(u => u._id === req.user._id || u.staffId === req.user.staffId);
    } else {
      return res.status(500).json({ message: 'Database connection unavailable in production.' });
    }

    if (!user || !user.active) {
      return res.status(404).json({ message: 'User not found' });
    }

    const isCurrentMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isCurrentMatch) {
      return res.status(400).json({ message: 'Existing password does not match' });
    }

    const policyCheck = validatePasswordPolicy(newPassword, {
      forbidDemoPassword: Boolean(user.mustChangePassword)
    });
    if (!policyCheck.valid) {
      return res.status(400).json({ message: policyCheck.message });
    }

    const isSameAsCurrent = await bcrypt.compare(newPassword, user.passwordHash);
    if (isSameAsCurrent) {
      return res.status(400).json({ message: 'New password must be different from your current password.' });
    }

    const secret = getJwtSecret();
    if (!secret) {
      return res.status(500).json({
        message: 'Server authentication configuration error.'
      });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    user.passwordHash = newHash;
    user.mustChangePassword = false;
    user.passwordChangedAt = new Date();
    user.tokenVersion = (Number.isInteger(user.tokenVersion) ? user.tokenVersion : 0) + 1;

    if (isConnected()) {
      await user.save();
    }

    const newToken = signAuthToken(user, secret);

    await logAction({ actorId: user._id, action: 'PASSWORD_CHANGE', req });
    res.json({
      data: {
        message: 'Password changed successfully',
        token: newToken,
        user: buildAuthUserPayload(user)
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.logout = async (req, res, next) => {
  try {
    let user = null;
    if (isConnected()) {
      user = await User.findById(req.user._id);
    } else if (process.env.NODE_ENV !== 'production') {
      user = mem.users.find(u => u._id === req.user._id || u.staffId === req.user.staffId);
    } else {
      return res.status(500).json({ message: 'Database connection unavailable in production.' });
    }

    if (user) {
      user.tokenVersion = (Number.isInteger(user.tokenVersion) ? user.tokenVersion : 0) + 1;
      if (isConnected()) {
        await user.save();
      }
      await logAction({ actorId: user._id, action: 'LOGOUT', req });
    }

    res.json({ data: { message: 'Logged out successfully' } });
  } catch (err) {
    next(err);
  }
};

exports.getMe = async (req, res, next) => {
  try {
    let user = null;
    if (isConnected()) {
      user = await User.findById(req.user._id).select('-passwordHash');
    } else if (process.env.NODE_ENV !== 'production') {
      user = mem.users.find(u => u._id === req.user._id || u.staffId === req.user.staffId);
    } else {
      return res.status(500).json({ message: 'Database connection unavailable in production.' });
    }

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const userData = user.toObject ? user.toObject() : { ...user };
    delete userData.passwordHash;
    delete userData.tokenVersion;
    if (userData.department === undefined) userData.department = '';
    if (!Array.isArray(userData.departments)) {
      userData.departments = userData.department ? [userData.department] : [];
    }
    if (userData.available === undefined) userData.available = true;
    userData.mustChangePassword = Boolean(userData.mustChangePassword);

    res.json({ data: userData });
  } catch (err) {
    next(err);
  }
};

exports.registerDevice = async (req, res, next) => {
  try {
    const { deviceId, label } = req.body;
    if (!deviceId || typeof deviceId !== 'string' || !deviceId.trim()) {
      return res.status(400).json({ message: 'deviceId is required' });
    }

    const cleanDeviceId = String(deviceId).trim();

    let user = null;
    if (isConnected()) {
      user = await User.findById(req.user._id);
    } else if (process.env.NODE_ENV !== 'production') {
      user = mem.users.find(u => u._id === req.user._id || u.staffId === req.user.staffId);
    } else {
      return res.status(500).json({ message: 'Database connection unavailable in production.' });
    }

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (!Array.isArray(user.devices)) {
      user.devices = [];
    }

    const existing = user.devices.find(d => d.deviceId === cleanDeviceId);
    if (existing) {
      return res.json({ data: { message: 'Device already registered', device: existing } });
    }

    const newDevice = {
      deviceId: cleanDeviceId,
      label: label ? String(label).trim() : 'Mobile Phone',
      approved: false,
      registeredAt: new Date()
    };

    user.devices.push(newDevice);

    if (isConnected()) {
      await user.save();
    }

    await logAction({ actorId: user._id, action: 'DEVICE_REGISTERED', details: { deviceId: cleanDeviceId }, req });

    res.json({ data: { message: 'Device registered successfully', device: newDevice } });
  } catch (err) {
    next(err);
  }
};
