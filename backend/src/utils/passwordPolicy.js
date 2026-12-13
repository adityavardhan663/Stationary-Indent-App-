const crypto = require('node:crypto');

const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 128;

const UPPER_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER_CHARS = 'abcdefghijkmnopqrstuvwxyz';
const DIGIT_CHARS = '23456789';
const SPECIAL_CHARS = '@#$%&*!?';
const ALL_TEMP_CHARS = UPPER_CHARS + LOWER_CHARS + DIGIT_CHARS + SPECIAL_CHARS;

function generateTemporaryPassword(length = 16) {
  const targetLen = Math.max(MIN_PASSWORD_LENGTH, Math.min(length, MAX_PASSWORD_LENGTH));
  const chars = [
    UPPER_CHARS[crypto.randomInt(0, UPPER_CHARS.length)],
    LOWER_CHARS[crypto.randomInt(0, LOWER_CHARS.length)],
    DIGIT_CHARS[crypto.randomInt(0, DIGIT_CHARS.length)],
    SPECIAL_CHARS[crypto.randomInt(0, SPECIAL_CHARS.length)]
  ];

  while (chars.length < targetLen) {
    chars.push(ALL_TEMP_CHARS[crypto.randomInt(0, ALL_TEMP_CHARS.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  const candidate = chars.join('');
  if (candidate === 'Password@123' || !validatePasswordPolicy(candidate, { forbidDemoPassword: true }).valid) {
    return generateTemporaryPassword(targetLen);
  }
  return candidate;
}

function validatePasswordPolicy(password, { forbidDemoPassword = false } = {}) {
  if (typeof password !== 'string' || password.length === 0 || password.trim().length === 0) {
    return {
      valid: false,
      message: 'New password is required and cannot be blank.'
    };
  }

  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      message: `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
    };
  }

  if (password.length > MAX_PASSWORD_LENGTH) {
    return {
      valid: false,
      message: `New password must be ${MAX_PASSWORD_LENGTH} characters or fewer.`
    };
  }

  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9\s]/.test(password);

  if (!hasUpper || !hasLower || !hasDigit || !hasSpecial) {
    return {
      valid: false,
      message:
        'New password must include uppercase, lowercase, numeric, and special characters.'
    };
  }

  if (forbidDemoPassword && password === 'Password@123') {
    return {
      valid: false,
      message: 'New password cannot be the default demo password.'
    };
  }

  return { valid: true };
}

function isMustChangePasswordEnforced() {
  return process.env.ENFORCE_MUST_CHANGE_PASSWORD === 'true';
}

function normalizeUrlPath(originalUrl = '') {
  const pathOnly = String(originalUrl).split('?')[0];
  if (pathOnly.length > 1 && pathOnly.endsWith('/')) {
    return pathOnly.slice(0, -1);
  }
  return pathOnly;
}

const ENFORCEMENT_ALLOWED_ENDPOINTS = new Set([
  'GET /api/me',
  'GET /api/auth/me',
  'POST /api/change-password',
  'POST /api/auth/change-password',
  'POST /api/logout',
  'POST /api/auth/logout'
]);

function isAllowedDuringPasswordChangeEnforcement(method, originalUrl) {
  const upperMethod = String(method || '').toUpperCase();
  const normalizedPath = normalizeUrlPath(originalUrl);
  return ENFORCEMENT_ALLOWED_ENDPOINTS.has(`${upperMethod} ${normalizedPath}`);
}

module.exports = {
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  validatePasswordPolicy,
  generateTemporaryPassword,
  isMustChangePasswordEnforced,
  isAllowedDuringPasswordChangeEnforcement
};
