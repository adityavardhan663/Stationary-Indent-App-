import React, { useEffect, useState } from 'react';
import { Stack, useRouter, useSegments } from 'expo-router';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { getSecureToken } from '../src/auth/storage';
import { colors } from '../src/theme';

const ALLOWED_ROLES = ['staff', 'faculty', 'hod', 'ao', 'storekeeper', 'admin'];

export default function RootLayout() {
  const [loading, setLoading] = useState(true);
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    let isMounted = true;

    async function checkAuth() {
      try {
        const token = await getSecureToken('authToken');
        const userProfileStr = await getSecureToken('userProfile');
        if (!isMounted) return;

        let userRole = null;
        let mustChangePassword = false;
        if (userProfileStr) {
          try {
            const parsed = JSON.parse(userProfileStr);
            userRole = parsed?.role?.toLowerCase();
            mustChangePassword = Boolean(parsed?.mustChangePassword);
          } catch (e) {}
        }

        const inAuthGroup = segments[0] === 'login';
        const inChangePassword = segments[0] === 'change-password';

        if (!token || (userRole && !ALLOWED_ROLES.includes(userRole))) {
          if (!inAuthGroup) {
            router.replace('/login');
          }
        } else if (mustChangePassword) {
          if (!inChangePassword) {
            router.replace('/change-password');
          }
        } else if (inAuthGroup) {
          router.replace('/(tabs)');
        }
      } catch (err) {
        if (!isMounted) return;
        if (segments[0] !== 'login') {
          router.replace('/login');
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    checkAuth();

    return () => {
      isMounted = false;
    };
  }, [segments]);

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.primaryLight} />
      </View>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="login" />
      <Stack.Screen name="change-password" />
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
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center'
  }
});
