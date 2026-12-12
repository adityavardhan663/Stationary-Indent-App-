const mongoose = require('mongoose');
const { isConnected } = require('../config/db');
const Notification = require('../models/Notification');
const { mem } = require('../services/store');

function serializeNotification(doc) {
  const raw = doc.toObject ? doc.toObject() : doc;
  return {
    _id: raw._id,
    title: raw.title,
    message: raw.message,
    indent: raw.indent || null,
    read: Boolean(raw.read),
    createdAt: raw.createdAt
  };
}

function parsePositiveIntParam(value, defaultValue, maxValue = Infinity) {
  if (value === undefined) return { value: defaultValue };
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return { error: 'Invalid pagination parameter' };
  }
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > maxValue) {
    return { error: 'Invalid pagination parameter' };
  }
  return { value: num };
}

exports.getNotifications = async (req, res, next) => {
  try {
    const pageRes = parsePositiveIntParam(req.query.page, 1);
    if (pageRes.error) return res.status(400).json({ message: pageRes.error });

    const limitRes = parsePositiveIntParam(req.query.limit, 50, 100);
    if (limitRes.error) return res.status(400).json({ message: limitRes.error });

    const page = pageRes.value;
    const limit = limitRes.value;
    const skip = (page - 1) * limit;

    let total = 0;
    let list = [];

    if (isConnected()) {
      const filter = { user: req.user._id };
      total = await Notification.countDocuments(filter);
      list = await Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit);
    } else {
      const userIdStr = String(req.user._id);
      const own = mem.notifications
        .filter(n => String(n.user) === userIdStr)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      total = own.length;
      list = own.slice(skip, skip + limit);
    }

    res.json({
      data: list.map(serializeNotification),
      total,
      page,
      limit
    });
  } catch (err) {
    next(err);
  }
};

exports.getUnreadCount = async (req, res, next) => {
  try {
    let count = 0;
    if (isConnected()) {
      count = await Notification.countDocuments({ user: req.user._id, read: false });
    } else {
      const userIdStr = String(req.user._id);
      count = mem.notifications.filter(n => String(n.user) === userIdStr && n.read === false).length;
    }
    res.json({ data: { count } });
  } catch (err) {
    next(err);
  }
};

exports.markAsRead = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid notification ID' });
    }

    let updated = null;
    if (isConnected()) {
      updated = await Notification.findOneAndUpdate(
        { _id: id, user: req.user._id },
        { $set: { read: true } },
        { new: true }
      );
    } else {
      const userIdStr = String(req.user._id);
      const notif = mem.notifications.find(n => n._id === id && String(n.user) === userIdStr);
      if (notif) {
        notif.read = true;
        updated = notif;
      }
    }

    if (!updated) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    res.json({ data: serializeNotification(updated) });
  } catch (err) {
    next(err);
  }
};

exports.markAllAsRead = async (req, res, next) => {
  try {
    let updatedCount = 0;
    if (isConnected()) {
      const resUpdate = await Notification.updateMany(
        { user: req.user._id, read: false },
        { $set: { read: true } }
      );
      updatedCount = resUpdate.modifiedCount || 0;
    } else {
      const userIdStr = String(req.user._id);
      for (const n of mem.notifications) {
        if (String(n.user) === userIdStr && n.read === false) {
          n.read = true;
          updatedCount += 1;
        }
      }
    }

    res.json({ data: { updated: updatedCount } });
  } catch (err) {
    next(err);
  }
};
