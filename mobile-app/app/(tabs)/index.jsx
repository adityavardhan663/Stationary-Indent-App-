import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  RefreshControl
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { getSecureToken } from '../../src/auth/storage';
import { onSessionCleared, useSession } from '../../src/auth/session';
import client from '../../src/api/client';
import { formatPersonWithBranch } from '../../src/constants/departments';
import { colors, radii, spacing, typography } from '../../src/theme';
import Card from '../../src/components/Card';
import StatusBadge from '../../src/components/StatusBadge';
import PrimaryButton from '../../src/components/PrimaryButton';
import { useNotifications } from '../../src/context/NotificationContext';

export default function HomeScreen() {
  const router = useRouter();
  const { refreshUnreadCount } = useNotifications();
  const { profileVersion } = useSession();
  const [user, setUser] = useState(null);
  const [recentIndent, setRecentIndent] = useState(null);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [awaitingIssueCount, setAwaitingIssueCount] = useState(0);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const loadHomeData = useCallback(async () => {
    const token = await getSecureToken('authToken');
    if (!token) return;

    try {
      const stored = await getSecureToken('userProfile');
      let role = 'faculty';
      if (stored) {
        const u = JSON.parse(stored);
        setUser(u);
        role = (u.role || 'faculty').toLowerCase();

        // Approvals count for HOD, AO, Admin
        if (role === 'hod') {
          try {
            const approvalsRes = await client.get('/indents?status=REQUESTED');
            setPendingApprovalsCount(approvalsRes.data?.data?.length || 0);
          } catch (e) {
            setPendingApprovalsCount(0);
          }
        } else if (role === 'ao') {
          try {
            const aoRes = await client.get('/indents/pending-ao');
            setPendingApprovalsCount(aoRes.data?.data?.length || 0);
          } catch (e) {
            setPendingApprovalsCount(0);
          }
        } else if (role === 'admin') {
          try {
            const [hodRes, aoRes] = await Promise.all([
              client.get('/indents?status=REQUESTED').catch(() => ({ data: { data: [] } })),
              client.get('/indents/pending-ao').catch(() => ({ data: { data: [] } }))
            ]);
            const hodList = hodRes.data?.data || [];
            const aoList = aoRes.data?.data || [];
            const uniqueIds = new Set([...hodList, ...aoList].map((i) => i._id));
            setPendingApprovalsCount(uniqueIds.size);
          } catch (e) {
            setPendingApprovalsCount(0);
          }
        }

        // Storekeeper & Admin queue / inventory counts
        if (role === 'storekeeper' || role === 'admin') {
          try {
            const [issueRes, itemsRes] = await Promise.all([
              client.get('/indents?status=APPROVED').catch(() => ({ data: { data: [] } })),
              client.get('/items').catch(() => ({ data: { data: [] } }))
            ]);
            setAwaitingIssueCount(issueRes.data?.data?.length || 0);
            const items = itemsRes.data?.data || [];
            setLowStockCount(
              items.filter((it) => Number(it.stock || 0) <= (it.reorderLevel ?? 5)).length
            );
          } catch (e) {}
        }
      }

      // Fetch user's own latest indent for requesting roles
      if (role === 'faculty' || role === 'staff' || role === 'hod' || role === 'admin') {
        const res = await client.get('/indents/mine');
        if (res.data?.data?.length > 0) {
          setRecentIndent(res.data.data[0]);
        } else {
          setRecentIndent(null);
        }
      }
    } catch (err) {
      console.warn('Could not load home data:', err.message);
    }
  }, []);

  useEffect(() => {
    loadHomeData();
  }, [loadHomeData, profileVersion]);

  useEffect(() => {
    return onSessionCleared(() => {
      setUser(null);
      setRecentIndent(null);
      setPendingApprovalsCount(0);
      setAwaitingIssueCount(0);
      setLowStockCount(0);
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadHomeData();
      refreshUnreadCount({ showBannerOnIncrease: true });
    }, [loadHomeData, refreshUnreadCount])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      loadHomeData(),
      refreshUnreadCount({ showBannerOnIncrease: false })
    ]);
    setRefreshing(false);
  };

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning,';
    if (hour < 17) return 'Good afternoon,';
    return 'Good evening,';
  };

  const role = (user?.role || '').toLowerCase();
  const isHod = role === 'hod';
  const isAo = role === 'ao';
  const isStorekeeper = role === 'storekeeper';
  const isAdmin = role === 'admin';
  const canApprove = isHod || isAo || isAdmin;
  const canRequest = role === 'faculty' || role === 'staff' || isHod || isAdmin;
  const canManageStore = isStorekeeper || isAdmin;

  const getRoleDisplay = () => {
    switch (role) {
      case 'ao':
        return 'ADMIN OFFICE (APPROVER)';
      case 'hod':
        return 'HOD';
      case 'storekeeper':
        return 'STOREKEEPER';
      case 'admin':
        return 'ADMIN';
      case 'staff':
        return 'STAFF';
      case 'faculty':
      default:
        return user?.role ? user.role.toUpperCase() : 'MEMBER';
    }
  };

  const hodBranch =
    user?.department ||
    (Array.isArray(user?.departments) && user.departments[0]) ||
    'Department';
  const hodAvailable = user?.available !== undefined ? Boolean(user.available) : true;
  const memberUnits =
    Array.isArray(user?.departments) && user.departments.length > 0
      ? user.departments.join(', ')
      : user?.department || 'Department';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={colors.primaryLight}
        />
      }>
      {/* Welcome Card */}
      <Card style={styles.welcomeCard}>
        <View style={styles.welcomeHeaderRow}>
          <View style={styles.welcomeTextGroup}>
            <Text style={styles.greeting}>{getGreeting()}</Text>
            <Text style={styles.userName}>
              {formatPersonWithBranch(user, 'Staff Member')}
            </Text>
          </View>
          <View
            style={[
              styles.roleBadge,
              (isHod || isAo) && styles.roleBadgeHod,
              isStorekeeper && styles.roleBadgeStore,
              isAdmin && styles.roleBadgeAdmin
            ]}>
            <Text style={styles.roleBadgeText}>{getRoleDisplay()}</Text>
          </View>
        </View>

        <View style={styles.deptRow}>
          <Text style={styles.deptIcon}>🏛️</Text>
          {isHod ? (
            <View style={styles.hodHeaderMeta}>
              <Text style={styles.deptText}>HOD · {hodBranch}</Text>
              <View style={styles.availabilityPill}>
                <View
                  style={[
                    styles.availabilityDot,
                    hodAvailable ? styles.dotAvailable : styles.dotUnavailable
                  ]}
                />
                <Text
                  style={[
                    styles.availabilityText,
                    hodAvailable ? styles.textAvailable : styles.textUnavailable
                  ]}>
                  {hodAvailable ? 'Available' : 'Unavailable'}
                </Text>
              </View>
            </View>
          ) : (
            <Text style={styles.deptText}>
              {isAo ? 'Admin Office (Approver)' : memberUnits} &bull; Staff ID: {user?.staffId || 'N/A'}
            </Text>
          )}
        </View>
      </Card>

      {/* Role-Specific Approvals Banner (HOD / AO / Admin) */}
      {canApprove && (
        <Card
          style={styles.hodCard}
          activeBorder={pendingApprovalsCount > 0 ? colors.warning : colors.border}
          onPress={() => router.push('/(tabs)/approvals')}>
          <View style={styles.hodCardHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.hodTitle}>
                {isAo
                  ? 'Admin Office Approvals'
                  : isAdmin
                    ? 'Pending Approvals'
                    : 'Department Approvals'}
              </Text>
              <Text style={styles.hodSub}>
                {isAo
                  ? 'HOD-approved indents awaiting final sign-off'
                  : isAdmin
                    ? 'Requisitions awaiting HOD or AO authorization'
                    : 'Requisitions awaiting your HOD review'}
              </Text>
            </View>
            <View style={[styles.countBadge, pendingApprovalsCount > 0 && styles.countBadgeActive]}>
              <Text style={styles.countText}>{pendingApprovalsCount}</Text>
            </View>
          </View>

          <View style={styles.hodLinkRow}>
            <Text style={styles.hodActionText}>
              {pendingApprovalsCount > 0
                ? `Review ${pendingApprovalsCount} Pending Request(s) →`
                : 'Open Approvals Queue →'}
            </Text>
          </View>
        </Card>
      )}

      {/* Role-Specific Storekeeper / Admin Issue Queue & Inventory Actions */}
      {canManageStore && (
        <>
          <Card
            style={styles.storeCard}
            activeBorder={awaitingIssueCount > 0 ? colors.infoBorder : colors.border}
            onPress={() => router.push('/(tabs)/issue-queue')}>
            <View style={styles.hodCardHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.storeTitle}>Issue Queue</Text>
                <Text style={styles.hodSub}>Approved requisitions awaiting store dispatch</Text>
              </View>
              <View style={[styles.countBadge, awaitingIssueCount > 0 && styles.countBadgeInfo]}>
                <Text style={styles.countText}>{awaitingIssueCount}</Text>
              </View>
            </View>

            <View style={styles.hodLinkRow}>
              <Text style={styles.hodActionText}>
                {awaitingIssueCount > 0
                  ? `Dispatch ${awaitingIssueCount} Approved Indent(s) →`
                  : 'Open Issue Queue →'}
              </Text>
            </View>
          </Card>

          <Card
            style={styles.inventoryQuickCard}
            onPress={() => router.push('/(tabs)/inventory')}>
            <View style={styles.actionCardRow}>
              <View style={[styles.actionIconCircle, styles.inventoryIconCircle]}>
                <Text style={styles.actionIconText}>📦</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.actionTitle}>Check Store Inventory</Text>
                <Text style={styles.actionSubtitle}>
                  {lowStockCount > 0
                    ? `${lowStockCount} item(s) at or below reorder level`
                    : 'Browse current item stock & reorder thresholds'}
                </Text>
              </View>
              <Text style={styles.actionArrow}>→</Text>
            </View>
          </Card>
        </>
      )}

      {/* Quick Action: New Requisition (Faculty / Staff / HOD / Admin) */}
      {canRequest && (
        <Card
          style={styles.actionCard}
          onPress={() => router.push('/(tabs)/new-request')}>
          <View style={styles.actionCardRow}>
            <View style={styles.actionIconCircle}>
              <Text style={styles.actionIconText}>✍️</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.actionTitle}>Create New Requisition</Text>
              <Text style={styles.actionSubtitle}>
                Request paper, pens, files, lab stationery &amp; supplies
              </Text>
            </View>
            <Text style={styles.actionArrow}>→</Text>
          </View>
        </Card>
      )}

      {/* Requisition Status Section (Faculty / Staff / HOD / Admin) */}
      {canRequest && (
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>My Latest Requisition</Text>
            {recentIndent && (
              <TouchableOpacity onPress={() => router.push('/(tabs)/history')}>
                <Text style={styles.viewAllText}>View All →</Text>
              </TouchableOpacity>
            )}
          </View>

          {recentIndent ? (
            <Card
              style={styles.indentCard}
              onPress={() => router.push('/(tabs)/history')}>
              <View style={styles.indentHeaderRow}>
                <View style={{ flex: 1, paddingRight: spacing.sm }}>
                  <Text style={styles.indentNo}>{recentIndent.indentNo}</Text>
                  <Text style={styles.indentDate}>
                    {new Date(recentIndent.createdAt).toLocaleDateString('en-GB', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric'
                    })}
                  </Text>
                </View>
                <StatusBadge status={recentIndent.status} size="sm" />
              </View>

              <View style={styles.itemsSummaryBox}>
                <Text style={styles.itemsSummaryLabel}>Requested Items:</Text>
                <Text style={styles.itemsSummaryText} numberOfLines={2}>
                  {recentIndent.items?.map((i) => `${i.qtyRequested}x ${i.nameSnapshot}`).join(', ') ||
                    'No items listed'}
                </Text>
              </View>
            </Card>
          ) : (
            <Card style={styles.emptyCard}>
              <Text style={styles.emptyIcon}>📦</Text>
              <Text style={styles.emptyText}>No recent requisitions placed.</Text>
              <PrimaryButton
                title="+ Place First Requisition"
                onPress={() => router.push('/(tabs)/new-request')}
                variant="outline"
                style={styles.emptyActionBtn}
              />
            </Card>
          )}
        </View>
      )}

      {/* Urgent Request Hint Banner for Requesters */}
      {canRequest && (
        <Card style={styles.urgentHintCard}>
          <View style={styles.urgentHintRow}>
            <Text style={styles.urgentHintIcon}>⚡</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.urgentHintTitle}>Need Supplies Urgently?</Text>
              <Text style={styles.urgentHintDesc}>
                For emergency examinations or laboratory sessions, select Urgent in Step 2 of the requisition form. Urgent requests receive express priority review.
              </Text>
            </View>
          </View>
        </Card>
      )}

      {/* Notifications Quick Card */}
      <Card
        style={styles.notifQuickCard}
        onPress={() => router.push('/(tabs)/notifications')}>
        <View style={styles.actionCardRow}>
          <View style={[styles.actionIconCircle, styles.notifIconCircle]}>
            <Text style={styles.actionIconText}>🔔</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.actionTitle}>Notifications Center</Text>
            <Text style={styles.actionSubtitle}>
              View approval decisions and issue alerts
            </Text>
          </View>
          <Text style={styles.actionArrow}>→</Text>
        </View>
      </Card>

      {/* System Security Notice */}
      <View style={styles.securityBox}>
        <Text style={styles.securityText}>
          🔒 Institutional Security: Requisitions and approvals are logged under verified college accounts.
        </Text>
      </View>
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
  welcomeCard: {
    padding: spacing.xl,
    marginBottom: spacing.md
  },
  welcomeHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start'
  },
  welcomeTextGroup: {
    flex: 1
  },
  greeting: {
    color: colors.textMuted,
    fontSize: typography.sm
  },
  userName: {
    color: colors.text,
    fontSize: typography.xl,
    fontWeight: '800',
    marginTop: spacing.xxs
  },
  roleBadge: {
    backgroundColor: colors.cardHover,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.xs,
    borderWidth: 1,
    borderColor: colors.border
  },
  roleBadgeHod: {
    backgroundColor: colors.warningSubtle,
    borderColor: colors.warningBorder
  },
  roleBadgeStore: {
    backgroundColor: colors.infoSubtle,
    borderColor: colors.infoBorder
  },
  roleBadgeAdmin: {
    backgroundColor: colors.primarySubtle,
    borderColor: colors.primary
  },
  roleBadgeText: {
    color: colors.textPrimary,
    fontSize: typography.xs,
    fontWeight: '700'
  },
  deptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md
  },
  deptIcon: {
    fontSize: 14,
    marginRight: spacing.xs
  },
  deptText: {
    color: colors.primaryLight,
    fontSize: typography.sm,
    fontWeight: '600'
  },
  hodHeaderMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm
  },
  availabilityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.backgroundElevated,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.border
  },
  availabilityDot: {
    width: 8,
    height: 8,
    borderRadius: radii.full,
    marginRight: spacing.xs
  },
  dotAvailable: {
    backgroundColor: colors.successLight
  },
  dotUnavailable: {
    backgroundColor: colors.dangerLight
  },
  availabilityText: {
    fontSize: typography.xs,
    fontWeight: '700'
  },
  textAvailable: {
    color: colors.successLight
  },
  textUnavailable: {
    color: colors.dangerLight
  },

  // HOD card
  hodCard: {
    backgroundColor: colors.backgroundElevated,
    borderColor: colors.warningBorder,
    marginBottom: spacing.md
  },
  hodCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm
  },
  hodTitle: {
    color: colors.warningLight,
    fontSize: typography.md,
    fontWeight: '700'
  },
  hodSub: {
    color: colors.textMuted,
    fontSize: typography.xs,
    marginTop: 2
  },
  countBadge: {
    backgroundColor: colors.border,
    minWidth: 32,
    height: 32,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm
  },
  countBadgeActive: {
    backgroundColor: colors.warning
  },
  countBadgeInfo: {
    backgroundColor: colors.info
  },
  storeCard: {
    backgroundColor: colors.backgroundElevated,
    borderColor: colors.infoBorder,
    marginBottom: spacing.md
  },
  storeTitle: {
    color: colors.infoLight,
    fontSize: typography.md,
    fontWeight: '700'
  },
  inventoryQuickCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    marginBottom: spacing.md
  },
  inventoryIconCircle: {
    backgroundColor: colors.info
  },
  notifQuickCard: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    marginBottom: spacing.md
  },
  notifIconCircle: {
    backgroundColor: colors.cardHover
  },
  countText: {
    color: '#ffffff',
    fontSize: typography.sm,
    fontWeight: '800'
  },
  hodLinkRow: {
    marginTop: spacing.xs,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle
  },
  hodActionText: {
    color: colors.primaryLight,
    fontSize: typography.sm,
    fontWeight: '600'
  },

  // Action card
  actionCard: {
    backgroundColor: colors.primarySubtle,
    borderColor: colors.primary,
    marginBottom: spacing.lg
  },
  actionCardRow: {
    flexDirection: 'row',
    alignItems: 'center'
  },
  actionIconCircle: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md
  },
  actionIconText: {
    fontSize: 20
  },
  actionTitle: {
    color: colors.text,
    fontSize: typography.md,
    fontWeight: '700'
  },
  actionSubtitle: {
    color: colors.textSecondary,
    fontSize: typography.xs,
    marginTop: 2
  },
  actionArrow: {
    color: colors.primaryLight,
    fontSize: typography.xl,
    fontWeight: '700',
    marginLeft: spacing.sm
  },

  // Section
  section: {
    marginBottom: spacing.lg
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm
  },
  sectionTitle: {
    color: colors.text,
    fontSize: typography.md,
    fontWeight: '700'
  },
  viewAllText: {
    color: colors.primaryLight,
    fontSize: typography.sm,
    fontWeight: '600'
  },
  indentCard: {
    marginBottom: 0
  },
  indentHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.sm
  },
  indentNo: {
    color: colors.text,
    fontSize: typography.md,
    fontWeight: '700'
  },
  indentDate: {
    color: colors.textDim,
    fontSize: typography.xs,
    marginTop: 2
  },
  itemsSummaryBox: {
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginTop: spacing.xs
  },
  itemsSummaryLabel: {
    color: colors.textMuted,
    fontSize: typography.xs,
    fontWeight: '600',
    marginBottom: 2
  },
  itemsSummaryText: {
    color: colors.textSecondary,
    fontSize: typography.sm
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: spacing.xl
  },
  emptyIcon: {
    fontSize: 32,
    marginBottom: spacing.xs
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: typography.sm,
    marginBottom: spacing.md
  },
  emptyActionBtn: {
    minWidth: 190
  },

  // Urgent hint card
  urgentHintCard: {
    backgroundColor: colors.dangerSubtle,
    borderColor: colors.dangerBorder,
    marginBottom: spacing.md
  },
  urgentHintRow: {
    flexDirection: 'row',
    alignItems: 'flex-start'
  },
  urgentHintIcon: {
    fontSize: 22,
    marginRight: spacing.md,
    marginTop: 2
  },
  urgentHintTitle: {
    color: colors.dangerLight,
    fontSize: typography.sm,
    fontWeight: '700',
    marginBottom: 2
  },
  urgentHintDesc: {
    color: colors.textSecondary,
    fontSize: typography.xs,
    lineHeight: 16
  },

  // Security Box
  securityBox: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs
  },
  securityText: {
    color: colors.textDim,
    fontSize: typography.xs,
    textAlign: 'center',
    lineHeight: 16
  }
});
