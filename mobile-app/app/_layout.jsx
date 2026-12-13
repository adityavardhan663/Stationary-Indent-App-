import React, { useCallback, useEffect, useState } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import client from '../src/api/client';
import { getSecureToken, saveSecureToken } from '../src/auth/storage';
import {
  clearSession,
  onSessionCleared,
  onSessionAuthenticated,
  onMustChangePasswordRequired,
  SessionContext
} from '../src/auth/session';
import { colors, spacing, typography } from '../src/theme';

const ALLOWED_ROLES = ['staff', 'faculty', 'hod', 'ao', 'storekeeper', 'admin'];

export default function RootLayout() {
  const [authReady, setAuthReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [serverUnreachable, setServerUnreachable] = useState(false);
  const [retryingConnection, setRetryingConnection] = useState(false);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [profileVersion, setProfileVersion] = useState(0);

  const segments = useSegments();
  const router = useRouter();

  const validateSession = useCallback(async ({ isRetry = false } = {}) => {
    if (isRetry) {
      setRetryingConnection(true);
    }

    try {
      const token = await getSecureToken('authToken');
      if (!token) {
        await clearSession();
        setHasSession(false);
        setMustChangePassword(false);
        setServerUnreachable(false);
        return;
      }

      try {
        const res = await client.get('/auth/me');
        const rawUser = res.data?.data || res.data?.user;
        const freshUser = rawUser
          ? { ...rawUser, id: rawUser.id || rawUser._id }
          : null;
        const role = freshUser?.role?.toLowerCase();

        if (!freshUser || !ALLOWED_ROLES.includes(role) || freshUser.active === false) {
          await clearSession();
          setHasSession(false);
          setMustChangePassword(false);
          setServerUnreachable(false);
          return;
        }

        // Always refresh saved profile from server so admin updates take effect immediately
        await saveSecureToken('userProfile', JSON.stringify(freshUser));
        setHasSession(true);
        setMustChangePassword(Boolean(freshUser.mustChangePassword));
        setServerUnreachable(false);
        setProfileVersion((v) => v + 1);
      } catch (err) {
        const status = err.response?.status;
        const code = err.response?.data?.code;
        if (status === 403 && code === 'MUST_CHANGE_PASSWORD') {
          setHasSession(true);
          setMustChangePassword(true);
          setServerUnreachable(false);
          return;
        }
        if (status === 401 || status === 403 || status === 404) {
          // Invalid token or user no longer exists -> clear everything and go to login
          await clearSession();
          setHasSession(false);
          setMustChangePassword(false);
          setServerUnreachable(false);
          return;
        }

        // Network error / server unreachable: keep session and show banner + retry
        const cachedStr = await getSecureToken('userProfile');
        let cachedUser = null;
        if (cachedStr) {
          try {
            cachedUser = JSON.parse(cachedStr);
          } catch (e) {}
        }
        const cachedRole = cachedUser?.role?.toLowerCase();

        if (cachedUser && ALLOWED_ROLES.includes(cachedRole)) {
          setHasSession(true);
          setMustChangePassword(Boolean(cachedUser.mustChangePassword));
          setServerUnreachable(true);
        } else {
          await clearSession();
          setHasSession(false);
          setMustChangePassword(false);
          setServerUnreachable(false);
        }
      }
    } catch (err) {
      await clearSession();
      setHasSession(false);
      setMustChangePassword(false);
      setServerUnreachable(false);
    } finally {
      if (isRetry) {
        setRetryingConnection(false);
      }
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    validateSession({ isRetry: false });

    const unsubClear = onSessionCleared(() => {
      setHasSession(false);
      setMustChangePassword(false);
      setServerUnreachable(false);
      setSessionEpoch((e) => e + 1);
    });

    const unsubAuth = onSessionAuthenticated((user) => {
      setHasSession(true);
      setMustChangePassword(Boolean(user?.mustChangePassword));
      setServerUnreachable(false);
      setSessionEpoch((e) => e + 1);
      setProfileVersion((v) => v + 1);
    });

    const unsubMustChange = onMustChangePasswordRequired(() => {
      setHasSession(true);
      setMustChangePassword(true);
      setProfileVersion((v) => v + 1);
    });

    return () => {
      unsubClear();
      unsubAuth();
      unsubMustChange();
    };
  }, [validateSession]);

  useEffect(() => {
    if (!authReady) return;

    const currentTop = segments[0];
    if (!hasSession) {
      if (currentTop !== 'login') {
        if (router.canDismiss?.()) {
          router.dismissAll();
        }
        router.replace('/login');
      }
    } else if (mustChangePassword) {
      if (currentTop !== 'change-password') {
        if (router.canDismiss?.()) {
          router.dismissAll();
        }
        router.replace('/change-password');
      }
    } else if (currentTop === 'login') {
      router.replace('/(tabs)');
    }
  }, [authReady, hasSession, mustChangePassword, segments, router]);

  const retryConnection = useCallback(async () => {
    await validateSession({ isRetry: true });
  }, [validateSession]);

  if (!authReady) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.primaryLight} />
        <Text style={styles.loadingText}>Verifying session...</Text>
      </View>
    );
  }

  const initialRouteName = !hasSession
    ? 'login'
    : mustChangePassword
      ? 'change-password'
      : '(tabs)';

  return (
    <SessionContext.Provider
      value={{
        hasSession,
        mustChangePassword,
        serverUnreachable,
        retryingConnection,
        sessionEpoch,
        profileVersion,
        retryConnection
      }}>
      <Stack initialRouteName={initialRouteName} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="login" options={{ gestureEnabled: false }} />
        <Stack.Screen name="change-password" options={{ gestureEnabled: false }} />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="confirm"
          options={{
            presentation: 'modal',
            headerShown: true,
            title: 'Confirm Requisition',
            headerStyle: { backgroundColor: colors.backgroundElevated },
            headerTintColor: colors.text
          }}
        />
      </Stack>
    </SessionContext.Provider>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl
  },
  loadingText: {
    color: colors.textMuted,
    fontSize: typography.sm,
    marginTop: spacing.md,
    fontWeight: '600'
  }
});
