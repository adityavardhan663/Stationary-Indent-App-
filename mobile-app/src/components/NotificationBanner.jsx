import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { colors, radii, spacing, typography } from '../theme';

export default function NotificationBanner({ visible, message, onPress, onDismiss }) {
  if (!visible) return null;

  return (
    <View style={styles.wrapper}>
      <TouchableOpacity
        style={styles.banner}
        onPress={onPress}
        activeOpacity={0.85}
        accessibilityRole="button">
        <Text style={styles.icon}>🔔</Text>
        <View style={styles.textCol}>
          <Text style={styles.title}>New Notification</Text>
          <Text style={styles.message} numberOfLines={1}>
            {message || 'You have a new requisition update. Tap to view.'}
          </Text>
        </View>
        <TouchableOpacity
          onPress={(e) => {
            e.stopPropagation?.();
            onDismiss?.();
          }}
          style={styles.closeBtn}
          accessibilityLabel="Dismiss notification banner">
          <Text style={styles.closeText}>✕</Text>
        </TouchableOpacity>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
    backgroundColor: colors.background
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primarySubtle,
    borderWidth: 1,
    borderColor: colors.borderFocus,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm
  },
  icon: {
    fontSize: 18,
    marginRight: spacing.sm
  },
  textCol: {
    flex: 1
  },
  title: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.4
  },
  message: {
    color: colors.textPrimary,
    fontSize: typography.sm,
    marginTop: 1
  },
  closeBtn: {
    padding: spacing.xs,
    marginLeft: spacing.sm
  },
  closeText: {
    color: colors.textMuted,
    fontSize: typography.sm,
    fontWeight: '700'
  }
});
