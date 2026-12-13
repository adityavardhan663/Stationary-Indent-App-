export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

export function requiresPasswordChange(user) {
  return Boolean(user && user.mustChangePassword === true);
}

export function validateNewPasswordClient({ currentPassword, newPassword, confirmPassword }) {
  if (!currentPassword || !newPassword || !confirmPassword) {
    return { valid: false, error: 'All password fields are required.' };
  }
  if (typeof newPassword !== 'string' || newPassword.trim().length === 0) {
    return { valid: false, error: 'New password cannot be blank.' };
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.` };
  }
  if (newPassword.length > MAX_PASSWORD_LENGTH) {
    return { valid: false, error: `New password must be ${MAX_PASSWORD_LENGTH} characters or fewer.` };
  }
  if (
    !/[A-Z]/.test(newPassword) ||
    !/[a-z]/.test(newPassword) ||
    !/[0-9]/.test(newPassword) ||
    !/[^A-Za-z0-9\s]/.test(newPassword)
  ) {
    return {
      valid: false,
      error: 'New password must include uppercase, lowercase, numeric, and special characters.'
    };
  }
  if (newPassword === currentPassword) {
    return { valid: false, error: 'New password must be different from your current password.' };
  }
  if (newPassword !== confirmPassword) {
    return { valid: false, error: 'New password and confirmation password do not match.' };
  }
  return { valid: true };
}

export async function performLogout({
  token,
  fetchImpl = fetch,
  apiBase = '/api',
  inFlightRef = null,
  clearLocalSession
}) {
  if (inFlightRef?.current) {
    return false;
  }
  if (inFlightRef) {
    inFlightRef.current = true;
  }

  try {
    if (token && typeof fetchImpl === 'function') {
      try {
        await fetchImpl(`${apiBase}/auth/logout`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          }
        });
      } catch (_err) {
        // Always proceed with local logout even if backend/network is unavailable.
      }
    }
  } finally {
    if (typeof clearLocalSession === 'function') {
      clearLocalSession();
    }
    if (inFlightRef) {
      inFlightRef.current = false;
    }
  }

  return true;
}

export async function submitPasswordChange({
  currentPassword,
  newPassword,
  confirmPassword,
  token,
  fetchImpl = fetch,
  apiBase = '/api'
}) {
  const check = validateNewPasswordClient({ currentPassword, newPassword, confirmPassword });
  if (!check.valid) {
    return { ok: false, error: check.error };
  }
  if (!token) {
    return { ok: false, error: 'Missing active session token. Please sign in again.' };
  }

  const res = await fetchImpl(`${apiBase}/auth/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({
      oldPassword: currentPassword,
      newPassword
    })
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, status: res.status, error: json.message || 'Password change failed.' };
  }

  const nextToken = json.data?.token;
  const nextUser = json.data?.user;
  if (!nextToken || !nextUser) {
    return { ok: false, error: 'Password updated, but server did not return a replacement session.' };
  }

  return {
    ok: true,
    token: nextToken,
    user: { ...nextUser, mustChangePassword: Boolean(nextUser.mustChangePassword) }
  };
}

export function isMustChangePasswordResponse(status, body) {
  return status === 403 && body?.code === 'MUST_CHANGE_PASSWORD';
}

export function createTempPasswordNotice({ action, staffId, name, temporaryPassword }) {
  if (!temporaryPassword || typeof temporaryPassword !== 'string') {
    return null;
  }
  return {
    action: action || 'Temporary Password',
    staffId: staffId || '',
    name: name || '',
    temporaryPassword
  };
}
