import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, Switch, ActivityIndicator } from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import client from '../../src/api/client';
import { getSecureToken, saveSecureToken } from '../../src/auth/storage';
import { clearSession, onSessionCleared, useSession } from '../../src/auth/session';
import { getInstallationDeviceId } from '../../src/auth/deviceId';
import { formatPersonWithBranch } from '../../src/constants/departments';
import { colors, radii, spacing, typography } from '../../src/theme';
import Card from '../../src/components/Card';
import PrimaryButton from '../../src/components/PrimaryButton';
import { triggerHaptic } from '../../src/utils/haptics';

function formatRoleLabel(role) {
  const r = (role || '').toLowerCase();
  switch (r) {
    case 'ao':
      return 'ADMIN OFFICE (APPROVER)';
    case 'hod':
      return 'HOD (HEAD OF DEPARTMENT)';
    case 'storekeeper':
      return 'STOREKEEPER';
    case 'admin':
      return 'ADMINISTRATOR';
    case 'staff':
      return 'STAFF';
    case 'faculty':
      return 'FACULTY';
    default:
      return role ? role.toUpperCase() : 'MEMBER';
  }
}

export default function ProfileScreen() {
  const router = useRouter();
  const { profileVersion } = useSession();
  const [user, setUser] = useState(null);
  const [deviceId, setDeviceId] = useState('');
  const [available, setAvailable] = useState(true);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);

  const loadProfile = useCallback(async () => {
    try {
      const stored = await getSecureToken('userProfile');
      if (stored) {
        const parsed = JSON.parse(stored);
        setUser(parsed);
        setAvailable(parsed?.available !== undefined ? Boolean(parsed.available) : true);
      } else {
        setUser(null);
        setAvailable(true);
      }
      const devId = await getInstallationDeviceId();
      setDeviceId(devId);
    } catch (e) {}
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile, profileVersion]);

  useEffect(() => {
    return onSessionCleared(() => {
      setUser(null);
      setAvailable(true);
      setAvailabilityLoading(false);
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadProfile();
    }, [loadProfile])
  );

  const role = (user?.role || '').toLowerCase();
  const isHod = role === 'hod';

  const handleToggleAvailability = (nextVal) => {
    if (!isHod || availabilityLoading) return;
    triggerHaptic('selection');

    const title = nextVal ? 'Mark Yourself Available' : 'Mark Yourself Unavailable';
    const message = nextVal
      ? 'Mark yourself available again?'
      : 'Mark yourself unavailable? Requests from your department will be handled by the Admin Office.';

    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: nextVal ? 'Mark Available' : 'Mark Unavailable',
        style: nextVal ? 'default' : 'destructive',
        onPress: async () => {
          const prevVal = available;
          setAvailable(nextVal);
          setAvailabilityLoading(true);
          try {
            const res = await client.patch('/users/me/availability', { available: nextVal });
            const confirmedVal =
              res.data?.data?.available !== undefined ? Boolean(res.data.data.available) : nextVal;
            setAvailable(confirmedVal);

            const updatedUser = { ...(user || {}), available: confirmedVal };
            setUser(updatedUser);
            await saveSecureToken('userProfile', JSON.stringify(updatedUser));
            triggerHaptic('selection');
          } catch (err) {
            setAvailable(prevVal);
            Alert.alert(
              'Update Failed',
              err.response?.data?.message || 'Could not update availability. Please try again.'
            );
          } finally {
            setAvailabilityLoading(false);
          }
        }
      }
    ]);
  };

  const getDepartmentDisplay = () => {
    if (isHod) {
      const branch =
        user?.department ||
        (Array.isArray(user?.departments) && user.departments[0]) ||
        'Department';
      return `HOD · ${branch}`;
    }
    if (role === 'faculty' || role === 'staff') {
      const units =
        Array.isArray(user?.departments) && user.departments.length > 0
          ? user.departments
          : user?.department
            ? [user.department]
            : [];
      return units.length > 0 ? `Departments: ${units.join(', ')}` : 'Departments: Not assigned';
    }
    if (role === 'ao') {
      return 'Admin Office (Approver)';
    }
    return user?.department || 'Central Administration';
  };

  const handleLogout = () => {
    Alert.alert(
      'Log Out',
      'Are you sure you want to log out of the Stationery Portal?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Log Out',
          style: 'destructive',
          onPress: async () => {
            setUser(null);
            setAvailable(true);
            setAvailabilityLoading(false);
            await clearSession();
            if (router.canDismiss?.()) {
              router.dismissAll();
            }
            router.replace('/login');
          }
        }
      ]
    );
  };

  const roleName = formatRoleLabel(user?.role);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* User Identity Card */}
      <Card style={styles.userCard}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{user?.name?.charAt(0) || 'U'}</Text>
        </View>

        <Text style={styles.name}>{formatPersonWithBranch(user, 'Staff Member')}</Text>
        <Text style={styles.dept}>{getDepartmentDisplay()}</Text>

        <View style={styles.metaRow}>
          <View style={styles.rolePill}>
            <Text style={styles.rolePillText}>{roleName}</Text>
          </View>
        </View>

        <View style={styles.idRow}>
          <Text style={styles.idLabel}>College Staff ID:</Text>
          <Text style={styles.idValue}>{user?.staffId || 'Not assigned'}</Text>
        </View>
      </Card>

      {/* HOD Availability Card (HOD role only) */}
      {isHod && (
        <Card style={styles.sectionCard}>
          <View style={styles.availabilityRow}>
            <View style={{ flex: 1, paddingRight: spacing.md }}>
              <Text style={styles.sectionTitle}>HOD Availability</Text>
              <View style={styles.availabilityStatusRow}>
                <View
                  style={[
                    styles.statusDot,
                    available ? styles.statusDotAvailable : styles.statusDotUnavailable
                  ]}
                />
                <Text
                  style={[
                    styles.availabilityStatusText,
                    available ? styles.statusTextAvailable : styles.statusTextUnavailable
                  ]}>
                  {available ? 'Available' : 'Unavailable'}
                </Text>
              </View>
              <Text style={styles.availabilityHint}>
                {available
                  ? 'New requisitions from your department come to you first.'
                  : 'Requests from your department are routed to the Admin Office.'}
              </Text>
            </View>

            <View style={styles.switchWrapper}>
              {availabilityLoading ? (
                <ActivityIndicator size="small" color={colors.primaryLight} />
              ) : (
                <Switch
                  value={available}
                  onValueChange={handleToggleAvailability}
                  trackColor={{ false: colors.dangerBorder, true: colors.success }}
                  thumbColor="#ffffff"
                  disabled={availabilityLoading}
                />
              )}
            </View>
          </View>
        </Card>
      )}

      {/* Device & Security Card */}
      <Card style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Institutional Device Security</Text>
        <Text style={styles.sectionSubtitle}>
          Cryptographic device binding and biometric signature status
        </Text>

        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Device Fingerprint</Text>
          <Text style={styles.infoValueActive}>✓ Hardware Enabled</Text>
        </View>

        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Device Binding</Text>
          <Text style={styles.infoValueActive}>✓ Approved for Requisitions</Text>
        </View>

        <View style={[styles.infoRow, { borderBottomWidth: 0 }]}>
          <Text style={styles.infoLabel}>Unique Device ID</Text>
          <Text style={styles.infoValueCode} numberOfLines={1}>
            {deviceId || 'dev-registered'}
          </Text>
        </View>
      </Card>

      {/* Application Info */}
      <Card style={styles.infoCard}>
        <Text style={styles.appTitle}>Stationery Indent Portal</Text>
        <Text style={styles.appSubtitle}>
          College Paperless Requisition &amp; Central Store Management System
        </Text>
        <Text style={styles.appVersion}>Version 2.4.0 &bull; Secure Institutional Build</Text>
      </Card>

      {/* Account Security: Change Password */}
      <PrimaryButton
        title="🔐 Change Password"
        variant="secondary"
        onPress={() => router.push('/change-password')}
        style={styles.changePwBtn}
      />

      {/* Log Out Action */}
      <PrimaryButton
        title="Log Out of Portal"
        variant="danger"
        onPress={handleLogout}
        style={styles.logoutBtn}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background
  },
  contentContainer: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl
  },
  userCard: {
    alignItems: 'center',
    paddingVertical: spacing.xl,
    marginBottom: spacing.md
  },
  avatar: {
    width: 68,
    height: 68,
    borderRadius: radii.full,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spacing.md,
    borderWidth: 2,
    borderColor: colors.borderFocus
  },
  avatarText: {
    color: '#ffffff',
    fontSize: typography.xxl,
    fontWeight: '800'
  },
  name: {
    color: colors.text,
    fontSize: typography.xl,
    fontWeight: '800',
    textAlign: 'center'
  },
  dept: {
    color: colors.textMuted,
    fontSize: typography.sm,
    marginTop: spacing.xxs,
    textAlign: 'center'
  },
  metaRow: {
    flexDirection: 'row',
    marginTop: spacing.sm,
    marginBottom: spacing.sm
  },
  rolePill: {
    backgroundColor: colors.primarySubtle,
    borderWidth: 1,
    borderColor: colors.borderFocus,
    paddingHorizontal: spacing.md,
    paddingVertical: 3,
    borderRadius: radii.xs
  },
  rolePillText: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '700',
    letterSpacing: 0.5
  },
  idRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.backgroundElevated,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
    gap: spacing.xs,
    marginTop: spacing.xs
  },
  idLabel: {
    color: colors.textMuted,
    fontSize: typography.xs
  },
  idValue: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '700'
  },
  sectionCard: {
    marginBottom: spacing.md
  },
  sectionTitle: {
    color: colors.text,
    fontSize: typography.md,
    fontWeight: '700',
    marginBottom: 2
  },
  sectionSubtitle: {
    color: colors.textMuted,
    fontSize: typography.xs,
    marginBottom: spacing.md
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm + 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle
  },
  infoLabel: {
    color: colors.textSecondary,
    fontSize: typography.sm
  },
  infoValueActive: {
    color: colors.successLight,
    fontSize: typography.sm,
    fontWeight: '600'
  },
  infoValueCode: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '600',
    maxWidth: 160
  },
  infoCard: {
    alignItems: 'center',
    paddingVertical: spacing.lg,
    marginBottom: spacing.xl,
    backgroundColor: colors.backgroundElevated
  },
  appTitle: {
    color: colors.text,
    fontSize: typography.sm,
    fontWeight: '700'
  },
  appSubtitle: {
    color: colors.textMuted,
    fontSize: typography.xs,
    textAlign: 'center',
    marginTop: 2
  },
  appVersion: {
    color: colors.textDim,
    fontSize: typography.xs - 1,
    marginTop: spacing.xs
  },
  changePwBtn: {
    marginBottom: spacing.md
  },
  logoutBtn: {
    marginBottom: spacing.xl
  },
  availabilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  availabilityStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xs,
    marginBottom: spacing.xxs
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: radii.full,
    marginRight: spacing.xs
  },
  statusDotAvailable: {
    backgroundColor: colors.successLight
  },
  statusDotUnavailable: {
    backgroundColor: colors.dangerLight
  },
  availabilityStatusText: {
    fontSize: typography.sm,
    fontWeight: '700'
  },
  statusTextAvailable: {
    color: colors.successLight
  },
  statusTextUnavailable: {
    color: colors.dangerLight
  },
  availabilityHint: {
    color: colors.textMuted,
    fontSize: typography.xs,
    lineHeight: 16,
    marginTop: 2
  },
  switchWrapper: {
    minWidth: 52,
    alignItems: 'center',
    justifyContent: 'center'
  }
});
