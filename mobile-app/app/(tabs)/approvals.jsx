import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  SectionList,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Modal,
  TextInput,
  RefreshControl
} from 'react-native';
import { useLocalSearchParams, useFocusEffect } from 'expo-router';
import client from '../../src/api/client';
import { getSecureToken } from '../../src/auth/storage';
import { onSessionCleared, useSession } from '../../src/auth/session';
import { parseIndentDetails } from '../../src/utils/indentDetails';
import { ALL_UNITS, formatPersonWithBranch } from '../../src/constants/departments';
import StatusTimeline from '../../src/components/StatusTimeline';
import StatusBadge from '../../src/components/StatusBadge';
import DepartmentBadge from '../../src/components/DepartmentBadge';
import Card from '../../src/components/Card';
import ScreenHeader from '../../src/components/ScreenHeader';
import EmptyState from '../../src/components/EmptyState';
import LoadingState from '../../src/components/LoadingState';
import ErrorState from '../../src/components/ErrorState';
import PrimaryButton from '../../src/components/PrimaryButton';
import { colors, radii, spacing, typography, layout } from '../../src/theme';
import { triggerHaptic } from '../../src/utils/haptics';
import { useNotifications } from '../../src/context/NotificationContext';

const MAX_REJECT_REASON = 500;

const AO_SECTIONS = [
  { key: 'AWAITING_AO', title: 'Ready for approval' },
  { key: 'AWAITING_AO_DIRECT', title: 'Direct approval' },
  { key: 'AWAITING_HOD_UNAVAILABLE', title: 'Department head unavailable' }
];

export default function ApprovalsScreen() {
  const params = useLocalSearchParams();
  const { refreshUnreadCount } = useNotifications();
  const { profileVersion } = useSession();
  const [activeTab, setActiveTab] = useState('pending'); // 'pending' | 'decided'
  const [selectedDept, setSelectedDept] = useState('All');
  const [pendingIndents, setPendingIndents] = useState([]);
  const [decidedIndents, setDecidedIndents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState(null);
  const [user, setUser] = useState(null);
  const [expandedIds, setExpandedIds] = useState({});

  // Reject modal state
  const [rejectModalVisible, setRejectModalVisible] = useState(false);
  const [selectedIndent, setSelectedIndent] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');

  const fetchApprovals = useCallback(async () => {
    const token = await getSecureToken('authToken');
    if (!token) return;

    setError(null);
    try {
      const storedUser = await getSecureToken('userProfile');
      const parsedUser = storedUser ? JSON.parse(storedUser) : null;
      if (parsedUser) setUser(parsedUser);

      const role = (parsedUser?.role || '').toLowerCase();

      if (role === 'ao') {
        let aoPending = [];
        try {
          const pendingRes = await client.get('/indents/pending-ao');
          aoPending = pendingRes.data?.data || [];
        } catch (err) {
          if (err.response?.status === 404) {
            aoPending = [];
          } else {
            throw err;
          }
        }

        let aoDecided = [];
        try {
          const allRes = await client.get('/indents');
          const all = allRes.data?.data || [];
          aoDecided = all.filter(
            (i) =>
              i.status === 'APPROVED' ||
              i.status === 'ISSUED' ||
              (i.status === 'REJECTED' && String(i.rejectedStage || '').toUpperCase() === 'AO')
          );
        } catch (err) {
          // If AO is not permitted on /indents or 404, keep decided empty cleanly
        }

        setPendingIndents(aoPending);
        setDecidedIndents(aoDecided);
      } else if (role === 'admin') {
        const [allRes, aoPendingRes] = await Promise.all([
          client.get('/indents'),
          client.get('/indents/pending-ao').catch((err) => {
            if (err.response?.status === 404 || err.response?.status === 403) {
              return { data: { data: [] } };
            }
            throw err;
          })
        ]);

        const all = allRes.data?.data || [];
        const aoList = aoPendingRes?.data?.data || [];

        const pendingMap = new Map();
        all
          .filter((i) => i.status === 'REQUESTED' || i.status === 'HOD_APPROVED')
          .forEach((i) => pendingMap.set(i._id, i));
        aoList.forEach((i) => pendingMap.set(i._id, i));

        setPendingIndents(Array.from(pendingMap.values()));
        setDecidedIndents(
          all.filter((i) => i.status !== 'REQUESTED' && i.status !== 'HOD_APPROVED')
        );
      } else {
        // HOD (and default fallback)
        const res = await client.get('/indents');
        const all = res.data?.data || [];
        setPendingIndents(all.filter((i) => i.status === 'REQUESTED'));
        setDecidedIndents(all.filter((i) => i.status !== 'REQUESTED'));
      }
    } catch (err) {
      setError(
        err.response?.data?.message ||
          'Could not load requisitions awaiting approval. Please check connection.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchApprovals();
  }, [fetchApprovals, profileVersion]);

  useEffect(() => {
    return onSessionCleared(() => {
      setUser(null);
      setPendingIndents([]);
      setDecidedIndents([]);
      setExpandedIds({});
      setError(null);
      setRejectModalVisible(false);
      setSelectedIndent(null);
      setRejectReason('');
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchApprovals();
    }, [fetchApprovals])
  );

  useEffect(() => {
    if (!params?.indentId) return;
    const targetId = String(params.indentId);
    const inPending = pendingIndents.some((i) => String(i._id) === targetId);
    const inDecided = decidedIndents.some((i) => String(i._id) === targetId);
    if (inPending) {
      setActiveTab('pending');
      setExpandedIds((prev) => ({ ...prev, [targetId]: true }));
    } else if (inDecided) {
      setActiveTab('decided');
      setExpandedIds((prev) => ({ ...prev, [targetId]: true }));
    }
  }, [params?.indentId, pendingIndents, decidedIndents]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchApprovals();
  };

  const toggleExpand = (id) => {
    setExpandedIds((prev) => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  const role = (user?.role || '').toLowerCase();
  const isApproverRole = role === 'hod' || role === 'ao' || role === 'admin';

  const getApproveEndpoint = (indent) => {
    if (role === 'ao') {
      return `/indents/${indent._id}/ao-approve`;
    }
    if (role === 'admin' && indent.status === 'HOD_APPROVED') {
      return `/indents/${indent._id}/ao-approve`;
    }
    return `/indents/${indent._id}/hod-approve`;
  };

  const getRejectEndpoint = (indent) => {
    if (role === 'ao') {
      return `/indents/${indent._id}/ao-reject`;
    }
    if (role === 'admin' && indent.status === 'HOD_APPROVED') {
      return `/indents/${indent._id}/ao-reject`;
    }
    return `/indents/${indent._id}/hod-reject`;
  };

  const handleActionError = async (err, fallbackTitle) => {
    const status = err.response?.status;
    const backendMsg = err.response?.data?.message;
    if (status === 400 || status === 403 || status === 409) {
      Alert.alert(fallbackTitle, backendMsg || 'This action is no longer valid.', [
        { text: 'OK', onPress: () => fetchApprovals() }
      ]);
      await fetchApprovals();
      return;
    }
    if (status === 404) {
      Alert.alert(fallbackTitle, 'This approval route is not enabled on the server yet (404).');
      return;
    }
    Alert.alert(fallbackTitle, backendMsg || err.message || 'Request failed.');
  };

  const handleApprove = (indent) => {
    triggerHaptic('selection');
    const isAoStage = role === 'ao' || (role === 'admin' && indent.status === 'HOD_APPROVED');
    const stageLabel = isAoStage ? 'Admin Office Approval' : 'HOD Approval';
    const nextStageMsg = isAoStage
      ? 'This will mark the indent APPROVED and send it to the Storekeeper Issue Queue.'
      : 'This will mark the indent HOD_APPROVED and forward it to the Admin Office.';

    Alert.alert(
      stageLabel,
      `Approve indent ${indent.indentNo} submitted by ${indent.requester?.name || 'Staff'}?\n\n${nextStageMsg}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Approve',
          style: 'default',
          onPress: async () => {
            setActionLoading(true);
            try {
              const endpoint = getApproveEndpoint(indent);
              const res = await client.patch(endpoint);
              if (res.data?.data || res.status === 200) {
                triggerHaptic('selection');
                Alert.alert('Approved', `Indent ${indent.indentNo} has been approved.`);
                await fetchApprovals();
                refreshUnreadCount({ showBannerOnIncrease: false });
              }
            } catch (err) {
              await handleActionError(err, 'Approval Failed');
            } finally {
              setActionLoading(false);
            }
          }
        }
      ]
    );
  };

  const openRejectModal = (indent) => {
    triggerHaptic('selection');
    setSelectedIndent(indent);
    setRejectReason('');
    setRejectError('');
    setRejectModalVisible(true);
  };

  const handleConfirmReject = () => {
    if (!selectedIndent) return;
    const trimmedReason = rejectReason.trim();
    if (!trimmedReason) {
      setRejectError('Please enter a reason for rejection.');
      return;
    }
    if (trimmedReason.length > MAX_REJECT_REASON) {
      setRejectError(`Reason must be ${MAX_REJECT_REASON} characters or fewer.`);
      return;
    }

    Alert.alert(
      'Confirm Rejection',
      `Are you sure you want to reject indent ${selectedIndent.indentNo}?\n\nReason: ${trimmedReason}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reject Indent',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(true);
            try {
              const endpoint = getRejectEndpoint(selectedIndent);
              const res = await client.patch(endpoint, { reason: trimmedReason });
              if (res.data?.data || res.status === 200) {
                triggerHaptic('selection');
                setRejectModalVisible(false);
                setSelectedIndent(null);
                Alert.alert('Rejected', `Indent ${selectedIndent.indentNo} has been rejected.`);
                await fetchApprovals();
                refreshUnreadCount({ showBannerOnIncrease: false });
              }
            } catch (err) {
              setRejectModalVisible(false);
              setSelectedIndent(null);
              await handleActionError(err, 'Rejection Failed');
            } finally {
              setActionLoading(false);
            }
          }
        }
      ]
    );
  };

  const applyDeptFilter = (list) => {
    if ((role !== 'ao' && role !== 'admin') || selectedDept === 'All') {
      return list;
    }
    return list.filter(
      (i) => (i.department || i.requester?.department || '').toLowerCase() === selectedDept.toLowerCase()
    );
  };

  const filteredPending = applyDeptFilter(pendingIndents);
  const filteredDecided = applyDeptFilter(decidedIndents);

  // Build AO sections
  const aoSections = AO_SECTIONS.map((sec) => ({
    title: sec.title,
    key: sec.key,
    data: filteredPending.filter((item) => {
      const st = String(item.stage || 'AWAITING_AO').toUpperCase();
      return st === sec.key;
    })
  })).filter((sec) => sec.data.length > 0);

  // Include any uncategorized AO pending items if backend returns an unexpected stage
  const knownStageKeys = new Set(AO_SECTIONS.map((s) => s.key));
  const otherAoItems = filteredPending.filter(
    (item) => item.stage && !knownStageKeys.has(String(item.stage).toUpperCase())
  );
  if (otherAoItems.length > 0) {
    aoSections.push({ key: 'OTHER', title: 'Other pending', data: otherAoItems });
  }

  if (loading && !refreshing) {
    return (
      <View style={styles.container}>
        <LoadingState skeleton count={3} />
      </View>
    );
  }

  if (error && pendingIndents.length === 0 && decidedIndents.length === 0) {
    return (
      <View style={styles.container}>
        <ErrorState
          title="Could Not Load Approvals"
          message={error}
          onRetry={fetchApprovals}
        />
      </View>
    );
  }

  const headerTitle =
    role === 'ao'
      ? 'Admin Office Review'
      : role === 'admin'
        ? 'All Stage Approvals'
        : user?.department || 'Department Approvals';

  const headerSubtitle =
    role === 'ao'
      ? 'Admin Office (Approver) authorization queue'
      : role === 'admin'
        ? 'Review pending HOD and Admin Office approvals'
        : 'Department Head Review & Authorization';

  const renderIndentCard = ({ item }) => {
    const details = parseIndentDetails(item);
    const isUrgent = details.urgency?.toLowerCase() === 'urgent';
    const isExpanded = !!expandedIds[item._id];
    const deptLabel = item.department || item.requester?.department;

    // App displays backend canApprove and never decides eligibility itself.
    // Faculty and staff never see approve/reject buttons even on their own requests.
    const showButtons = isApproverRole && activeTab === 'pending';
    const canAct =
      role === 'ao'
        ? item.canApprove === true
        : item.canApprove !== undefined
          ? Boolean(item.canApprove)
          : true;

    return (
      <Card
        style={styles.card}
        activeBorder={isUrgent ? colors.dangerBorder : null}>
        <View style={styles.cardHeader}>
          <View style={{ flex: 1, paddingRight: spacing.sm }}>
            <Text style={styles.indentNo}>{item.indentNo}</Text>
            <Text style={styles.requesterInfo}>
              {formatPersonWithBranch(item.requester, 'Staff Member')} ({item.requester?.staffId || 'ID'})
            </Text>
            {deptLabel ? <DepartmentBadge department={deptLabel} style={styles.deptBadge} /> : null}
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

        {/* Items Section */}
        <View style={styles.itemsSection}>
          <Text style={styles.sectionSubtitle}>Requested Items:</Text>
          {item.items?.map((it, idx) => (
            <View key={idx} style={styles.itemRow}>
              <Text style={styles.itemName}>&bull; {it.nameSnapshot}</Text>
              <Text style={styles.itemQty}>
                {it.qtyRequested} {it.unit}
                {it.qtyIssued > 0 && ` (Issued: ${it.qtyIssued})`}
              </Text>
            </View>
          ))}
        </View>

        {/* Purpose & Notes */}
        {details.purpose ? (
          <View style={[styles.detailsBox, isUrgent && styles.purposeBoxUrgent]}>
            <Text style={styles.detailsLabel}>Purpose / Reason:</Text>
            <Text style={styles.detailsText}>{details.purpose}</Text>
          </View>
        ) : null}

        {details.notes ? (
          <View style={styles.detailsBox}>
            <Text style={styles.detailsLabel}>Special Instructions / Notes:</Text>
            <Text style={styles.detailsText}>{details.notes}</Text>
          </View>
        ) : null}

        {details.displayRemarks ? (
          <View style={styles.detailsBox}>
            <Text style={styles.detailsLabel}>Remarks / Decision Note:</Text>
            <Text style={styles.detailsText}>{details.displayRemarks}</Text>
          </View>
        ) : null}

        <View style={styles.biometricBadge}>
          <Text style={styles.biometricText}>
            🔒 Verified via {item.confirmation?.method || 'biometric'} on{' '}
            {item.confirmation?.deviceId || 'device'}
          </Text>
        </View>

        {/* Action Buttons for Pending Items (No note/comment input on approve) */}
        {showButtons && (
          <View style={styles.actionsRow}>
            <PrimaryButton
              title="Reject"
              variant="danger"
              onPress={() => openRejectModal(item)}
              disabled={actionLoading || !canAct}
              style={styles.actionBtnReject}
            />

            <PrimaryButton
              title={
                role === 'ao' || (role === 'admin' && item.status === 'HOD_APPROVED')
                  ? 'AO Approve'
                  : 'HOD Approve'
              }
              variant="success"
              onPress={() => handleApprove(item)}
              disabled={actionLoading || !canAct}
              style={styles.actionBtnApprove}
            />
          </View>
        )}

        {/* Collapsible Track Request Status Timeline */}
        <TouchableOpacity
          style={styles.trackToggleBtn}
          onPress={() => toggleExpand(item._id)}
          activeOpacity={0.7}
          accessibilityLabel="Toggle request timeline">
          <Text style={styles.trackToggleText}>
            {isExpanded ? '▴ Hide Request Timeline' : '▾ Track Request Status'}
          </Text>
        </TouchableOpacity>

        {isExpanded && (
          <View style={styles.timelineWrapper}>
            <StatusTimeline indent={item} />
          </View>
        )}
      </Card>
    );
  };

  const renderEmpty = () => (
    <EmptyState
      icon={activeTab === 'pending' ? '🎉' : '📂'}
      title={activeTab === 'pending' ? 'Queue is Clear' : 'No Decided Records'}
      description={
        activeTab === 'pending'
          ? role === 'ao'
            ? 'No requisitions are awaiting Admin Office review for the selected filter.'
            : `No pending requisitions awaiting review in ${user?.department || 'your queue'}.`
          : 'No decided requisitions found yet.'
      }
    />
  );

  return (
    <View style={styles.container}>
      <ScreenHeader
        title={headerTitle}
        subtitle={headerSubtitle}
        rightElement={
          <View style={styles.pendingBadge}>
            <Text style={styles.pendingBadgeText}>
              {filteredPending.length} PENDING
            </Text>
          </View>
        }
      />

      {/* Segmented Tab Controls */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tabButton, activeTab === 'pending' && styles.tabButtonActive]}
          onPress={() => setActiveTab('pending')}
          activeOpacity={0.7}>
          <Text style={[styles.tabText, activeTab === 'pending' && styles.tabTextActive]}>
            Pending ({filteredPending.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabButton, activeTab === 'decided' && styles.tabButtonActive]}
          onPress={() => setActiveTab('decided')}
          activeOpacity={0.7}>
          <Text style={[styles.tabText, activeTab === 'decided' && styles.tabTextActive]}>
            Decided ({filteredDecided.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Department Filter Chips (AO & Admin) */}
      {(role === 'ao' || role === 'admin') && (
        <View style={styles.filterChipsWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterChipsRow}>
            {['All', ...ALL_UNITS].map((unit) => {
              const active = selectedDept === unit;
              return (
                <TouchableOpacity
                  key={unit}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                  onPress={() => setSelectedDept(unit)}
                  activeOpacity={0.7}>
                  <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                    {unit}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      )}

      {actionLoading && (
        <View style={styles.loadingBanner}>
          <ActivityIndicator color={colors.primaryLight} size="small" />
          <Text style={styles.loadingBannerText}>Updating requisition status...</Text>
        </View>
      )}

      {role === 'ao' && activeTab === 'pending' ? (
        <SectionList
          sections={aoSections}
          keyExtractor={(item) => item._id}
          stickySectionHeadersEnabled={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primaryLight}
            />
          }
          contentContainerStyle={styles.listContainer}
          ListEmptyComponent={renderEmpty}
          renderSectionHeader={({ section }) => (
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionHeaderText}>{section.title}</Text>
              <View style={styles.sectionCountBadge}>
                <Text style={styles.sectionCountText}>{section.data.length}</Text>
              </View>
            </View>
          )}
          renderItem={renderIndentCard}
        />
      ) : (
        <FlatList
          data={activeTab === 'pending' ? filteredPending : filteredDecided}
          keyExtractor={(item) => item._id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primaryLight}
            />
          }
          contentContainerStyle={styles.listContainer}
          ListEmptyComponent={renderEmpty}
          renderItem={renderIndentCard}
        />
      )}

      {/* Reject Reason Modal (Reason required, max 500 chars with counter) */}
      <Modal
        visible={rejectModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setRejectModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <Card style={styles.modalCard}>
            <Text style={styles.modalTitle}>Reject Requisition</Text>
            <Text style={styles.modalSubtitle}>
              A reason is required to reject indent {selectedIndent?.indentNo}:
            </Text>

            <TextInput
              style={[styles.modalInput, rejectError && styles.modalInputError]}
              placeholder="e.g. Existing department stock available / exceeds quota"
              placeholderTextColor={colors.textDim}
              value={rejectReason}
              onChangeText={(text) => {
                setRejectReason(text);
                if (text.trim() && text.trim().length <= MAX_REJECT_REASON) {
                  setRejectError('');
                }
              }}
              maxLength={MAX_REJECT_REASON}
              multiline
              numberOfLines={3}
            />

            <View style={styles.counterRow}>
              <Text style={styles.rejectErrorText}>
                {rejectError ? `⚠️ ${rejectError}` : ''}
              </Text>
              <Text
                style={[
                  styles.charCounter,
                  rejectReason.length >= MAX_REJECT_REASON && styles.charCounterMax
                ]}>
                {rejectReason.length}/{MAX_REJECT_REASON}
              </Text>
            </View>

            <View style={styles.modalActions}>
              <PrimaryButton
                title="Cancel"
                variant="secondary"
                onPress={() => setRejectModalVisible(false)}
                disabled={actionLoading}
                style={styles.modalBtnCancel}
              />

              <PrimaryButton
                title="Reject Indent"
                variant="danger"
                onPress={handleConfirmReject}
                loading={actionLoading}
                style={styles.modalBtnReject}
              />
            </View>
          </Card>
        </View>
      </Modal>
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
  pendingBadge: {
    backgroundColor: colors.warningSubtle,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs + 1,
    borderRadius: radii.xs
  },
  pendingBadgeText: {
    color: colors.warningLight,
    fontSize: typography.xs,
    fontWeight: '800'
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.md,
    padding: 3,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border
  },
  tabButton: {
    flex: 1,
    minHeight: layout.minTouchTarget - 6,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radii.sm
  },
  tabButtonActive: {
    backgroundColor: colors.primary
  },
  tabText: {
    color: colors.textMuted,
    fontSize: typography.xs + 1,
    fontWeight: '600'
  },
  tabTextActive: {
    color: '#ffffff',
    fontWeight: '700'
  },
  filterChipsWrap: {
    marginBottom: spacing.sm
  },
  filterChipsRow: {
    gap: spacing.xs,
    paddingVertical: spacing.xxs
  },
  filterChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 1,
    borderRadius: radii.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 32,
    justifyContent: 'center'
  },
  filterChipActive: {
    backgroundColor: colors.primarySubtle,
    borderColor: colors.borderFocus
  },
  filterChipText: {
    color: colors.textMuted,
    fontSize: typography.xs,
    fontWeight: '600'
  },
  filterChipTextActive: {
    color: colors.primaryLight,
    fontWeight: '700'
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.xs
  },
  sectionHeaderText: {
    color: colors.textSecondary,
    fontSize: typography.sm,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.4
  },
  sectionCountBadge: {
    backgroundColor: colors.cardHover,
    borderRadius: radii.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: colors.border
  },
  sectionCountText: {
    color: colors.primaryLight,
    fontSize: typography.xs,
    fontWeight: '700'
  },
  loadingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.backgroundElevated,
    padding: spacing.sm,
    borderRadius: radii.sm,
    marginBottom: spacing.sm,
    justifyContent: 'center'
  },
  loadingBannerText: {
    color: colors.primaryLight,
    fontSize: typography.sm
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
    marginTop: 2,
    fontWeight: '500'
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
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginBottom: spacing.sm
  },
  sectionSubtitle: {
    color: colors.textMuted,
    fontSize: typography.xs,
    fontWeight: '600',
    marginBottom: spacing.xs
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2
  },
  itemName: {
    color: colors.textSecondary,
    fontSize: typography.sm
  },
  itemQty: {
    color: colors.primaryLight,
    fontSize: typography.sm,
    fontWeight: '700'
  },
  detailsBox: {
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginBottom: spacing.xs,
    borderLeftWidth: 3,
    borderLeftColor: colors.primaryLight
  },
  purposeBoxUrgent: {
    borderLeftColor: colors.danger,
    backgroundColor: colors.dangerSubtle
  },
  detailsLabel: {
    color: colors.textMuted,
    fontSize: typography.xs - 1,
    fontWeight: '700',
    marginBottom: 2
  },
  detailsText: {
    color: colors.textPrimary,
    fontSize: typography.xs,
    lineHeight: 16
  },
  biometricBadge: {
    marginVertical: spacing.xs
  },
  biometricText: {
    color: colors.successLight,
    fontSize: typography.xs,
    fontStyle: 'italic'
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md
  },
  actionBtnReject: {
    flex: 1
  },
  actionBtnApprove: {
    flex: 1.5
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
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: colors.modalOverlay,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl
  },
  modalCard: {
    width: '100%',
    padding: spacing.xl,
    borderRadius: radii.xl
  },
  modalTitle: {
    color: colors.text,
    fontSize: typography.lg,
    fontWeight: '700',
    marginBottom: spacing.xxs
  },
  modalSubtitle: {
    color: colors.textMuted,
    fontSize: typography.sm,
    marginBottom: spacing.md
  },
  modalInput: {
    backgroundColor: colors.backgroundElevated,
    color: colors.text,
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    textAlignVertical: 'top',
    fontSize: typography.sm,
    minHeight: 80,
    marginBottom: spacing.xs
  },
  modalInputError: {
    borderColor: colors.danger
  },
  counterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md
  },
  rejectErrorText: {
    flex: 1,
    color: colors.dangerLight,
    fontSize: typography.xs,
    fontWeight: '600'
  },
  charCounter: {
    color: colors.textDim,
    fontSize: typography.xs,
    fontWeight: '600',
    marginLeft: spacing.sm
  },
  charCounterMax: {
    color: colors.warningLight
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.md,
    justifyContent: 'flex-end',
    marginTop: spacing.xs
  },
  modalBtnCancel: {
    minWidth: 100
  },
  modalBtnReject: {
    minWidth: 140
  }
});
