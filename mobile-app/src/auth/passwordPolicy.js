export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

/**
 * Evaluates each backend password policy rule individually for live UI checklist feedback.
 */
export function getPasswordChecklist(
  password,
  { currentPassword = '', confirmPassword = '', forbidDemoPassword = false } = {}
) {
  const pw = typeof password === 'string' ? password : '';
  const notBlank = pw.length > 0 && pw.trim().length > 0;
  const minLength = pw.length >= MIN_PASSWORD_LENGTH;
  const maxLength = pw.length <= MAX_PASSWORD_LENGTH;
  const hasUpper = /[A-Z]/.test(pw);
  const hasLower = /[a-z]/.test(pw);
  const hasDigit = /[0-9]/.test(pw);
  const hasSpecial = /[^A-Za-z0-9\s]/.test(pw);
  const differsFromCurrent = currentPassword ? pw !== currentPassword : true;
  const notDemoPassword = forbidDemoPassword ? pw !== 'Password@123' : true;
  const matchesConfirm = confirmPassword.length > 0 ? pw === confirmPassword : false;

  return {
    notBlank,
    minLength,
    maxLength,
    hasUpper,
    hasLower,
    hasDigit,
    hasSpecial,
    differsFromCurrent,
    notDemoPassword,
    matchesConfirm
  };
}

/**
 * Validates a new password against the exact backend rules in backend/src/utils/passwordPolicy.js
 * and backend/src/controllers/auth.js.
 */
export function validatePasswordPolicy(
  password,
  { currentPassword = '', forbidDemoPassword = false } = {}
) {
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
      message: 'New password must include uppercase, lowercase, numeric, and special characters.'
    };
  }

  if (forbidDemoPassword && password === 'Password@123') {
    return {
      valid: false,
      message: 'New password cannot be the default demo password.'
    };
  }

  if (typeof currentPassword === 'string' && currentPassword.length > 0 && password === currentPassword) {
    return {
      valid: false,
      message: 'New password must be different from your current password.'
    };
  }

  return { valid: true };
}
