import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { getSecureToken } from '../../src/auth/storage';
import { colors, radii, spacing, typography } from '../../src/theme';
import { NotificationProvider, useNotifications } from '../../src/context/NotificationContext';
import NotificationBanner from '../../src/components/NotificationBanner';

function HomeBellButton() {
  const router = useRouter();
  const { unreadCount } = useNotifications();

  return (
    <TouchableOpacity
      style={styles.bellBtn}
      onPress={() => router.push('/(tabs)/notifications')}
      activeOpacity={0.7}
      accessibilityLabel={`Notifications, ${unreadCount} unread`}>
      <Text style={styles.bellIcon}>🔔</Text>
      {unreadCount > 0 && (
        <View style={styles.bellBadge}>
          <Text style={styles.bellBadgeText}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

function TabsInner({ role }) {
  const router = useRouter();
  const { unreadCount, bannerVisible, bannerMessage, dismissBanner } = useNotifications();

  const canSeeApprovals = role === 'hod' || role === 'ao' || role === 'admin';
  const canSeeStoreTabs = role === 'storekeeper' || role === 'admin';
  const canSeeRequestTabs =
    role === 'faculty' || role === 'staff' || role === 'hod' || role === 'admin';

  const approvalsHeaderTitle =
    role === 'ao'
      ? 'Admin Office Approvals'
      : role === 'admin'
        ? 'Approvals Queue'
        : 'Department Approvals';

  return (
    <View style={styles.wrapper}>
      <NotificationBanner
        visible={bannerVisible}
        message={bannerMessage}
        onPress={() => {
          dismissBanner();
          router.push('/(tabs)/notifications');
        }}
        onDismiss={dismissBanner}
      />

      <Tabs
        screenOptions={{
          headerStyle: { backgroundColor: colors.backgroundElevated },
          headerTintColor: colors.text,
          tabBarStyle: {
            backgroundColor: colors.backgroundElevated,
            borderTopColor: colors.border
          },
          tabBarActiveTintColor: colors.primaryLight,
          tabBarInactiveTintColor: colors.textDim,
          tabBarLabelStyle: { fontSize: 10, fontWeight: '600' },
          tabBarItemStyle: { paddingHorizontal: 0 }
        }}>
        <Tabs.Screen
          name="index"
          options={{
            title: 'Home',
            headerTitle: 'Stationery Portal',
            headerRight: () => <HomeBellButton />,
            tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>🏠</Text>
          }}
        />
        <Tabs.Screen
          name="approvals"
          options={{
            title: 'Approvals',
            headerTitle: approvalsHeaderTitle,
            href: canSeeApprovals ? undefined : null,
            tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>✓</Text>
          }}
        />
        <Tabs.Screen
          name="issue-queue"
          options={{
            title: 'Issue Queue',
            headerTitle: 'Store Issue Queue',
            href: canSeeStoreTabs ? undefined : null,
            tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>📤</Text>
          }}
        />
        <Tabs.Screen
          name="inventory"
          options={{
            title: 'Inventory',
            headerTitle: 'Store Inventory',
            href: canSeeStoreTabs ? undefined : null,
            tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>📦</Text>
          }}
        />
        <Tabs.Screen
          name="new-request"
          options={{
            title: 'Requisition',
            headerTitle: 'Create Requisition',
            href: canSeeRequestTabs ? undefined : null,
            tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>✍️</Text>
          }}
        />
        <Tabs.Screen
          name="history"
          options={{
            title: 'My Indents',
            headerTitle: 'My Indents',
            href: canSeeRequestTabs ? undefined : null,
            tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>📋</Text>
          }}
        />
        <Tabs.Screen
          name="notifications"
          options={{
            title: 'Notifications',
            headerTitle: 'Notifications',
            tabBarBadge: unreadCount > 0 ? (unreadCount > 99 ? '99+' : unreadCount) : undefined,
            tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>🔔</Text>
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: 'Profile',
            headerTitle: 'Account Settings',
            tabBarIcon: ({ color }) => <Text style={[styles.tabIcon, { color }]}>👤</Text>
          }}
        />
      </Tabs>
    </View>
  );
}

export default function TabLayout() {
  const [ready, setReady] = useState(false);
  const [role, setRole] = useState(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const stored = await getSecureToken('userProfile');
        if (stored && mounted) {
          const u = JSON.parse(stored);
          setRole(u.role ? u.role.toLowerCase() : null);
        }
      } catch (e) {
      } finally {
        if (mounted) {
          setReady(true);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  if (!ready) {
    return <View style={{ flex: 1, backgroundColor: colors.background }} />;
  }

  return (
    <NotificationProvider>
      <TabsInner role={role} />
    </NotificationProvider>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    backgroundColor: colors.background
  },
  tabIcon: {
    fontSize: 15
  },
  bellBtn: {
    marginRight: spacing.lg,
    padding: spacing.xs,
    position: 'relative',
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center'
  },
  bellIcon: {
    fontSize: 20
  },
  bellBadge: {
    position: 'absolute',
    top: 2,
    right: 0,
    backgroundColor: colors.danger,
    borderRadius: radii.full,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.backgroundElevated
  },
  bellBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800'
  }
});
