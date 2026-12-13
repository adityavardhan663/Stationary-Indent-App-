const mongoose = require('mongoose');
const { ROLES } = require('../config/roles');

const deviceSchema = new mongoose.Schema({
  deviceId: { type: String, required: true },
  label: { type: String, default: 'Phone' },
  approved: { type: Boolean, default: false },
  registeredAt: { type: Date, default: Date.now }
}, { _id: false });

const userSchema = new mongoose.Schema({
  staffId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    uppercase: true
  },
  name: {
    type: String,
    required: true,
    trim: true
  },
  department: {
    type: String,
    trim: true,
    default: ''
  },
  departments: {
    type: [String],
    default: []
  },
  role: {
    type: String,
    required: true,
    enum: ROLES,
    default: 'faculty'
  },
  available: {
    type: Boolean,
    default: true
  },
  availabilityUpdatedAt: {
    type: Date
  },
  passwordHash: {
    type: String,
    required: true
  },
  mustChangePassword: {
    type: Boolean,
    default: false
  },
  tokenVersion: {
    type: Number,
    default: 0
  },
  passwordChangedAt: {
    type: Date
  },
  phone: {
    type: String,
    trim: true
  },
  email: {
    type: String,
    trim: true,
    lowercase: true
  },
  devices: [deviceSchema],
  active: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

userSchema.index(
  { department: 1 },
  {
    unique: true,
    partialFilterExpression: { role: 'hod', active: true }
  }
);

const User = mongoose.model('User', userSchema);
User.on('index', err => {
  if (err) {
    console.warn('[User Index Warning] Failed to build user index:', err.message);
  }
});

module.exports = User;
