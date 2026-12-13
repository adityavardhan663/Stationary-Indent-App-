import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  Alert,
  RefreshControl
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import client from '../../src/api/client';
import { getSecureToken } from '../../src/auth/storage';
import { onSessionCleared } from '../../src/auth/session';
import { parseIndentDetails } from '../../src/utils/indentDetails';
import { formatPersonWithBranch } from '../../src/constants/departments';
import StatusBadge from '../../src/components/StatusBadge';
import DepartmentBadge from '../../src/components/DepartmentBadge';
import StatusTimeline from '../../src/components/StatusTimeline';
import Card from '../../src/components/Card';
import ScreenHeader from '../../src/components/ScreenHeader';
import EmptyState from '../../src/components/EmptyState';
import LoadingState from '../../src/components/LoadingState';
import ErrorState from '../../src/components/ErrorState';
import PrimaryButton from '../../src/components/PrimaryButton';
import { colors, radii, spacing, typography, layout } from '../../src/theme';
import { triggerHaptic } from '../../src/utils/haptics';
import { useNotifications } from '../../src/context/NotificationContext';

function getUrgencyWeight(indent) {
  const details = parseIndentDetails(indent);
  const u = (details.urgency || 'Normal').toLowerCase();
  if (u === 'urgent') return 0;
  if (u === 'normal') return 1;
  return 2;
}

function getItemId(itemEntry) {
  if (!itemEntry?.item) return '';
  return typeof itemEntry.item === 'object' ? String(itemEntry.item._id) : String(itemEntry.item);
}

export default function IssueQueueScreen() {
  const params = useLocalSearchParams();
  const { refreshUnreadCount } = useNotifications();
  const [indents, setIndents] = useState([]);
  const [stockMap, setStockMap] = useState({});
  const [issueQuantities, setIssueQuantities] = useState({}); // { [indentId]: { [itemId]: number } }
  const [expandedIds, setExpandedIds] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [issuingId, setIssuingId] = useState(null);
  const [error, setError] = useState(null);

  const fetchQueue = useCallback(async () => {
    const token = await getSecureToken('authToken');
    if (!token) return;

    setError(null);
    try {
      const [indentsRes, itemsRes] = await Promise.all([
        client.get('/indents?status=APPROVED'),
        client.get('/items').catch(() => ({ data: { data: [] } }))
      ]);

      const rawIndents = indentsRes.data?.data || [];
      const itemsList = itemsRes.data?.data || [];

      const nextStockMap = {};
      itemsList.forEach((it) => {
        nextStockMap[String(it._id)] = Number(it.stock) || 0;
      });
      setStockMap(nextStockMap);

      // Sort: Urgent first, then oldest first
      const sorted = [...rawIndents].sort((a, b) => {
        const uDiff = getUrgencyWeight(a) - getUrgencyWeight(b);
        if (uDiff !== 0) return uDiff;
        return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
      });

      // Initialize default issue quantities: full requested, capped at available stock
      const nextQuantities = {};
      sorted.forEach((ind) => {
        const perItem = {};
        (ind.items || []).forEach((it) => {
          const id = getItemId(it);
          const avail = nextStockMap[id] !== undefined ? nextStockMap[id] : it.qtyRequested;
          perItem[id] = Math.max(0, Math.min(it.qtyRequested, avail));
        });
        nextQuantities[ind._id] = perItem;
      });

      setIssueQuantities(nextQuantities);
      setIndents(sorted);
    } catch (err) {
      setError(
        err.response?.data?.message || 'Could not load approved requisitions waiting for issue.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchQueue();
    return onSessionCleared(() => {
      setIndents([]);
      setStockMap({});
      setIssueQuantities({});
      setExpandedIds({});
      setError(null);
    });
  }, [fetchQueue]);

  useEffect(() => {
    if (params?.indentId) {
      setExpandedIds((prev) => ({ ...prev, [String(params.indentId)]: true }));
    }
  }, [params?.indentId]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchQueue();
  };

  const adjustQty = (indentId, itemId, delta, maxAllowed) => {
    setIssueQuantities((prev) => {
      const indentMap = prev[indentId] || {};
      const current = indentMap[itemId] ?? 0;
      const next = Math.max(0, Math.min(maxAllowed, current + delta));
      return {
        ...prev,
        [indentId]: {
          ...indentMap,
          [itemId]: next
        }
      };
    });
  };

  const handleIssueIndent = (indent) => {
    const perItem = issueQuantities[indent._id] || {};
    const itemsList = indent.items || [];

    const itemsIssued = itemsList.map((it) => {
      const id = getItemId(it);
      const avail = stockMap[id];
      const maxAllowed =
        avail !== undefined ? Math.min(it.qtyRequested, avail) : it.qtyRequested;
      const rawQty = perItem[id] !== undefined ? perItem[id] : maxAllowed;
      return {
        itemId: id,
        nameSnapshot: it.nameSnapshot,
        unit: it.unit,
        qtyRequested: it.qtyRequested,
        qtyIssued: Math.max(0, Math.min(maxAllowed, rawQty)),
        stock: avail
      };
    });

    const totalToIssue = itemsIssued.reduce((sum, entry) => sum + entry.qtyIssued, 0);
    if (totalToIssue <= 0) {
      Alert.alert(
        'Insufficient Stock',
        'At least one item must have a positive issue quantity and available store stock.'
      );
      return;
    }

    // Double check stock bounds
    for (const entry of itemsIssued) {
      if (entry.qtyIssued > entry.qtyRequested) {
        Alert.alert(
          'Invalid Quantity',
          `Issued quantity for ${entry.nameSnapshot} cannot exceed requested (${entry.qtyRequested}).`
        );
        return;
      }
      if (entry.stock !== undefined && entry.qtyIssued > entry.stock) {
        Alert.alert(
          'Insufficient Stock',
          `Insufficient stock for ${entry.nameSnapshot}. Available: ${entry.stock}.`
        );
        return;
      }
    }

    const summaryLines = itemsIssued
      .map((i) => `• ${i.nameSnapshot}: ${i.qtyIssued} / ${i.qtyRequested} ${i.unit}`)
      .join('\n');

    triggerHaptic('selection');
    Alert.alert(
      'Confirm Store Issue',
      `Issue items for ${indent.indentNo} (${indent.requester?.name || 'Staff'})?\n\n${summaryLines}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Issue Items',
          style: 'default',
          onPress: async () => {
            setIssuingId(indent._id);
            try {
              const payload = {
                itemsIssued: itemsIssued.map((i) => ({
                  itemId: i.itemId,
                  qtyIssued: i.qtyIssued
                }))
              };
              const res = await client.patch(`/indents/${indent._id}/issue`, payload);
              if (res.data?.data || res.status === 200) {
                triggerHaptic('selection');
                Alert.alert(
                  'Items Issued',
                  `Indent ${indent.indentNo} has been issued and stock ledger updated.`
                );
                await fetchQueue();
                refreshUnreadCount({ showBannerOnIncrease: false });
              }
            } catch (err) {
              Alert.alert(
                'Issue Failed',
                err.response?.data?.message || err.message || 'Could not issue indent.'
              );
              // Refresh queue in case indent was already issued concurrently
              fetchQueue();
            } finally {
              setIssuingId(null);
            }
          }
        }
      ]
    );
  };

  if (loading && !refreshing) {
    return (
      <View style={styles.container}>
        <LoadingState skeleton count={3} />
      </View>
    );
  }

  if (error && indents.length === 0) {
    return (
      <View style={styles.container}>
        <ErrorState
          title="Could Not Load Issue Queue"
          message={error}
          onRetry={fetchQueue}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScreenHeader
        title="Issue Queue"
        subtitle="Approved requisitions ready for counter dispatch (urgent & oldest first)"
        rightElement={
          <View style={styles.queueBadge}>
            <Text style={styles.queueBadgeText}>{indents.length} READY</Text>
          </View>
        }
      />

      <FlatList
        data={indents}
        keyExtractor={(item) => item._id}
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
            icon="✅"
            title="Nothing waiting to be issued"
            description="All approved requisitions have been issued. Pull down to check for newly approved requests."
          />
        }
        renderItem={({ item }) => {
          const details = parseIndentDetails(item);
          const isUrgent = details.urgency?.toLowerCase() === 'urgent';
          const isExpanded = !!expandedIds[item._id];
          const isIssuingThis = issuingId === item._id;
          const perItem = issueQuantities[item._id] || {};

          return (
            <Card
              style={styles.card}
              activeBorder={isUrgent ? colors.dangerBorder : null}>
              <View style={styles.cardHeader}>
                <View style={{ flex: 1, paddingRight: spacing.sm }}>
                  <Text style={styles.indentNo}>{item.indentNo}</Text>
                  <Text style={styles.requesterInfo}>
                    {formatPersonWithBranch(item.requester, 'Staff')} ({item.requester?.staffId || 'ID'})
                  </Text>
                  <DepartmentBadge
                    department={item.department || item.requester?.department || 'Department'}
                    style={styles.deptBadge}
                  />
                </View>

                <View style={styles.badgeCol}>
                  {details.urgency ? (
                    <View
                      style={[
                        styles.urgencyBadge,
                        isUrgent ? styles.urgencyBadgeUrgent : styles.urgencyBadgeNormal
                      ]}>
                      <Text
                        style={[
                          styles.urgencyText,
                          isUrgent ? styles.urgencyTextUrgent : styles.urgencyTextNormal
                        ]}>
                        {isUrgent ? '⚠️ URGENT' : details.urgency.toUpperCase()}
                      </Text>
                    </View>
                  ) : null}
                  <StatusBadge status={item.status} size="sm" />
                </View>
              </View>

              <Text style={styles.timestamp}>
                Requested:{' '}
                {new Date(item.createdAt).toLocaleString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                  hour12: true
                })}
              </Text>

              {details.neededBy ? (
                <View style={styles.neededByBanner}>
                  <Text style={styles.neededByLabel}>📅 Needed By:</Text>
                  <Text style={styles.neededByDate}>{details.neededBy}</Text>
                </View>
              ) : null}

              {/* Items with Requested Qty, Current Stock & Issue Qty Stepper */}
              <View style={styles.itemsSection}>
                <Text style={styles.sectionSubtitle}>
                  Items &amp; Issue Quantities:
                </Text>

                {(item.items || []).map((it, idx) => {
                  const id = getItemId(it);
                  const currentStock = stockMap[id];
                  const maxAllowed =
                    currentStock !== undefined
                      ? Math.max(0, Math.min(it.qtyRequested, currentStock))
                      : it.qtyRequested;
                  const qtyToIssue =
                    perItem[id] !== undefined ? perItem[id] : maxAllowed;
                  const lowForRequest =
                    currentStock !== undefined && currentStock < it.qtyRequested;

                  return (
                    <View key={id || idx} style={styles.issueItemCard}>
                      <View style={styles.issueItemInfo}>
                        <Text style={styles.itemName}>{it.nameSnapshot}</Text>
                        <View style={styles.itemMetaRow}>
                          <Text style={styles.itemMetaText}>
                            Requested: <Text style={styles.itemMetaBold}>{it.qtyRequested} {it.unit}</Text>
                          </Text>
                          <Text
                            style={[
                              styles.stockText,
                              lowForRequest ? styles.stockTextLow : styles.stockTextOk
                            ]}>
                            Stock: {currentStock !== undefined ? `${currentStock} ${it.unit}` : '—'}
                          </Text>
                        </View>
                        {lowForRequest && (
                          <Text style={styles.shortageHint}>
                            ⚠️ Insufficient stock for full issue (max {currentStock})
                          </Text>
                        )}
                      </View>

                      <View style={styles.stepperCol}>
                        <Text style={styles.stepperLabel}>Issue</Text>
                        <View style={styles.stepper}>
                          <TouchableOpacity
                            style={[
                              styles.stepBtn,
                              qtyToIssue <= 0 && styles.stepBtnDisabled
                            ]}
                            onPress={() => adjustQty(item._id, id, -1, maxAllowed)}
                            disabled={qtyToIssue <= 0 || Boolean(issuingId)}>
                            <Text style={styles.stepBtnText}>−</Text>
                          </TouchableOpacity>
                          <Text style={styles.stepVal}>{qtyToIssue}</Text>
                          <TouchableOpacity
                            style={[
                              styles.stepBtn,
                              qtyToIssue >= maxAllowed && styles.stepBtnDisabled
                            ]}
                            onPress={() => adjustQty(item._id, id, 1, maxAllowed)}
                            disabled={qtyToIssue >= maxAllowed || Boolean(issuingId)}>
                            <Text style={styles.stepBtnText}>+</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </View>

              {details.purpose ? (
                <View style={styles.notesBox}>
                  <Text style={styles.notesLabel}>Purpose:</Text>
                  <Text style={styles.notesText}>{details.purpose}</Text>
                </View>
              ) : null}

              <PrimaryButton
                title="Issue Selected Quantities"
                variant="success"
                onPress={() => handleIssueIndent(item)}
                loading={isIssuingThis}
                disabled={Boolean(issuingId) && !isIssuingThis}
                style={styles.issueBtn}
              />

              <TouchableOpacity
                style={styles.trackToggleBtn}
                onPress={() =>
                  setExpandedIds((prev) => ({ ...prev, [item._id]: !prev[item._id] }))
                }
                activeOpacity={0.7}>
                <Text style={styles.trackToggleText}>
                  {isExpanded ? '▴ Hide Request Timeline' : '▾ Track Approval Timeline'}
                </Text>
              </TouchableOpacity>

              {isExpanded && (
                <View style={styles.timelineWrapper}>
                  <StatusTimeline indent={item} />
                </View>
              )}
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
  queueBadge: {
    backgroundColor: colors.infoSubtle,
    borderWidth: 1,
    borderColor: colors.infoBorder,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs + 1,
    borderRadius: radii.xs
  },
  queueBadgeText: {
    color: colors.infoLight,
    fontSize: typography.xs,
    fontWeight: '800'
  },
  card: {
    padding: spacing.lg,
    marginBottom: spacing.md
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.xs
  },
  indentNo: {
    color: colors.text,
    fontSize: typography.md,
    fontWeight: '700'
  },
  requesterInfo: {
    color: colors.textSecondary,
    fontSize: typography.sm,
    fontWeight: '600',
    marginTop: 2
  },
  departmentText: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '600',
    marginTop: 2
  },
  deptBadge: {
    marginTop: spacing.xs
  },
  badgeCol: {
    alignItems: 'flex-end',
    gap: spacing.xs
  },
  urgencyBadge: {
    paddingHorizontal: spacing.sm - 1,
    paddingVertical: spacing.xxs,
    borderRadius: radii.xs,
    borderWidth: 1
  },
  urgencyBadgeUrgent: {
    backgroundColor: colors.dangerSubtle,
    borderColor: colors.dangerBorder
  },
  urgencyBadgeNormal: {
    backgroundColor: colors.primarySubtle,
    borderColor: colors.borderFocus
  },
  urgencyText: {
    fontSize: typography.xs - 1,
    fontWeight: '700'
  },
  urgencyTextUrgent: {
    color: colors.dangerLight
  },
  urgencyTextNormal: {
    color: colors.primaryLight
  },
  timestamp: {
    color: colors.textDim,
    fontSize: typography.xs,
    marginBottom: spacing.sm
  },
  neededByBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.backgroundElevated,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
    marginBottom: spacing.sm,
    borderLeftWidth: 3,
    borderLeftColor: colors.primaryLight
  },
  neededByLabel: {
    color: colors.textMuted,
    fontSize: typography.xs
  },
  neededByDate: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '700'
  },
  itemsSection: {
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md
  },
  sectionSubtitle: {
    color: colors.textMuted,
    fontSize: typography.xs,
    fontWeight: '700',
    marginBottom: spacing.sm,
    textTransform: 'uppercase'
  },
  issueItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    gap: spacing.sm
  },
  issueItemInfo: {
    flex: 1
  },
  itemName: {
    color: colors.textPrimary,
    fontSize: typography.sm,
    fontWeight: '700'
  },
  itemMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    marginTop: 3
  },
  itemMetaText: {
    color: colors.textMuted,
    fontSize: typography.xs
  },
  itemMetaBold: {
    color: colors.primaryLight,
    fontWeight: '700'
  },
  stockText: {
    fontSize: typography.xs,
    fontWeight: '700'
  },
  stockTextOk: {
    color: colors.successLight
  },
  stockTextLow: {
    color: colors.dangerLight
  },
  shortageHint: {
    color: colors.warningLight,
    fontSize: typography.xs - 1,
    marginTop: 2
  },
  stepperCol: {
    alignItems: 'center'
  },
  stepperLabel: {
    color: colors.textDim,
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 2
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border
  },
  stepBtn: {
    width: 34,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center'
  },
  stepBtnDisabled: {
    opacity: 0.35
  },
  stepBtnText: {
    color: colors.text,
    fontSize: typography.lg,
    fontWeight: '700'
  },
  stepVal: {
    color: colors.primaryLight,
    fontSize: typography.sm,
    fontWeight: '800',
    minWidth: 26,
    textAlign: 'center'
  },
  notesBox: {
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginBottom: spacing.md,
    borderLeftWidth: 3,
    borderLeftColor: colors.primaryLight
  },
  notesLabel: {
    color: colors.textMuted,
    fontSize: typography.xs - 1,
    fontWeight: '700'
  },
  notesText: {
    color: colors.textPrimary,
    fontSize: typography.xs,
    marginTop: 2
  },
  issueBtn: {
    marginTop: spacing.xs
  },
  trackToggleBtn: {
    marginTop: spacing.md,
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border
  },
  trackToggleText: {
    color: colors.primaryLight,
    fontSize: typography.xs + 1,
    fontWeight: '700'
  },
  timelineWrapper: {
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border
  }
});
