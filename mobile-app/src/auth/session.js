import React, { createContext, useContext } from 'react';
import { deleteSecureToken, getSecureToken, saveSecureToken } from './storage';

const clearedListeners = new Set();
const authListeners = new Set();
const mustChangeListeners = new Set();

export function onSessionCleared(listener) {
  clearedListeners.add(listener);
  return () => {
    clearedListeners.delete(listener);
  };
}

export function onSessionAuthenticated(listener) {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function onMustChangePasswordRequired(listener) {
  mustChangeListeners.add(listener);
  return () => {
    mustChangeListeners.delete(listener);
  };
}

/**
 * Clears token, saved profile, and notifies all active providers/screens
 * to stop polling and wipe cached lists, notification state, and HOD availability.
 * Preserves per-install deviceId in storage.
 */
export async function clearSession() {
  try {
    await deleteSecureToken('authToken');
    await deleteSecureToken('userProfile');
  } catch (e) {
    // Ignore storage delete errors
  }

  clearedListeners.forEach((listener) => {
    try {
      listener();
    } catch (e) {}
  });
}

/**
 * Saves fresh token & profile and notifies RootLayout/tabs of a newly authenticated user.
 */
export async function saveAuthenticatedSession(token, user) {
  if (token) {
    await saveSecureToken('authToken', token);
  }
  if (user) {
    await saveSecureToken('userProfile', JSON.stringify(user));
  }
  authListeners.forEach((listener) => {
    try {
      listener(user);
    } catch (e) {}
  });
}

/**
 * Marks the current session as requiring a mandatory password change without clearing the token.
 */
export async function markMustChangePasswordRequired() {
  try {
    const stored = await getSecureToken('userProfile');
    if (stored) {
      const profile = JSON.parse(stored);
      if (profile && !profile.mustChangePassword) {
        profile.mustChangePassword = true;
        await saveSecureToken('userProfile', JSON.stringify(profile));
      }
    }
  } catch (e) {
    // Ignore storage update errors
  }

  mustChangeListeners.forEach((listener) => {
    try {
      listener();
    } catch (e) {}
  });
}

export const SessionContext = createContext({
  hasSession: false,
  mustChangePassword: false,
  serverUnreachable: false,
  retryingConnection: false,
  sessionEpoch: 0,
  profileVersion: 0,
  retryConnection: async () => {}
});

export function useSession() {
  return useContext(SessionContext);
}
