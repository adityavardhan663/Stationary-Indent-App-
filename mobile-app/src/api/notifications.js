import client from './client';

/**
 * Fetches all notifications for the current user (newest first).
 * Fails silently with [] if the backend endpoint returns 404.
 */
export async function getNotifications() {
  try {
    const res = await client.get('/notifications');
    const list = res.data?.data ?? res.data?.notifications ?? (Array.isArray(res.data) ? res.data : []);
    if (!Array.isArray(list)) return [];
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
 * Fails silently with 0 on 404 or transient polling errors.
 */
export async function getUnreadCount() {
  try {
    const res = await client.get('/notifications/unread-count');
    const raw =
      res.data?.data?.count ??
      res.data?.data?.unreadCount ??
      res.data?.count ??
      res.data?.unreadCount ??
      (typeof res.data?.data === 'number' ? res.data.data : 0);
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
 * Determines which tab screen to open when a user taps a notification.
 */
export function resolveNotificationTarget(notification, userRole) {
  const role = (userRole || '').toLowerCase();
  const type = String(notification?.type || notification?.event || '').toUpperCase();
  const status = String(notification?.indentStatus || notification?.status || '').toUpperCase();
  const indentId =
    notification?.indentId ||
    notification?.relatedId ||
    notification?.indent?._id ||
    notification?.data?.indentId ||
    null;

  const params = indentId ? { indentId: String(indentId) } : undefined;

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
