const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { isConnected } = require('../config/db');
const User = require('../models/User');
const { mem } = require('../services/store');
const { logAction } = require('../services/auditService');
const { notifyHodAvailabilityChanged } = require('../services/notificationService');
const { isValidRole } = require('../config/roles');
const { normalizeUserPlacement } = require('../utils/userPlacement');
const { validatePasswordPolicy, generateTemporaryPassword } = require('../utils/passwordPolicy');

async function hasActiveHodConflict(department, excludeUserId = null) {
  if (!department) return false;
  if (isConnected()) {
    const query = { role: 'hod', active: true, department };
    if (excludeUserId) {
      query._id = { $ne: excludeUserId };
    }
    const found = await User.findOne(query).select('_id');
    return Boolean(found);
  }
  return mem.users.some(
    u =>
      u.role === 'hod' &&
      u.active === true &&
      u.department === department &&
      (!excludeUserId || String(u._id) !== String(excludeUserId))
  );
}

exports.getUsers = async (req, res, next) => {
  try {
    let users = [];
    if (isConnected()) {
      users = await User.find().select('-passwordHash -tokenVersion').sort({ name: 1 });
    } else {
      users = mem.users.map(({ passwordHash, tokenVersion, temporaryPassword, ...u }) => u);
    }
    res.json({ data: users });
  } catch (err) {
    next(err);
  }
};

exports.createUser = async (req, res, next) => {
  try {
    const { staffId, name, department, departments, role, email, phone, tempPassword } = req.body;
    if (!staffId || typeof staffId !== 'string' || !staffId.trim() || !name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ message: 'Staff ID and Name are required' });
    }

    const targetRole = role === undefined ? 'faculty' : role;
    const placement = normalizeUserPlacement({ role: targetRole, department, departments });
    if (placement.error) {
      return res.status(400).json({ message: placement.error });
    }

    const cleanStaffId = staffId.trim().toUpperCase();

    if (targetRole === 'hod') {
      const conflict = await hasActiveHodConflict(placement.department);
      if (conflict) {
        return res.status(409).json({
          message: `An active Head of Department already exists for ${placement.department}.`
        });
      }
    }

    let plainTempPassword;
    if (tempPassword !== undefined) {
      const policy = validatePasswordPolicy(tempPassword, { forbidDemoPassword: true });
      if (!policy.valid) {
        return res.status(400).json({ message: policy.message });
      }
      plainTempPassword = tempPassword;
    } else {
      plainTempPassword = generateTemporaryPassword(16);
    }

    const passwordHash = await bcrypt.hash(plainTempPassword, 10);

    let newUser = null;

    if (isConnected()) {
      const existing = await User.findOne({ staffId: cleanStaffId });
      if (existing) return res.status(400).json({ message: 'User with this Staff ID already exists' });

      try {
        newUser = await User.create({
          staffId: cleanStaffId,
          name: name.trim(),
          department: placement.department,
          departments: placement.departments,
          role: targetRole,
          available: true,
          email: email?.trim(),
          phone: phone?.trim(),
          passwordHash,
          mustChangePassword: true,
          tokenVersion: 0,
          devices: [],
          active: true
        });
      } catch (err) {
        if (err && err.code === 11000) {
          if (err.keyPattern?.department || (err.message && err.message.includes('department'))) {
            return res.status(409).json({
              message: `An active Head of Department already exists for ${placement.department}.`
            });
          }
          return res.status(400).json({ message: 'User with this Staff ID already exists' });
        }
        throw err;
      }
    } else {
      const existing = mem.users.find(u => u.staffId === cleanStaffId);
      if (existing) return res.status(400).json({ message: 'User with this Staff ID already exists' });

      newUser = {
        _id: 'u' + Date.now() + Math.random().toString(36).slice(2, 5),
        staffId: cleanStaffId,
        name: name.trim(),
        department: placement.department,
        departments: placement.departments,
        role: targetRole,
        available: true,
        email: email?.trim(),
        phone: phone?.trim(),
        passwordHash,
        mustChangePassword: true,
        tokenVersion: 0,
        devices: [],
        active: true,
        createdAt: new Date(),
        updatedAt: new Date()
      };
      mem.users.push(newUser);
    }

    await logAction({
      actorId: req.user._id,
      action: 'USER_CREATED',
      details: {
        staffId: cleanStaffId,
        role: newUser.role,
        department: newUser.department,
        departments: newUser.departments
      },
      req
    });

    const { passwordHash: _, tokenVersion: _tv, ...safeUser } = isConnected() ? newUser.toObject() : newUser;
    res.status(201).json({
      data: {
        ...safeUser,
        temporaryPassword: plainTempPassword
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.updateUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    const body = req.body || {};

    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }

    let existing = null;
    if (isConnected()) {
      existing = await User.findById(id);
    } else {
      existing = mem.users.find(u => u._id === id);
    }

    if (!existing) return res.status(404).json({ message: 'User not found' });

    const hasOwn = key => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;

    if (hasOwn('role') && !isValidRole(body.role)) {
      return res.status(400).json({ message: 'Invalid role.' });
    }

    if (hasOwn('active') && typeof body.active !== 'boolean') {
      return res.status(400).json({ message: 'active must be a boolean' });
    }

    const nextRole = hasOwn('role') ? body.role : existing.role;
    const nextActive = hasOwn('active') ? body.active : existing.active;

    const hasRole = hasOwn('role');
    const hasDept = hasOwn('department');
    const hasDepts = hasOwn('departments');

    let placement = null;
    if (hasRole || hasDept || hasDepts) {
      placement = normalizeUserPlacement({
        role: nextRole,
        department: hasDept ? body.department : existing.department,
        departments: hasDepts ? body.departments : (hasDept ? undefined : existing.departments)
      });
      if (placement.error) {
        return res.status(400).json({ message: placement.error });
      }
    }

    const targetDept = placement ? placement.department : existing.department;

    if (nextRole === 'hod' && nextActive === true) {
      const conflict = await hasActiveHodConflict(targetDept, existing._id);
      if (conflict) {
        return res.status(409).json({
          message: `An active Head of Department already exists for ${targetDept}.`
        });
      }
    }

    const updates = {};
    if (hasOwn('name')) updates.name = typeof body.name === 'string' ? body.name.trim() : body.name;
    if (hasOwn('email')) updates.email = typeof body.email === 'string' ? body.email.trim() : body.email;
    if (hasOwn('phone')) updates.phone = typeof body.phone === 'string' ? body.phone.trim() : body.phone;
    if (hasOwn('active')) updates.active = body.active;
    if (hasOwn('role')) updates.role = body.role;
    if (placement) {
      updates.department = placement.department;
      updates.departments = placement.departments;
    }

    let user = null;
    if (isConnected()) {
      try {
        user = await User.findByIdAndUpdate(
          id,
          { $set: updates },
          { new: true, runValidators: true }
        ).select('-passwordHash -tokenVersion');
      } catch (err) {
        if (err && err.code === 11000) {
          return res.status(409).json({
            message: `An active Head of Department already exists for ${targetDept}.`
          });
        }
        if (err && err.name === 'ValidationError') {
          return res.status(400).json({ message: err.message });
        }
        throw err;
      }
    } else {
      const idx = mem.users.findIndex(u => u._id === id);
      if (idx !== -1) {
        mem.users[idx] = { ...mem.users[idx], ...updates, updatedAt: new Date() };
        const { passwordHash, tokenVersion, temporaryPassword, ...safe } = mem.users[idx];
        user = safe;
      }
    }

    if (!user) return res.status(404).json({ message: 'User not found' });

    await logAction({
      actorId: req.user._id,
      action: 'USER_UPDATED',
      details: { targetUserId: id },
      req
    });

    res.json({ data: user });
  } catch (err) {
    next(err);
  }
};

exports.approveDevice = async (req, res, next) => {
  try {
    const { id, deviceId } = req.params;
    const { approved } = req.body || {};

    const cleanUserId = id ? String(id).trim() : '';
    const cleanDeviceId = deviceId ? String(deviceId).trim() : '';

    if (!cleanUserId || (isConnected() && !mongoose.Types.ObjectId.isValid(cleanUserId))) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }

    if (!cleanDeviceId) {
      return res.status(400).json({ message: 'Valid deviceId is required' });
    }

    if (approved !== undefined && typeof approved !== 'boolean') {
      return res.status(400).json({ message: 'approved must be a boolean' });
    }

    const nextApproved = approved === undefined ? true : approved;

    let user = null;
    if (isConnected()) {
      user = await User.findById(cleanUserId);
    } else {
      user = mem.users.find(u => u._id === cleanUserId);
    }

    if (!user) return res.status(404).json({ message: 'User not found' });

    const device = Array.isArray(user.devices)
      ? user.devices.find(d => d.deviceId === cleanDeviceId)
      : null;
    if (!device) return res.status(404).json({ message: 'Device not found on user record' });

    device.approved = nextApproved;
    if (isConnected()) await user.save();

    await logAction({
      actorId: req.user._id,
      action: 'DEVICE_APPROVAL_CHANGE',
      details: { targetUserId: cleanUserId, deviceId: cleanDeviceId, approved: device.approved },
      req
    });

    res.json({
      data: {
        message: `Device ${device.approved ? 'approved' : 'revoked'}`,
        device: {
          deviceId: device.deviceId,
          label: device.label,
          approved: device.approved,
          registeredAt: device.registeredAt
        }
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.resetPassword = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { tempPassword } = req.body || {};

    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }

    let plainTempPassword;
    if (tempPassword !== undefined) {
      const policy = validatePasswordPolicy(tempPassword, { forbidDemoPassword: true });
      if (!policy.valid) {
        return res.status(400).json({ message: policy.message });
      }
      plainTempPassword = tempPassword;
    } else {
      plainTempPassword = generateTemporaryPassword(16);
    }

    const hash = await bcrypt.hash(plainTempPassword, 10);

    let user = null;
    if (isConnected()) {
      user = await User.findById(id);
    } else {
      user = mem.users.find(u => u._id === id);
    }

    if (!user) return res.status(404).json({ message: 'User not found' });

    user.passwordHash = hash;
    user.mustChangePassword = true;
    user.tokenVersion = (Number.isInteger(user.tokenVersion) ? user.tokenVersion : 0) + 1;

    if (isConnected()) await user.save();

    await logAction({
      actorId: req.user._id,
      action: 'PASSWORD_RESET_ADMIN',
      details: { targetUserId: id },
      req
    });

    res.json({
      data: {
        message: 'Temporary password generated and set successfully. Share it securely; it is shown only once.',
        temporaryPassword: plainTempPassword,
        mustChangePassword: true
      }
    });
  } catch (err) {
    next(err);
  }
};

async function applyHodAvailabilityChange({ targetUser, available, actorId, req }) {
  const currentAvailable = targetUser.available !== false;
  if (currentAvailable === available) {
    return {
      changed: false,
      available: currentAvailable,
      availabilityUpdatedAt: targetUser.availabilityUpdatedAt || null
    };
  }

  const now = new Date();
  targetUser.available = available;
  targetUser.availabilityUpdatedAt = now;

  if (isConnected()) {
    await User.findByIdAndUpdate(targetUser._id, {
      $set: { available, availabilityUpdatedAt: now }
    });
  }

  await logAction({
    actorId,
    action: 'HOD_AVAILABILITY_CHANGE',
    details: {
      targetUserId: targetUser._id,
      staffId: targetUser.staffId,
      department: targetUser.department,
      available
    },
    req
  });

  await notifyHodAvailabilityChanged({ hodUser: targetUser, available, actorId });

  return {
    changed: true,
    available,
    availabilityUpdatedAt: now
  };
}

exports.updateMyAvailability = async (req, res, next) => {
  try {
    const { available } = req.body || {};
    if (typeof available !== 'boolean') {
      return res.status(400).json({ message: 'available must be a boolean' });
    }

    let user = null;
    if (isConnected()) {
      user = await User.findById(req.user._id);
    } else {
      user = mem.users.find(u => u._id === req.user._id);
    }

    if (!user) return res.status(404).json({ message: 'User not found' });

    const result = await applyHodAvailabilityChange({
      targetUser: user,
      available,
      actorId: req.user._id,
      req
    });

    res.json({
      data: {
        available: result.available,
        availabilityUpdatedAt: result.availabilityUpdatedAt
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.updateUserAvailability = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { available } = req.body || {};

    if (typeof available !== 'boolean') {
      return res.status(400).json({ message: 'available must be a boolean' });
    }

    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid user ID format' });
    }

    let targetUser = null;
    if (isConnected()) {
      targetUser = await User.findById(id);
    } else {
      targetUser = mem.users.find(u => u._id === id);
    }

    if (!targetUser) return res.status(404).json({ message: 'User not found' });

    if (targetUser.role !== 'hod') {
      return res.status(400).json({ message: 'Availability can only be updated for HOD users.' });
    }

    const result = await applyHodAvailabilityChange({
      targetUser,
      available,
      actorId: req.user._id,
      req
    });

    res.json({
      data: {
        userId: targetUser._id,
        available: result.available,
        availabilityUpdatedAt: result.availabilityUpdatedAt
      }
    });
  } catch (err) {
    next(err);
  }
};
