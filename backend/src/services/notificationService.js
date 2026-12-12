const { isConnected } = require('../config/db');
const { unitHasHod } = require('../config/units');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { mem } = require('./store');

function getId(val) {
  if (!val) return '';
  if (typeof val === 'object' && val._id !== undefined) return String(val._id);
  return String(val);
}

async function findActiveUsersByRole(role, extraFilter = {}) {
  if (isConnected()) {
    return User.find({ role, active: true, ...extraFilter }).select('_id available').lean();
  }
  return mem.users.filter(u => {
    if (u.role !== role || u.active !== true) return false;
    for (const [k, v] of Object.entries(extraFilter)) {
      if (u[k] !== v) return false;
    }
    return true;
  });
}

async function getAoRecipients() {
  const aos = await findActiveUsersByRole('ao');
  if (aos.length > 0) return aos.map(u => u._id);
  const admins = await findActiveUsersByRole('admin');
  return admins.map(u => u._id);
}

async function getStorekeeperRecipients() {
  const sks = await findActiveUsersByRole('storekeeper');
  return sks.map(u => u._id);
}

async function getAvailableHodRecipients(department) {
  const hods = await findActiveUsersByRole('hod', { department });
  return hods.filter(h => h.available !== false).map(u => u._id);
}

async function createNotifications({ userIds = [], title, message, indentId = null, excludeActorId = null }) {
  try {
    const excluded = excludeActorId ? String(excludeActorId) : null;
    const seen = new Set();
    const targets = [];

    for (const rawId of userIds) {
      const idStr = getId(rawId);
      if (!idStr) continue;
      if (excluded && idStr === excluded) continue;
      if (seen.has(idStr)) continue;
      seen.add(idStr);
      targets.push(rawId && typeof rawId === 'object' && rawId._id ? rawId._id : rawId);
    }

    if (targets.length === 0) return [];

    const now = new Date();

    if (isConnected()) {
      const docs = targets.map(userId => ({
        user: userId,
        title,
        message,
        indent: indentId || null,
        read: false,
        createdAt: now
      }));
      return await Notification.insertMany(docs);
    }

    const created = targets.map(userId => {
      const entry = {
        _id: 'n' + Date.now() + Math.random().toString(36).slice(2, 6),
        user: userId,
        title,
        message,
        indent: indentId || null,
        read: false,
        createdAt: now
      };
      mem.notifications.unshift(entry);
      return entry;
    });
    return created;
  } catch (err) {
    console.warn('[Notification Warning] Failed to create notification:', err.message);
    return [];
  }
}

async function notifyIndentCreated({ indent, actorId }) {
  try {
    const unit = indent.department;
    let recipients = [];

    if (!unitHasHod(unit)) {
      recipients = await getAoRecipients();
    } else {
      const availableHods = await getAvailableHodRecipients(unit);
      recipients = availableHods.length > 0 ? availableHods : await getAoRecipients();
    }

    await createNotifications({
      userIds: recipients,
      title: 'New indent awaiting approval',
      message: `New indent ${indent.indentNo} from ${unit} awaiting your approval.`,
      indentId: indent._id,
      excludeActorId: actorId
    });
  } catch (err) {
    console.warn('[Notification Warning] notifyIndentCreated failed:', err.message);
  }
}

async function notifyHodApproved({ indent, actorId }) {
  try {
    const unit = indent.department;
    const aoRecipients = await getAoRecipients();

    await createNotifications({
      userIds: aoRecipients,
      title: 'Indent awaiting AO approval',
      message: `Indent ${indent.indentNo} from ${unit} was approved by the HOD and awaits your approval.`,
      indentId: indent._id,
      excludeActorId: actorId
    });

    const requesterId = getId(indent.requester);
    if (requesterId) {
      await createNotifications({
        userIds: [requesterId],
        title: 'Indent approved by HOD',
        message: `Your indent ${indent.indentNo} was approved by the HOD of ${unit} and is awaiting AO approval.`,
        indentId: indent._id,
        excludeActorId: actorId
      });
    }
  } catch (err) {
    console.warn('[Notification Warning] notifyHodApproved failed:', err.message);
  }
}

async function notifyAoApproved({ indent, actorId }) {
  try {
    const unit = indent.department;
    const requesterId = getId(indent.requester);

    if (requesterId) {
      await createNotifications({
        userIds: [requesterId],
        title: 'Indent approved',
        message: `Your indent ${indent.indentNo} was approved by AO and sent to the store.`,
        indentId: indent._id,
        excludeActorId: actorId
      });
    }

    const skRecipients = await getStorekeeperRecipients();
    await createNotifications({
      userIds: skRecipients,
      title: 'Indent ready to issue',
      message: `Indent ${indent.indentNo} from ${unit} is approved and ready to issue.`,
      indentId: indent._id,
      excludeActorId: actorId
    });
  } catch (err) {
    console.warn('[Notification Warning] notifyAoApproved failed:', err.message);
  }
}

async function notifyIndentRejected({ indent, stage, reason, actorId }) {
  try {
    const requesterId = getId(indent.requester);
    if (!requesterId) return;

    const actorLabel = stage === 'HOD' ? 'the HOD' : 'AO';
    await createNotifications({
      userIds: [requesterId],
      title: 'Indent rejected',
      message: `Your indent ${indent.indentNo} was rejected by ${actorLabel}. Reason: ${reason}`,
      indentId: indent._id,
      excludeActorId: actorId
    });
  } catch (err) {
    console.warn('[Notification Warning] notifyIndentRejected failed:', err.message);
  }
}

async function notifyIndentIssued({ indent, actorId }) {
  try {
    const requesterId = getId(indent.requester);
    if (!requesterId) return;

    await createNotifications({
      userIds: [requesterId],
      title: 'Indent issued',
      message: `Your indent ${indent.indentNo} has been issued.`,
      indentId: indent._id,
      excludeActorId: actorId
    });
  } catch (err) {
    console.warn('[Notification Warning] notifyIndentIssued failed:', err.message);
  }
}

async function notifyHodAvailabilityChanged({ hodUser, available, actorId }) {
  try {
    const aoRecipients = await getAoRecipients();
    const unit = hodUser.department;
    const msg = available
      ? `${hodUser.name} (HOD, ${unit}) is available again.`
      : `${hodUser.name} (HOD, ${unit}) is now unavailable. ${unit} requests can be approved by AO.`;

    await createNotifications({
      userIds: aoRecipients,
      title: 'HOD availability changed',
      message: msg,
      indentId: null,
      excludeActorId: actorId
    });
  } catch (err) {
    console.warn('[Notification Warning] notifyHodAvailabilityChanged failed:', err.message);
  }
}

module.exports = {
  getAoRecipients,
  getStorekeeperRecipients,
  getAvailableHodRecipients,
  createNotifications,
  notifyIndentCreated,
  notifyHodApproved,
  notifyAoApproved,
  notifyIndentRejected,
  notifyIndentIssued,
  notifyHodAvailabilityChanged
};
