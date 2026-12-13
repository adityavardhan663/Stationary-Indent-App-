import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
  Alert
} from 'react-native';
import { useRouter } from 'expo-router';
import client from '../src/api/client';
import { getSecureToken } from '../src/auth/storage';
import { clearSession, saveAuthenticatedSession } from '../src/auth/session';
import { colors, radii, spacing, typography, layout } from '../src/theme';
import Card from '../src/components/Card';
import PrimaryButton from '../src/components/PrimaryButton';
import { triggerHaptic } from '../src/utils/haptics';

function getStrengthSummary(pw) {
  if (!pw) return { label: 'At least 8 characters recommended', color: colors.textDim, score: 0 };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;

  if (pw.length < 8) {
    return { label: 'Too short — minimum 8 characters required', color: colors.dangerLight, score };
  }
  if (score <= 2) {
    return { label: 'Fair — add numbers or symbols to strengthen', color: colors.warningLight, score };
  }
  if (score === 3) {
    return { label: 'Good password strength', color: colors.infoLight, score };
  }
  return { label: 'Strong password', color: colors.successLight, score };
}

export default function ChangePasswordScreen() {
  const router = useRouter();
  const [forcedMode, setForcedMode] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const stored = await getSecureToken('userProfile');
        if (stored && mounted) {
          const parsed = JSON.parse(stored);
          setForcedMode(Boolean(parsed?.mustChangePassword));
        }
      } catch (e) {}
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const strength = getStrengthSummary(newPassword);

  const handleSubmit = async () => {
    setErrorMessage('');

    if (!currentPassword || !newPassword || !confirmPassword) {
      setErrorMessage('Please fill in your current, new, and confirmation passwords.');
      return;
    }

    if (newPassword.length < 8) {
      setErrorMessage('New password must be at least 8 characters long.');
      return;
    }

    if (newPassword === currentPassword) {
      setErrorMessage('New password must be different from your current password.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage('New password and confirmation password do not match.');
      return;
    }

    setLoading(true);
    try {
      await client.post('/auth/change-password', {
        oldPassword: currentPassword,
        newPassword
      });

      // Update userProfile flag locally; never store passwords
      try {
        const stored = await getSecureToken('userProfile');
        if (stored) {
          const profile = JSON.parse(stored);
          profile.mustChangePassword = false;
          await saveAuthenticatedSession(null, profile);
        }
      } catch (e) {}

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
              if (forcedMode) {
                router.replace('/(tabs)');
              } else {
                router.back();
              }
            }
          }
        ]
      );
    } catch (err) {
      setErrorMessage(
        err.response?.data?.message || 'Could not update password. Please verify your current password.'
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
              ? 'Your administrator created this account with a temporary password. You must set a new password before continuing.'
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
              />
              <TouchableOpacity
                style={styles.toggleBtn}
                onPress={() => setShowCurrent(!showCurrent)}>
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
                placeholder="Minimum 8 characters"
                placeholderTextColor={colors.textDim}
                secureTextEntry={!showNew}
                autoCapitalize="none"
              />
              <TouchableOpacity
                style={styles.toggleBtn}
                onPress={() => setShowNew(!showNew)}>
                <Text style={styles.toggleText}>{showNew ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>
            <Text style={[styles.strengthHint, { color: strength.color }]}>
              {strength.label}
            </Text>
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
              />
              <TouchableOpacity
                style={styles.toggleBtn}
                onPress={() => setShowConfirm(!showConfirm)}>
                <Text style={styles.toggleText}>{showConfirm ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
            </View>
            {confirmPassword.length > 0 && (
              <Text
                style={[
                  styles.strengthHint,
                  {
                    color:
                      confirmPassword === newPassword
                        ? colors.successLight
                        : colors.dangerLight
                  }
                ]}>
                {confirmPassword === newPassword ? '✓ Passwords match' : '✕ Passwords do not match'}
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
              <Text style={styles.logoutLinkText}>Log Out & Switch Account</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.secondaryLink} onPress={() => router.back()} disabled={loading}>
              <Text style={styles.cancelLinkText}>Cancel & Return</Text>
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
  strengthHint: {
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
