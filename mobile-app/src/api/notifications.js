import client from './client';

/**
 * Fetches all notifications for the current user (newest first).
 * Handles { data, total }, { data: [...] }, { notifications: [...] }, or bare array.
 * Fails silently with [] if the backend endpoint returns 404.
 */
export async function getNotifications() {
  try {
    const res = await client.get('/notifications');
    const payload = res.data;
    let list = [];
    if (Array.isArray(payload)) {
      list = payload;
    } else if (Array.isArray(payload?.data)) {
      list = payload.data;
    } else if (Array.isArray(payload?.notifications)) {
      list = payload.notifications;
    } else if (Array.isArray(payload?.data?.notifications)) {
      list = payload.data.notifications;
    }
    return [...list].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  } catch (err) {
    if (err.response?.status === 404) {
      return [];
    }
    throw err;
  }
}

/**
 * Fetches unread notification count for the current user.
 * Handles { data: { count } }, { count }, or bare number.
 * Fails silently with 0 on 404.
 */
export async function getUnreadCount() {
  try {
    const res = await client.get('/notifications/unread-count');
    const payload = res.data;
    if (typeof payload === 'number') return payload;
    const raw =
      payload?.data?.count ??
      payload?.data?.unreadCount ??
      payload?.count ??
      payload?.unreadCount ??
      (typeof payload?.data === 'number' ? payload.data : 0);
    return Number(raw) || 0;
  } catch (err) {
    if (err.response?.status === 404) {
      return 0;
    }
    throw err;
  }
}

/**
 * Marks a single notification as read.
 */
export async function markNotificationRead(id) {
  if (!id) return null;
  try {
    const res = await client.patch(`/notifications/${id}/read`);
    return res.data?.data ?? res.data ?? { ok: true };
  } catch (err) {
    if (err.response?.status === 404) {
      return null;
    }
    throw err;
  }
}

/**
 * Marks all notifications for the current user as read.
 */
export async function markAllNotificationsRead() {
  try {
    const res = await client.patch('/notifications/read-all');
    return res.data?.data ?? res.data ?? { ok: true };
  } catch (err) {
    if (err.response?.status === 404) {
      return null;
    }
    throw err;
  }
}

/**
 * Extracts indent ID whether the notification field is a string ID or a populated object.
 */
export function extractNotificationIndentId(notification) {
  if (!notification) return null;
  const candidate =
    notification.indentId ??
    notification.indent ??
    notification.relatedId ??
    notification.data?.indentId ??
    notification.data?.indent ??
    null;

  if (!candidate) return null;
  if (typeof candidate === 'object') {
    return candidate._id || candidate.id ? String(candidate._id || candidate.id) : null;
  }
  return String(candidate);
}

/**
 * Extracts department/unit from a notification record if available.
 */
export function extractNotificationDepartment(notification) {
  if (!notification) return null;
  return (
    notification.department ||
    notification.indent?.department ||
    notification.indentId?.department ||
    notification.data?.department ||
    null
  );
}

/**
 * Determines which tab screen to open when a user taps a notification.
 */
export function resolveNotificationTarget(notification, userRole) {
  const role = (userRole || '').toLowerCase();
  const type = String(notification?.type || notification?.event || '').toUpperCase();
  const titleAndMsg = `${notification?.title || ''} ${notification?.message || ''}`.toLowerCase();
  const status = String(
    notification?.indentStatus ||
      notification?.status ||
      notification?.indent?.status ||
      ''
  ).toUpperCase();
  const indentId = extractNotificationIndentId(notification);
  const params = indentId ? { indentId } : undefined;

  // AO availability notifications always open Approvals for AO / Admin
  const isAvailabilityNotif =
    type.includes('AVAILABILITY') ||
    type.includes('UNAVAILABLE') ||
    titleAndMsg.includes('unavailable') ||
    titleAndMsg.includes('availability');

  if (isAvailabilityNotif && (role === 'ao' || role === 'admin')) {
    return { pathname: '/(tabs)/approvals', params };
  }

  if (role === 'storekeeper') {
    return { pathname: '/(tabs)/issue-queue', params };
  }

  if (role === 'ao') {
    return { pathname: '/(tabs)/approvals', params };
  }

  if (role === 'hod') {
    const isApprovalTask =
      type.includes('NEW_INDENT') ||
      type.includes('REQUESTED') ||
      type.includes('APPROVAL') ||
      status === 'REQUESTED';
    if (isApprovalTask) {
      return { pathname: '/(tabs)/approvals', params };
    }
    return { pathname: '/(tabs)/history', params };
  }

  if (role === 'admin') {
    if (status === 'APPROVED' || type.includes('READY_TO_ISSUE') || type.includes('ISSUE_QUEUE')) {
      return { pathname: '/(tabs)/issue-queue', params };
    }
    if (
      status === 'REQUESTED' ||
      status === 'HOD_APPROVED' ||
      type.includes('APPROVAL') ||
      type.includes('NEW_INDENT')
    ) {
      return { pathname: '/(tabs)/approvals', params };
    }
    return { pathname: '/(tabs)/history', params };
  }

  // faculty / staff
  return { pathname: '/(tabs)/history', params };
}
