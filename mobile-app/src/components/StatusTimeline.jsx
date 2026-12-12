import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { parseIndentDetails } from '../utils/indentDetails';
import { formatPersonWithBranch } from '../constants/departments';
import { colors, radii, spacing, typography } from '../theme';

/**
 * Formats a date string or Date object to "24 Nov 2026, 10:10 AM".
 */
export function formatTimelineDate(dateValue) {
  if (!dateValue) return null;
  const d = new Date(dateValue);
  if (isNaN(d.getTime())) return null;

  const dateStr = d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
  const timeStr = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
  return `${dateStr}, ${timeStr}`;
}

/**
 * Sanitizes a person field. If populated as an object, extracts name or staffId.
 * If raw database ID (Mongo ObjectId or memory id), displays a friendly role title instead.
 */
function formatPersonName(person, fallbackRole = 'Staff', forceHodBranch = null) {
  if (!person) return fallbackRole;
  if (typeof person === 'object') {
    const normalized = forceHodBranch
      ? { ...person, role: person.role || 'hod', department: person.department || forceHodBranch }
      : person;
    return formatPersonWithBranch(normalized, fallbackRole);
  }
  return formatPersonWithBranch(person, fallbackRole);
}

/**
 * Extracts rejection reason if present from indent record or parsed remarks.
 */
function extractRejectionReason(indent, fallback = 'Declined during review') {
  if (indent.rejectionReason && typeof indent.rejectionReason === 'string') {
    return indent.rejectionReason.trim();
  }
  const parsed = parseIndentDetails(indent);
  if (parsed.displayRemarks) return parsed.displayRemarks;
  if (indent.remarks && typeof indent.remarks === 'string') {
    if (!indent.remarks.includes('Urgency:')) {
      return indent.remarks;
    }
  }
  return fallback;
}

/**
 * Generates the 4-step workflow states:
 * Requested -> HOD approval -> Admin Office (Approver) -> Issued by store
 */
function buildTimelineSteps(indent) {
  const steps = [];
  const status = (indent.status || 'REQUESTED').toUpperCase();
  const stage = indent.stage ? String(indent.stage).toUpperCase() : '';
  const requesterName = formatPersonName(indent.requester, 'Requester');
  const confirmMethod =
    indent.confirmation?.method === 'pin' ? 'PIN / Passcode' : 'Biometric Fingerprint';

  // 1. Requested Step (Always completed)
  steps.push({
    key: 'requested',
    title: 'Requested',
    state: 'done',
    timestamp: formatTimelineDate(indent.confirmation?.at || indent.createdAt),
    who: requesterName,
    subtext: `Digitally signed via ${confirmMethod}`
  });

  const rejectedStage = indent.rejectedStage
    ? String(indent.rejectedStage).toUpperCase()
    : indent.hodApprovedAt || indent.hodApprovedBy
      ? 'AO'
      : 'HOD';

  const isRejectedAtHod = status === 'REJECTED' && rejectedStage === 'HOD';
  const isRejectedAtAo = status === 'REJECTED' && rejectedStage === 'AO';

  // 2. HOD Approval Step
  const hodPerson = indent.hodApprovedBy || (status === 'HOD_APPROVED' ? indent.approvedBy : null);
  const hodName = formatPersonName(hodPerson, 'Department Head', indent.department);

  if (isRejectedAtHod) {
    const rejectorName = formatPersonName(
      indent.rejectedBy || indent.hodApprovedBy || indent.approvedBy,
      'Department Head',
      indent.department
    );
    const reason = extractRejectionReason(indent, 'Declined by Department Head');
    steps.push({
      key: 'hod',
      title: 'HOD approval: Rejected',
      state: 'rejected',
      timestamp: formatTimelineDate(indent.rejectedAt || indent.updatedAt || indent.approvedAt),
      who: rejectorName,
      subtext: 'Rejected at HOD review',
      isRejection: true,
      reason
    });
    return steps;
  }

  const isHodNeutralStep = (status === 'APPROVED' || status === 'ISSUED') && !indent.hodApprovedAt;
  const isHodDone =
    status === 'HOD_APPROVED' ||
    status === 'APPROVED' ||
    status === 'ISSUED' ||
    isRejectedAtAo;

  if (isHodNeutralStep) {
    steps.push({
      key: 'hod',
      title: 'HOD approval',
      state: 'neutral',
      timestamp: null,
      who: '-',
      subtext: null
    });
  } else {
    const requestedSubtext =
      stage === 'AWAITING_AO_DIRECT' ? 'Awaiting Admin Office' : 'Awaiting Department Head';

    steps.push({
      key: 'hod',
      title: isHodDone ? 'HOD approval: Approved' : 'HOD approval',
      state: isHodDone ? 'done' : status === 'REQUESTED' ? 'current' : 'pending',
      timestamp: isHodDone
        ? formatTimelineDate(indent.hodApprovedAt || indent.approvedAt)
        : null,
      who: isHodDone
        ? hodName
        : status === 'REQUESTED'
          ? requestedSubtext
          : 'Department Head',
      subtext: isHodDone ? 'Approved by Department Head' : null
    });
  }

  // 3. Admin Office (Approver) Step
  const aoPerson =
    indent.aoApprovedBy ||
    ((status === 'APPROVED' || status === 'ISSUED') ? indent.approvedBy : null);
  const aoName = formatPersonName(aoPerson, 'Admin Office (Approver)');

  if (isRejectedAtAo) {
    const rejectorName = formatPersonName(
      indent.rejectedBy || indent.aoApprovedBy,
      'Admin Office (Approver)'
    );
    const reason = extractRejectionReason(indent, 'Declined by Admin Office');
    steps.push({
      key: 'ao',
      title: 'Admin Office (Approver): Rejected',
      state: 'rejected',
      timestamp: formatTimelineDate(indent.rejectedAt || indent.updatedAt),
      who: rejectorName,
      subtext: 'Rejected at Admin Office review',
      isRejection: true,
      reason
    });
    return steps;
  }

  const isAoDone = status === 'APPROVED' || status === 'ISSUED';

  steps.push({
    key: 'ao',
    title: isAoDone ? 'Admin Office (Approver): Approved' : 'Admin Office (Approver)',
    state: isAoDone ? 'done' : status === 'HOD_APPROVED' ? 'current' : 'pending',
    timestamp: isAoDone
      ? formatTimelineDate(indent.aoApprovedAt || indent.approvedAt)
      : null,
    who: isAoDone
      ? aoName
      : status === 'HOD_APPROVED'
        ? 'Awaiting Admin Office'
        : 'Admin Office (Approver)',
    subtext: isAoDone
      ? 'Approved for store issue'
      : status === 'HOD_APPROVED'
        ? 'Awaiting Admin Office authorization'
        : null
  });

  // 4. Issued by Store Step
  if (status !== 'CANCELLED' || isAoDone) {
    const isIssued = status === 'ISSUED';
    const issuerName = formatPersonName(indent.issuedBy, 'Storekeeper');
    const items = indent.items || [];
    const hasPartial = items.some((it) => (it.qtyIssued || 0) < it.qtyRequested);

    steps.push({
      key: 'issued',
      title: isIssued
        ? hasPartial
          ? 'Issued by store (Partial)'
          : 'Issued by store'
        : 'Issued by store',
      state: isIssued ? 'done' : status === 'APPROVED' ? 'current' : 'pending',
      timestamp: isIssued ? formatTimelineDate(indent.issuedAt || indent.updatedAt) : null,
      who: isIssued
        ? issuerName
        : status === 'APPROVED'
          ? 'Waiting for the store'
          : 'Storekeeper',
      subtext: isIssued
        ? hasPartial
          ? 'Partially issued due to available store stock'
          : 'All requested items issued by store'
        : status === 'APPROVED'
          ? 'Approved and queued for issue at the store'
          : null,
      items,
      isIssued,
      hasPartial
    });
  }

  // Optional 5. Cancelled Step
  if (status === 'CANCELLED') {
    steps.push({
      key: 'cancelled',
      title: 'Requisition Cancelled',
      state: 'cancelled',
      timestamp: formatTimelineDate(indent.updatedAt),
      who: requesterName,
      subtext: 'Requisition was withdrawn and closed'
    });
  }

  return steps;
}

export default function StatusTimeline({ indent }) {
  if (!indent) return null;

  const steps = buildTimelineSteps(indent);

  const getDotStyle = (state) => {
    switch (state) {
      case 'done':
        return styles.dotDone;
      case 'neutral':
        return styles.dotNeutral;
      case 'current':
        return styles.dotCurrent;
      case 'rejected':
      case 'cancelled':
        return styles.dotRejected;
      case 'pending':
      default:
        return styles.dotPending;
    }
  };

  const getTitleColor = (state) => {
    switch (state) {
      case 'done':
        return colors.successLight;
      case 'neutral':
        return colors.textSecondary;
      case 'current':
        return colors.primaryLight;
      case 'rejected':
      case 'cancelled':
        return colors.dangerLight;
      case 'pending':
      default:
        return colors.textMuted;
    }
  };

  const getDotSymbol = (state) => {
    switch (state) {
      case 'done':
        return '✓';
      case 'neutral':
        return '—';
      case 'current':
        return '●';
      case 'rejected':
      case 'cancelled':
        return '✕';
      case 'pending':
      default:
        return '○';
    }
  };

  return (
    <View style={styles.container}>
      {steps.map((step, idx) => {
        const isLast = idx === steps.length - 1;
        const lineIsDone = step.state === 'done' || step.state === 'neutral';

        return (
          <View key={step.key} style={styles.stepRow}>
            {/* Left Column: Dot & Vertical Connecting Line */}
            <View style={styles.leftCol}>
              <View style={[styles.dotBase, getDotStyle(step.state)]}>
                <Text style={styles.dotIcon}>{getDotSymbol(step.state)}</Text>
              </View>
              {!isLast && (
                <View
                  style={[
                    styles.verticalLine,
                    lineIsDone ? styles.lineDone : styles.linePending
                  ]}
                />
              )}
            </View>

            {/* Right Column: Step Info */}
            <View style={[styles.rightCol, isLast && styles.rightColLast]}>
              <View style={styles.headerRow}>
                <Text style={[styles.stepTitle, { color: getTitleColor(step.state) }]}>
                  {step.title}
                </Text>
                {step.timestamp ? (
                  <Text style={styles.timestamp}>{step.timestamp}</Text>
                ) : null}
              </View>

              <Text style={styles.whoText}>{step.who}</Text>

              {step.subtext ? (
                <Text style={styles.subtext}>{step.subtext}</Text>
              ) : null}

              {/* Items Breakdown on Issued Step */}
              {step.isIssued && step.items?.length > 0 && (
                <View style={styles.issuedItemsCard}>
                  <View style={styles.issuedSummaryRow}>
                    <Text style={[styles.issuedBadge, step.hasPartial ? styles.badgePartial : styles.badgeFull]}>
                      {step.hasPartial ? '⚠️ Partial Issue' : '✓ Full Issue'}
                    </Text>
                  </View>
                  {step.items.map((it, itemIdx) => {
                    const isShort = (it.qtyIssued || 0) < it.qtyRequested;
                    return (
                      <View key={itemIdx} style={styles.issuedItemLine}>
                        <Text style={styles.itemName}>&bull; {it.nameSnapshot}:</Text>
                        <Text style={[styles.itemQty, isShort && styles.itemQtyShort]}>
                          {it.qtyIssued || 0} / {it.qtyRequested} {it.unit}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}

              {/* Rejection Reason Box */}
              {step.isRejection && step.reason && (
                <View style={styles.rejectionBox}>
                  <Text style={styles.rejectionTitle}>Rejection Reason:</Text>
                  <Text style={styles.rejectionText}>{step.reason}</Text>
                </View>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start'
  },
  leftCol: {
    alignItems: 'center',
    width: 24,
    marginRight: spacing.md
  },
  dotBase: {
    width: 22,
    height: 22,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2
  },
  dotDone: {
    backgroundColor: colors.success,
    borderWidth: 1,
    borderColor: colors.successLight
  },
  dotNeutral: {
    backgroundColor: colors.neutralSubtle,
    borderWidth: 1,
    borderColor: colors.neutral
  },
  dotCurrent: {
    backgroundColor: colors.info,
    borderWidth: 1,
    borderColor: colors.infoLight
  },
  dotPending: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.neutral
  },
  dotRejected: {
    backgroundColor: colors.danger,
    borderWidth: 1,
    borderColor: colors.dangerLight
  },
  dotIcon: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700'
  },
  verticalLine: {
    width: 2,
    flex: 1,
    minHeight: 28,
    marginTop: 2,
    marginBottom: 2
  },
  lineDone: {
    backgroundColor: colors.success
  },
  linePending: {
    backgroundColor: colors.border
  },
  rightCol: {
    flex: 1,
    paddingBottom: spacing.lg
  },
  rightColLast: {
    paddingBottom: spacing.xs
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs
  },
  stepTitle: {
    fontSize: typography.sm,
    fontWeight: '700'
  },
  timestamp: {
    fontSize: typography.xs,
    color: colors.textDim
  },
  whoText: {
    color: colors.textSecondary,
    fontSize: typography.sm - 1,
    fontWeight: '500',
    marginTop: spacing.xxs
  },
  subtext: {
    color: colors.textMuted,
    fontSize: typography.xs,
    marginTop: spacing.xxs,
    lineHeight: 16
  },
  issuedItemsCard: {
    backgroundColor: colors.backgroundElevated,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginTop: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border
  },
  issuedSummaryRow: {
    marginBottom: spacing.xs
  },
  issuedBadge: {
    fontSize: typography.xs - 1,
    fontWeight: '700',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    borderRadius: radii.xs,
    alignSelf: 'flex-start'
  },
  badgeFull: {
    backgroundColor: colors.successSubtle,
    color: colors.successLight
  },
  badgePartial: {
    backgroundColor: colors.warningSubtle,
    color: colors.warningLight
  },
  issuedItemLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 2
  },
  itemName: {
    color: colors.textMuted,
    fontSize: typography.xs
  },
  itemQty: {
    color: colors.textSecondary,
    fontSize: typography.xs,
    fontWeight: '600'
  },
  itemQtyShort: {
    color: colors.warningLight
  },
  rejectionBox: {
    backgroundColor: colors.dangerSubtle,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginTop: spacing.sm,
    borderLeftWidth: 3,
    borderLeftColor: colors.danger
  },
  rejectionTitle: {
    color: colors.dangerLight,
    fontSize: typography.xs - 1,
    fontWeight: '700',
    textTransform: 'uppercase'
  },
  rejectionText: {
    color: colors.textPrimary,
    fontSize: typography.xs,
    marginTop: spacing.xxs
  }
});
