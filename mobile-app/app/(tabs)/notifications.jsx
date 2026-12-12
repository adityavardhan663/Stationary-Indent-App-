import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  Alert
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  resolveNotificationTarget,
  extractNotificationDepartment
} from '../../src/api/notifications';
import { getSecureToken } from '../../src/auth/storage';
import { onSessionCleared } from '../../src/auth/session';
import { useNotifications } from '../../src/context/NotificationContext';
import Card from '../../src/components/Card';
import DepartmentBadge from '../../src/components/DepartmentBadge';
import ScreenHeader from '../../src/components/ScreenHeader';
import EmptyState from '../../src/components/EmptyState';
import LoadingState from '../../src/components/LoadingState';
import ErrorState from '../../src/components/ErrorState';
import { colors, radii, spacing, typography, layout } from '../../src/theme';
import { triggerHaptic } from '../../src/utils/haptics';

function formatNotifTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
}

export default function NotificationsScreen() {
  const router = useRouter();
  const { refreshUnreadCount } = useNotifications();
  const [notifications, setNotifications] = useState([]);
  const [userRole, setUserRole] = useState('faculty');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState(null);

  const loadNotifications = useCallback(async () => {
    const token = await getSecureToken('authToken');
    if (!token) return;

    setError(null);
    try {
      const storedUser = await getSecureToken('userProfile');
      if (storedUser) {
        const parsed = JSON.parse(storedUser);
        setUserRole(parsed?.role ? parsed.role.toLowerCase() : 'faculty');
      }

      const list = await getNotifications();
      setNotifications(list);
      await refreshUnreadCount({ showBannerOnIncrease: false });
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load notifications.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [refreshUnreadCount]);

  useEffect(() => {
    loadNotifications();
    return onSessionCleared(() => {
      setNotifications([]);
      setUserRole('faculty');
      setError(null);
    });
  }, [loadNotifications]);

  useFocusEffect(
    useCallback(() => {
      loadNotifications();
    }, [loadNotifications])
  );

  const onRefresh = () => {
    setRefreshing(true);
    loadNotifications();
  };

  const unreadItems = notifications.filter((n) => !n.read && !n.isRead);

  const handleTapNotification = async (notif) => {
    triggerHaptic('selection');
    const isRead = Boolean(notif.read || notif.isRead);

    if (!isRead && notif._id) {
      // Optimistically mark read
      setNotifications((prev) =>
        prev.map((n) => (n._id === notif._id ? { ...n, read: true, isRead: true } : n))
      );
      try {
        await markNotificationRead(notif._id);
        refreshUnreadCount({ showBannerOnIncrease: false });
      } catch (e) {}
    }

    const target = resolveNotificationTarget(notif, userRole);
    router.push(target);
  };

  const handleMarkAllRead = async () => {
    if (unreadItems.length === 0 || markingAll) return;
    setMarkingAll(true);
    triggerHaptic('selection');
    try {
      await markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true, isRead: true })));
      await refreshUnreadCount({ showBannerOnIncrease: false });
    } catch (err) {
      Alert.alert('Error', err.response?.data?.message || 'Could not mark notifications as read.');
    } finally {
      setMarkingAll(false);
    }
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.container}>
        <LoadingState skeleton count={4} />
      </View>
    );
  }

  if (error && notifications.length === 0) {
    return (
      <View style={styles.container}>
        <ErrorState
          title="Could Not Load Notifications"
          message={error}
          onRetry={loadNotifications}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScreenHeader
        title="Notifications"
        subtitle={
          unreadItems.length > 0
            ? `${unreadItems.length} unread update${unreadItems.length > 1 ? 's' : ''}`
            : 'All caught up'
        }
        rightElement={
          unreadItems.length > 0 ? (
            <TouchableOpacity
              style={styles.markAllBtn}
              onPress={handleMarkAllRead}
              disabled={markingAll}
              activeOpacity={0.7}>
              <Text style={styles.markAllText}>
                {markingAll ? 'Marking...' : 'Mark all read'}
              </Text>
            </TouchableOpacity>
          ) : null
        }
      />

      <FlatList
        data={notifications}
        keyExtractor={(item, idx) => String(item._id || item.id || idx)}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primaryLight}
          />
        }
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={
          <EmptyState
            icon="🔔"
            title="No notifications yet"
            description="Updates about approvals, rejections, and store issue dispatches will appear here."
          />
        }
        renderItem={({ item }) => {
          const isRead = Boolean(item.read || item.isRead);
          const dept = extractNotificationDepartment(item);

          return (
            <Card
              style={[styles.card, !isRead && styles.cardUnread]}
              activeBorder={!isRead ? colors.borderFocus : null}
              onPress={() => handleTapNotification(item)}>
              <View style={styles.row}>
                <View style={styles.dotCol}>
                  <View style={[styles.dot, !isRead ? styles.dotUnread : styles.dotRead]} />
                </View>

                <View style={styles.contentCol}>
                  <View style={styles.titleRow}>
                    <Text style={[styles.title, !isRead && styles.titleUnread]} numberOfLines={2}>
                      {item.title || 'Requisition Update'}
                    </Text>
                    {!isRead && (
                      <View style={styles.newPill}>
                        <Text style={styles.newPillText}>NEW</Text>
                      </View>
                    )}
                  </View>

                  {dept ? <DepartmentBadge department={dept} style={styles.deptBadge} /> : null}

                  {item.message ? (
                    <Text style={styles.message}>{item.message}</Text>
                  ) : null}

                  <View style={styles.footerRow}>
                    <Text style={styles.timeText}>{formatNotifTime(item.createdAt)}</Text>
                    <Text style={styles.openHint}>Tap to view &rarr;</Text>
                  </View>
                </View>
              </View>
            </Card>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    padding: spacing.md
  },
  listContainer: {
    paddingBottom: spacing.xxxl
  },
  markAllBtn: {
    backgroundColor: colors.primarySubtle,
    borderWidth: 1,
    borderColor: colors.borderFocus,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.sm,
    minHeight: 36,
    justifyContent: 'center'
  },
  markAllText: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '700'
  },
  card: {
    padding: spacing.lg,
    marginBottom: spacing.sm
  },
  cardUnread: {
    backgroundColor: colors.cardHover
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start'
  },
  dotCol: {
    paddingTop: 5,
    marginRight: spacing.md
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: radii.full
  },
  dotUnread: {
    backgroundColor: colors.primaryLight
  },
  dotRead: {
    backgroundColor: colors.border
  },
  contentCol: {
    flex: 1
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm
  },
  title: {
    flex: 1,
    color: colors.textSecondary,
    fontSize: typography.sm,
    fontWeight: '600'
  },
  titleUnread: {
    color: colors.text,
    fontWeight: '800'
  },
  newPill: {
    backgroundColor: colors.primary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.xs
  },
  newPillText: {
    color: '#ffffff',
    fontSize: 9,
    fontWeight: '800'
  },
  deptBadge: {
    marginTop: spacing.xs
  },
  message: {
    color: colors.textMuted,
    fontSize: typography.xs + 1,
    marginTop: spacing.xs,
    lineHeight: 18
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.sm
  },
  timeText: {
    color: colors.textDim,
    fontSize: typography.xs
  },
  openHint: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '700'
  }
});
