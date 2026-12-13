import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
  Alert,
  BackHandler
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import client from '../src/api/client';
import { getSecureToken, saveSecureToken } from '../src/auth/storage';
import {
  clearSession,
  saveAuthenticatedSession,
  useSession
} from '../src/auth/session';
import {
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  getPasswordChecklist,
  validatePasswordPolicy
} from '../src/auth/passwordPolicy';
import { colors, radii, spacing, typography, layout } from '../src/theme';
import Card from '../src/components/Card';
import PrimaryButton from '../src/components/PrimaryButton';
import { triggerHaptic } from '../src/utils/haptics';

function isValidJwtShape(token) {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  return parts.length === 3 && parts.every((part) => part.length > 0);
}

export default function ChangePasswordScreen() {
  const router = useRouter();
  const { mustChangePassword: sessionForced } = useSession();
  const [storedForced, setStoredForced] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const forcedMode = Boolean(sessionForced || storedForced);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const stored = await getSecureToken('userProfile');
        if (stored && mounted) {
          const parsed = JSON.parse(stored);
          setStoredForced(Boolean(parsed?.mustChangePassword));
        }
      } catch (e) {}
    })();
    return () => {
      mounted = false;
    };
  }, [sessionForced]);

  // Block hardware back button when password change is mandatory
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android' || !forcedMode) return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
      return () => sub.remove();
    }, [forcedMode])
  );

  const checklist = getPasswordChecklist(newPassword, {
    currentPassword,
    confirmPassword,
    forbidDemoPassword: forcedMode
  });

  const checklistItems = [
    {
      key: 'len',
      ok: checklist.minLength && checklist.maxLength,
      label: `${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters`
    },
    { key: 'upper', ok: checklist.hasUpper, label: 'At least 1 uppercase letter (A-Z)' },
    { key: 'lower', ok: checklist.hasLower, label: 'At least 1 lowercase letter (a-z)' },
    { key: 'digit', ok: checklist.hasDigit, label: 'At least 1 digit (0-9)' },
    {
      key: 'special',
      ok: checklist.hasSpecial,
      label: 'At least 1 special character (e.g. @ # $ ! %)'
    },
    { key: 'blank', ok: checklist.notBlank, label: 'Cannot be blank or spaces only' },
    {
      key: 'diff',
      ok: newPassword.length > 0 && checklist.differsFromCurrent,
      label: 'Different from your current password'
    }
  ];

  if (forcedMode) {
    checklistItems.push({
      key: 'demo',
      ok: newPassword.length > 0 && checklist.notDemoPassword,
      label: 'Cannot be the default demo password'
    });
  }

  const handleSubmit = async () => {
    setErrorMessage('');

    if (!currentPassword) {
      setErrorMessage('Current password is required.');
      return;
    }

    const policyResult = validatePasswordPolicy(newPassword, {
      currentPassword,
      forbidDemoPassword: forcedMode
    });
    if (!policyResult.valid) {
      setErrorMessage(policyResult.message);
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage('New password and confirmation password do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await client.post('/auth/change-password', {
        oldPassword: currentPassword,
        newPassword
      });

      const replacementToken = res.data?.data?.token;
      if (!isValidJwtShape(replacementToken)) {
        // Never keep the old token silently if replacement JWT is missing/invalid
        await clearSession();
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        Alert.alert(
          'Session Verification Failed',
          'Password change completed, but the server did not issue a valid replacement token. Please log in again.',
          [
            {
              text: 'Log In',
              onPress: () => {
                if (router.canDismiss?.()) {
                  router.dismissAll();
                }
                router.replace('/login');
              }
            }
          ]
        );
        return;
      }

      // Immediately store the replacement token so any subsequent call uses it
      await saveSecureToken('authToken', replacementToken.trim());

      let updatedProfile = res.data?.data?.user ? { ...res.data.data.user } : null;
      if (!updatedProfile) {
        try {
          const meRes = await client.get('/auth/me');
          updatedProfile = meRes.data?.data || meRes.data?.user || null;
        } catch (meErr) {}
      }

      if (!updatedProfile) {
        try {
          const stored = await getSecureToken('userProfile');
          if (stored) {
            updatedProfile = JSON.parse(stored);
          }
        } catch (e) {}
      }

      if (updatedProfile) {
        updatedProfile = {
          ...updatedProfile,
          id: updatedProfile.id || updatedProfile._id,
          mustChangePassword: false
        };
      } else {
        updatedProfile = { mustChangePassword: false };
      }

      await saveAuthenticatedSession(replacementToken.trim(), updatedProfile);
      setStoredForced(false);

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      triggerHaptic('selection');

      Alert.alert(
        'Password Updated',
        'Your password has been changed successfully.',
        [
          {
            text: 'Continue',
            onPress: () => {
              if (forcedMode || !router.canGoBack?.()) {
                router.replace('/(tabs)');
              } else {
                router.back();
              }
            }
          }
        ]
      );
    } catch (err) {
      const serverMsg = err.response?.data?.message;
      setErrorMessage(
        serverMsg ||
          'Could not update password. Please verify your current password and try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await clearSession();
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    if (router.canDismiss?.()) {
      router.dismissAll();
    }
    router.replace('/login');
  };

  return (
    <KeyboardAvoidingView
      style={styles.keyboardContainer}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={styles.scrollContainer}
        keyboardShouldPersistTaps="handled">
        <Card style={styles.card}>
          <View style={styles.iconCircle}>
            <Text style={styles.iconText}>🔐</Text>
          </View>

          <Text style={styles.title}>Change Password</Text>
          <Text style={styles.subtitle}>
            {forcedMode
              ? 'Your account requires a password update before you can access the portal.'
              : 'Update your account password to keep your portal access secure.'}
          </Text>

          {forcedMode && (
            <View style={styles.forcedBanner}>
              <Text style={styles.forcedBannerText}>
                ⚠️ Password update required to unlock the app.
              </Text>
            </View>
          )}

          {errorMessage ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>⚠️ {errorMessage}</Text>
            </View>
          ) : null}

          {/* Current Password */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Current Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                value={currentPassword}
                onChangeText={(v) => {
                  setCurrentPassword(v);
                  setErrorMessage('');
                }}
                placeholder="Enter current password"
                placeholderTextColor={colors.textDim}
                secureTextEntry={!showCurrent}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={styles.toggleBtn}
                onPress={() => setShowCurrent(!showCurrent)}
                accessibilityLabel={showCurrent ? 'Hide current password' : 'Show current password'}>
                <Text style={styles.toggleText}>{showCurrent ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* New Password */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>New Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                value={newPassword}
                onChangeText={(v) => {
                  setNewPassword(v);
                  setErrorMessage('');
                }}
                placeholder={`Minimum ${MIN_PASSWORD_LENGTH} characters`}
                placeholderTextColor={colors.textDim}
                secureTextEntry={!showNew}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={styles.toggleBtn}
                onPress={() => setShowNew(!showNew)}
                accessibilityLabel={showNew ? 'Hide new password' : 'Show new password'}>
                <Text style={styles.toggleText}>{showNew ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>

            {/* Live Policy Checklist */}
            <View style={styles.checklistBox}>
              <Text style={styles.checklistHeading}>Password Requirements</Text>
              {checklistItems.map((rule) => (
                <View key={rule.key} style={styles.checkRow}>
                  <Text
                    style={[
                      styles.checkMark,
                      rule.ok ? styles.checkMarkOk : styles.checkMarkPending
                    ]}>
                    {rule.ok ? '✓' : '○'}
                  </Text>
                  <Text
                    style={[
                      styles.checkLabel,
                      rule.ok ? styles.checkLabelOk : styles.checkLabelPending
                    ]}>
                    {rule.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          {/* Confirm New Password */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Confirm New Password</Text>
            <View style={styles.passwordRow}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                value={confirmPassword}
                onChangeText={(v) => {
                  setConfirmPassword(v);
                  setErrorMessage('');
                }}
                placeholder="Re-enter new password"
                placeholderTextColor={colors.textDim}
                secureTextEntry={!showConfirm}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={styles.toggleBtn}
                onPress={() => setShowConfirm(!showConfirm)}
                accessibilityLabel={showConfirm ? 'Hide confirm password' : 'Show confirm password'}>
                <Text style={styles.toggleText}>{showConfirm ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>
            {confirmPassword.length > 0 && (
              <Text
                style={[
                  styles.matchHint,
                  {
                    color: checklist.matchesConfirm ? colors.successLight : colors.dangerLight
                  }
                ]}>
                {checklist.matchesConfirm ? '✓ Passwords match' : '✕ Passwords do not match'}
              </Text>
            )}
          </View>

          <PrimaryButton
            title="Update Password"
            onPress={handleSubmit}
            loading={loading}
            style={styles.submitBtn}
          />

          {forcedMode ? (
            <TouchableOpacity style={styles.secondaryLink} onPress={handleLogout} disabled={loading}>
              <Text style={styles.logoutLinkText}>Log Out &amp; Switch Account</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.secondaryLink} onPress={() => router.back()} disabled={loading}>
              <Text style={styles.cancelLinkText}>Cancel &amp; Return</Text>
            </TouchableOpacity>
          )}
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  keyboardContainer: {
    flex: 1,
    backgroundColor: colors.background
  },
  scrollContainer: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing.xl
  },
  card: {
    padding: spacing.xxl,
    borderRadius: radii.xl
  },
  iconCircle: {
    width: 52,
    height: 52,
    borderRadius: radii.full,
    backgroundColor: colors.primarySubtle,
    borderWidth: 1,
    borderColor: colors.borderFocus,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md
  },
  iconText: {
    fontSize: 24
  },
  title: {
    color: colors.text,
    fontSize: typography.xl,
    fontWeight: '800',
    textAlign: 'center'
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: typography.sm,
    textAlign: 'center',
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
    lineHeight: 19
  },
  forcedBanner: {
    backgroundColor: colors.warningSubtle,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.sm,
    padding: spacing.md,
    marginBottom: spacing.lg
  },
  forcedBannerText: {
    color: colors.warningLight,
    fontSize: typography.xs,
    fontWeight: '700',
    textAlign: 'center'
  },
  errorBanner: {
    backgroundColor: colors.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
    borderRadius: radii.sm,
    padding: spacing.md,
    marginBottom: spacing.lg
  },
  errorText: {
    color: colors.dangerLight,
    fontSize: typography.sm
  },
  inputGroup: {
    marginBottom: spacing.md
  },
  label: {
    color: colors.textSecondary,
    fontSize: typography.sm,
    fontWeight: '600',
    marginBottom: spacing.xs
  },
  passwordRow: {
    position: 'relative',
    justifyContent: 'center'
  },
  input: {
    backgroundColor: colors.backgroundElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    color: colors.text,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    fontSize: typography.md,
    minHeight: layout.minTouchTarget
  },
  passwordInput: {
    paddingRight: 64
  },
  toggleBtn: {
    position: 'absolute',
    right: spacing.md,
    height: layout.minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm
  },
  toggleText: {
    color: colors.primaryLight,
    fontSize: typography.sm,
    fontWeight: '700'
  },
  checklistBox: {
    marginTop: spacing.sm,
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  checklistHeading: {
    color: colors.textMuted,
    fontSize: typography.xs,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: spacing.xs
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2
  },
  checkMark: {
    width: 18,
    fontSize: typography.xs,
    fontWeight: '800'
  },
  checkMarkOk: {
    color: colors.successLight
  },
  checkMarkPending: {
    color: colors.textDim
  },
  checkLabel: {
    flex: 1,
    fontSize: typography.xs
  },
  checkLabelOk: {
    color: colors.successLight,
    fontWeight: '600'
  },
  checkLabelPending: {
    color: colors.textMuted
  },
  matchHint: {
    fontSize: typography.xs,
    marginTop: spacing.xs,
    fontWeight: '600'
  },
  submitBtn: {
    marginTop: spacing.md
  },
  secondaryLink: {
    marginTop: spacing.lg,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cancelLinkText: {
    color: colors.textMuted,
    fontSize: typography.sm,
    fontWeight: '600'
  },
  logoutLinkText: {
    color: colors.dangerLight,
    fontSize: typography.sm,
    fontWeight: '600'
  }
});
