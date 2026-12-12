const mongoose = require('mongoose');
const { isConnected } = require('../config/db');
const { UNIT_NAMES, isValidUnit } = require('../config/units');
const Indent = require('../models/Indent');
const Item = require('../models/Item');
const StockTransaction = require('../models/StockTransaction');
const User = require('../models/User');
const { mem } = require('../services/store');
const { logAction } = require('../services/auditService');
const {
  notifyIndentCreated,
  notifyHodApproved,
  notifyAoApproved,
  notifyIndentRejected,
  notifyIndentIssued
} = require('../services/notificationService');
const { generateIndentNumber, resyncMongoCounter } = require('../utils/indentNumber');
const {
  getActiveHodsForDepartment,
  evaluateHodAction,
  evaluateAoAction,
  resolveStage,
  validateRejectionReason
} = require('../services/indentWorkflow');

const INDENT_STATUSES = ['REQUESTED', 'HOD_APPROVED', 'APPROVED', 'ISSUED', 'REJECTED', 'CANCELLED'];

const INDENT_POPULATE = [
  { path: 'requester', select: 'name staffId department email' },
  { path: 'hodApprovedBy', select: 'name staffId department' },
  { path: 'aoApprovedBy', select: 'name staffId department' },
  { path: 'rejectedBy', select: 'name staffId department' },
  { path: 'issuedBy', select: 'name staffId department' }
];

function getIdString(val) {
  if (!val) return '';
  if (typeof val === 'object' && val._id !== undefined) return String(val._id);
  return String(val);
}

function populateUserSummary(val, includeEmail = false) {
  if (!val) return null;
  if (typeof val === 'object' && val.staffId !== undefined) {
    const summary = {
      _id: val._id,
      name: val.name,
      staffId: val.staffId,
      department: val.department ?? ''
    };
    if (includeEmail && val.email !== undefined) {
      summary.email = val.email;
    }
    return summary;
  }

  const found = mem.users.find(u => String(u._id) === String(val));
  if (found) {
    const summary = {
      _id: found._id,
      name: found.name,
      staffId: found.staffId,
      department: found.department ?? ''
    };
    if (includeEmail && found.email !== undefined) {
      summary.email = found.email;
    }
    return summary;
  }

  return includeEmail ? val : null;
}

function serializeIndent(doc, { populateRequester = true } = {}) {
  if (!doc) return null;
  const raw = doc.toObject ? doc.toObject() : { ...doc };

  const out = {
    _id: raw._id,
    indentNo: raw.indentNo,
    status: raw.status,
    department: raw.department,
    requester: populateRequester
      ? populateUserSummary(raw.requester, true)
      : (typeof raw.requester === 'object' && raw.requester?._id ? raw.requester._id : raw.requester),
    items: Array.isArray(raw.items)
      ? raw.items.map(it => ({
        item: it.item,
        nameSnapshot: it.nameSnapshot,
        unit: it.unit,
        qtyRequested: it.qtyRequested,
        qtyIssued: it.qtyIssued || 0
      }))
      : [],
    confirmation: raw.confirmation,
    remarks: raw.remarks !== undefined ? raw.remarks : '',
    hodApprovedBy: populateUserSummary(raw.hodApprovedBy, false),
    hodApprovedAt: raw.hodApprovedAt || null,
    aoApprovedBy: populateUserSummary(raw.aoApprovedBy, false),
    aoApprovedAt: raw.aoApprovedAt || null,
    rejectedBy: populateUserSummary(raw.rejectedBy, false),
    rejectedAt: raw.rejectedAt || null,
    rejectedStage: raw.rejectedStage || null,
    rejectionReason: raw.rejectionReason || null,
    issuedBy: populateUserSummary(raw.issuedBy, false),
    issuedAt: raw.issuedAt || null,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt
  };

  if (raw.urgency !== undefined) out.urgency = raw.urgency;
  if (raw.neededWithin !== undefined) out.neededWithin = raw.neededWithin;
  if (raw.neededBy !== undefined) out.neededBy = raw.neededBy;
  if (raw.purpose !== undefined) out.purpose = raw.purpose;
  if (raw.notes !== undefined) out.notes = raw.notes;

  return out;
}

async function transitionIndent({ id, fromStatus, set }) {
  if (isConnected()) {
    const statusFilter = Array.isArray(fromStatus) ? { $in: fromStatus } : fromStatus;
    return Indent.findOneAndUpdate(
      { _id: id, status: statusFilter },
      { $set: set },
      { new: true }
    ).populate(INDENT_POPULATE);
  }

  const ind = mem.indents.find(i => i._id === id || i.indentNo === id);
  if (!ind) return null;

  const allowed = Array.isArray(fromStatus) ? fromStatus.includes(ind.status) : ind.status === fromStatus;
  if (!allowed) return null;

  Object.assign(ind, set, { updatedAt: new Date() });
  return ind;
}

async function findIndentByIdRaw(id) {
  if (isConnected()) {
    return Indent.findById(id);
  }
  return mem.indents.find(i => i._id === id || i.indentNo === id) || null;
}

async function getActiveHodsByDepartment(department) {
  if (isConnected()) {
    const query = { role: 'hod', active: true };
    if (department !== undefined) query.department = department;
    return User.find(query).select('_id department available role active').lean();
  }
  const activeHods = mem.users.filter(u => u.role === 'hod' && u.active === true);
  return department !== undefined ? getActiveHodsForDepartment(activeHods, department) : activeHods;
}

function resolveUserIndentDepartment(user, bodyDepartment) {
  let allowedUnits = [];
  if (user.role === 'ao' || user.role === 'admin') {
    allowedUnits = UNIT_NAMES;
  } else if (user.role === 'hod') {
    allowedUnits = isValidUnit(user.department) ? [user.department] : [];
  } else {
    const fromArray = Array.isArray(user.departments) ? user.departments.filter(isValidUnit) : [];
    if (fromArray.length > 0) {
      allowedUnits = fromArray;
    } else if (isValidUnit(user.department)) {
      allowedUnits = [user.department];
    }
  }

  if (allowedUnits.length === 0) {
    return {
      status: 400,
      error: 'Your account has no valid department. Please contact the administrator.'
    };
  }

  if (bodyDepartment !== undefined) {
    if (typeof bodyDepartment !== 'string' || !isValidUnit(bodyDepartment)) {
      return {
        status: 400,
        error: `Invalid department '${bodyDepartment}'.`
      };
    }
    if (!allowedUnits.includes(bodyDepartment)) {
      return {
        status: 403,
        error: 'You do not belong to that department.'
      };
    }
    return { department: bodyDepartment };
  }

  if (allowedUnits.length === 1) {
    return { department: allowedUnits[0] };
  }

  return {
    status: 400,
    error: 'department is required.'
  };
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ALLOWED_URGENCIES = {
  urgent: 'Urgent',
  normal: 'Normal',
  'not urgent': 'Not urgent'
};

function normalizeUrgency(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return { provided: false, value: undefined };
  }
  if (typeof value !== 'string') {
    return { provided: true, error: 'Invalid urgency value. Allowed values: Urgent, Normal, Not urgent' };
  }
  const key = value.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  const normalized = ALLOWED_URGENCIES[key];
  if (!normalized) {
    return { provided: true, error: 'Invalid urgency value. Allowed values: Urgent, Normal, Not urgent' };
  }
  return { provided: true, value: normalized };
}

const MONTH_MAP = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12
};

function isValidCalendarDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

function normalizeNeededBy(value) {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return { provided: false, value: undefined };
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return { provided: true, error: 'Invalid neededBy date' };
    }
    return { provided: true, value };
  }
  if (typeof value !== 'string') {
    return { provided: true, error: 'Invalid neededBy date' };
  }

  const raw = value.trim();

  // 1. ISO date-only: YYYY-MM-DD
  const isoDateMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      return { provided: true, error: 'Invalid neededBy date' };
    }
    return { provided: true, value: new Date(Date.UTC(year, month - 1, day)) };
  }

  // 2. ISO datetime: YYYY-MM-DDTHH:mm:ss(.sss)?(Z|[+-]HH:MM)
  const isoDateTimeMatch = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/
  );
  if (isoDateTimeMatch) {
    const year = Number(isoDateTimeMatch[1]);
    const month = Number(isoDateTimeMatch[2]);
    const day = Number(isoDateTimeMatch[3]);
    const hour = Number(isoDateTimeMatch[4]);
    const minute = Number(isoDateTimeMatch[5]);
    const second = Number(isoDateTimeMatch[6]);
    if (
      !isValidCalendarDate(year, month, day) ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      return { provided: true, error: 'Invalid neededBy date' };
    }
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      return { provided: true, error: 'Invalid neededBy date' };
    }
    return { provided: true, value: parsed };
  }

  // 3. Human-readable en-GB format used by mobile-app: e.g. "28 Nov 2026"
  const humanMatch = raw.match(/^(\d{1,2})\s+([A-Za-z]{3,4})\s+(\d{4})$/);
  if (humanMatch) {
    const day = Number(humanMatch[1]);
    const month = MONTH_MAP[humanMatch[2].toLowerCase()];
    const year = Number(humanMatch[3]);
    if (!month || !isValidCalendarDate(year, month, day)) {
      return { provided: true, error: 'Invalid neededBy date' };
    }
    return { provided: true, value: new Date(Date.UTC(year, month - 1, day)) };
  }

  return { provided: true, error: 'Invalid neededBy date' };
}

function normalizeOptionalText(value, fieldName) {
  if (value === undefined || value === null) {
    return { provided: false, value: undefined };
  }
  if (typeof value !== 'string') {
    return { provided: true, error: `${fieldName} must be a string` };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { provided: false, value: undefined };
  }
  return { provided: true, value: trimmed };
}

function parseLegacyRemarks(remarks) {
  if (typeof remarks !== 'string' || !remarks.trim()) {
    return {};
  }

  const parsed = {};
  const parts = remarks.split(/\s*\|\s*/);

  for (const part of parts) {
    const colonIdx = part.indexOf(':');
    if (colonIdx === -1) continue;

    const key = part.substring(0, colonIdx).trim().toLowerCase();
    const val = part.substring(colonIdx + 1).trim();
    if (!val) continue;

    if (key === 'urgency') {
      const res = normalizeUrgency(val);
      if (res.provided && !res.error) parsed.urgency = res.value;
    } else if (key === 'needed by' || key === 'neededby') {
      const match = val.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
      const dateStr = match ? match[1].trim() : val;
      const withinStr = match ? match[2].trim() : null;

      const dateRes = normalizeNeededBy(dateStr);
      if (dateRes.provided && !dateRes.error) parsed.neededBy = dateRes.value;
      if (withinStr) parsed.neededWithin = withinStr;
    } else if (key === 'needed within' || key === 'neededwithin') {
      parsed.neededWithin = val;
    } else if (key === 'purpose') {
      parsed.purpose = val;
    } else if (key === 'notes') {
      parsed.notes = val;
    }
  }

  return parsed;
}

exports.createIndent = async (req, res, next) => {
  try {
    const { items, confirmation, remarks, urgency, neededWithin, neededBy, purpose, notes, department } = req.body;

    const deptRes = resolveUserIndentDepartment(req.user, department);
    if (deptRes.error) {
      return res.status(deptRes.status).json({ message: deptRes.error });
    }
    const resolvedDepartment = deptRes.department;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: 'At least one item is required in the indent' });
    }

    const urgencyRes = normalizeUrgency(urgency);
    if (urgencyRes.error) {
      return res.status(400).json({ message: urgencyRes.error });
    }

    const neededByRes = normalizeNeededBy(neededBy);
    if (neededByRes.error) {
      return res.status(400).json({ message: neededByRes.error });
    }

    const neededWithinRes = normalizeOptionalText(neededWithin, 'neededWithin');
    if (neededWithinRes.error) {
      return res.status(400).json({ message: neededWithinRes.error });
    }

    const purposeRes = normalizeOptionalText(purpose, 'purpose');
    if (purposeRes.error) {
      return res.status(400).json({ message: purposeRes.error });
    }

    const notesRes = normalizeOptionalText(notes, 'notes');
    if (notesRes.error) {
      return res.status(400).json({ message: notesRes.error });
    }

    const parsedRemarks = parseLegacyRemarks(remarks);
    const optionalFields = {};

    const finalUrgency = urgencyRes.provided ? urgencyRes.value : parsedRemarks.urgency;
    const finalNeededWithin = neededWithinRes.provided ? neededWithinRes.value : parsedRemarks.neededWithin;
    const finalNeededBy = neededByRes.provided ? neededByRes.value : parsedRemarks.neededBy;
    const finalPurpose = purposeRes.provided ? purposeRes.value : parsedRemarks.purpose;
    const finalNotes = notesRes.provided ? notesRes.value : parsedRemarks.notes;

    if (finalUrgency !== undefined) optionalFields.urgency = finalUrgency;
    if (finalNeededWithin !== undefined) optionalFields.neededWithin = finalNeededWithin;
    if (finalNeededBy !== undefined) optionalFields.neededBy = finalNeededBy;
    if (finalPurpose !== undefined) optionalFields.purpose = finalPurpose;
    if (finalNotes !== undefined) optionalFields.notes = finalNotes;

    const rawDeviceId = confirmation?.deviceId ?? req.body.deviceId;
    const cleanDeviceId = typeof rawDeviceId === 'string' ? rawDeviceId.trim() : '';

    if (!cleanDeviceId) {
      await logAction({
        actorId: req.user._id,
        action: 'INDENT_CREATE_DENIED',
        details: { reason: 'Missing deviceId' },
        req
      });
      return res.status(403).json({
        message: 'A registered and approved device is required to create an indent'
      });
    }

    const userDevices = Array.isArray(req.user?.devices) ? req.user.devices : [];
    const registeredDevice = userDevices.find(d => d.deviceId === cleanDeviceId);

    if (!registeredDevice) {
      await logAction({
        actorId: req.user._id,
        action: 'INDENT_CREATE_DENIED',
        details: { reason: 'Unknown or unowned device', deviceId: cleanDeviceId },
        req
      });
      return res.status(403).json({
        message: 'Device is not registered to the authenticated user'
      });
    }

    if (registeredDevice.approved !== true) {
      await logAction({
        actorId: req.user._id,
        action: 'INDENT_CREATE_DENIED',
        details: { reason: 'Unapproved device', deviceId: cleanDeviceId },
        req
      });
      return res.status(403).json({
        message: 'Device is not approved by an administrator'
      });
    }

    const processedItems = [];

    for (const entry of items) {
      const { itemId, quantity } = entry;
      const qty = Number(quantity);
      if (!itemId || !qty || qty <= 0) {
        return res.status(400).json({ message: 'Invalid item selection or requested quantity' });
      }

      let dbItem = null;
      if (isConnected()) {
        dbItem = await Item.findById(itemId);
      } else {
        dbItem = mem.items.find(i => i._id === itemId);
      }

      if (!dbItem || !dbItem.active) {
        return res.status(400).json({ message: `Item with ID ${itemId} is unavailable or inactive` });
      }

      if (dbItem.maxPerIndent && qty > dbItem.maxPerIndent) {
        return res.status(400).json({
          message: `Requested quantity for '${dbItem.name}' (${qty}) exceeds maximum allowed per indent (${dbItem.maxPerIndent})`
        });
      }

      processedItems.push({
        item: dbItem._id,
        nameSnapshot: dbItem.name,
        unit: dbItem.unit,
        qtyRequested: qty,
        qtyIssued: 0
      });
    }

    const confRecord = {
      method: confirmation?.method || 'biometric',
      at: confirmation?.at || new Date(),
      deviceId: cleanDeviceId
    };

    let indentNo = '';
    let createdIndent = null;

    if (isConnected()) {
      for (let attempt = 0; attempt < 3; attempt++) {
        indentNo = await generateIndentNumber();
        try {
          createdIndent = await Indent.create({
            indentNo,
            requester: req.user._id,
            department: resolvedDepartment,
            items: processedItems,
            status: 'REQUESTED',
            confirmation: confRecord,
            hodSkipped: false,
            ...optionalFields,
            remarks: remarks || ''
          });
          break;
        } catch (err) {
          const isDupIndentNo =
            err &&
            err.code === 11000 &&
            (err.keyPattern?.indentNo || (err.message && err.message.includes('indentNo')));
          if (isDupIndentNo && attempt < 2) {
            await resyncMongoCounter();
            continue;
          }
          throw err;
        }
      }
    } else {
      indentNo = await generateIndentNumber();
      createdIndent = {
        _id: 'ind' + Date.now() + Math.random().toString(36).slice(2, 5),
        indentNo,
        requester: req.user._id,
        department: resolvedDepartment,
        items: processedItems,
        status: 'REQUESTED',
        confirmation: confRecord,
        hodApprovedBy: null,
        hodApprovedAt: null,
        aoApprovedBy: null,
        aoApprovedAt: null,
        rejectedBy: null,
        rejectedAt: null,
        rejectedStage: null,
        rejectionReason: null,
        hodSkipped: false,
        issuedBy: null,
        issuedAt: null,
        ...optionalFields,
        remarks: remarks || '',
        createdAt: new Date(),
        updatedAt: new Date()
      };
      mem.indents.unshift(createdIndent);
    }

    await logAction({
      actorId: req.user._id,
      action: 'INDENT_CREATE',
      details: {
        indentNo,
        department: resolvedDepartment,
        itemCount: processedItems.length,
        method: confRecord.method,
        deviceId: confRecord.deviceId
      },
      req
    });

    await notifyIndentCreated({ indent: createdIndent, actorId: req.user._id });

    res.status(201).json({
      data: serializeIndent(createdIndent, { populateRequester: false })
    });
  } catch (err) {
    next(err);
  }
};

exports.getMyIndents = async (req, res, next) => {
  try {
    let indents = [];
    if (isConnected()) {
      indents = await Indent.find({ requester: req.user._id })
        .populate(INDENT_POPULATE)
        .sort({ createdAt: -1 });
    } else {
      indents = mem.indents
        .filter(ind => getIdString(ind.requester) === String(req.user._id))
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }

    const serialized = indents.map(ind => serializeIndent(ind));
    res.json({ data: serialized, total: serialized.length });
  } catch (err) {
    next(err);
  }
};

exports.getAllIndents = async (req, res, next) => {
  try {
    for (const [key, val] of Object.entries(req.query || {})) {
      if (key.includes('[') || key.includes(']') || key.includes('$') || typeof val !== 'string') {
        return res.status(400).json({ message: 'Invalid query parameter' });
      }
    }

    const { status, department, search } = req.query;

    if (status !== undefined) {
      if (typeof status !== 'string' || !INDENT_STATUSES.includes(status)) {
        return res.status(400).json({ message: 'Invalid status filter' });
      }
    }

    if (department !== undefined) {
      if (typeof department !== 'string' || !isValidUnit(department)) {
        return res.status(400).json({ message: `Invalid department '${department}'.` });
      }
    }

    if (search !== undefined && typeof search !== 'string') {
      return res.status(400).json({ message: 'Invalid search filter' });
    }

    let indents = [];

    if (isConnected()) {
      const query = {};
      if (status) query.status = status;

      if (req.user.role === 'hod') {
        if (department && department !== req.user.department) {
          return res.json({ data: [], total: 0 });
        }
        query.department = req.user.department;
      } else if (department) {
        query.department = department;
      }

      if (search) {
        query.indentNo = { $regex: escapeRegex(search), $options: 'i' };
      }

      indents = await Indent.find(query)
        .populate(INDENT_POPULATE)
        .sort({ createdAt: -1 });
    } else {
      indents = mem.indents
        .filter(ind => {
          if (status && ind.status !== status) return false;
          if (req.user.role === 'hod' && ind.department !== req.user.department) return false;
          if (department && ind.department !== department) return false;
          if (search && !String(ind.indentNo || '').toLowerCase().includes(search.toLowerCase())) return false;
          return true;
        })
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }

    const serialized = indents.map(ind => serializeIndent(ind));
    res.json({ data: serialized, total: serialized.length });
  } catch (err) {
    next(err);
  }
};

exports.getPendingAoIndents = async (req, res, next) => {
  try {
    let candidates = [];
    if (isConnected()) {
      candidates = await Indent.find({ status: { $in: ['REQUESTED', 'HOD_APPROVED'] } })
        .populate(INDENT_POPULATE)
        .sort({ createdAt: 1 });
    } else {
      candidates = mem.indents
        .filter(ind => ind.status === 'REQUESTED' || ind.status === 'HOD_APPROVED')
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    }

    const activeHods = await getActiveHodsByDepartment();
    const results = [];

    for (const ind of candidates) {
      const deptHods = getActiveHodsForDepartment(activeHods, ind.department);
      const stage = resolveStage(ind, deptHods);
      if (!stage) continue;

      const evalRes = evaluateAoAction({
        actor: req.user,
        indent: ind,
        activeHods: deptHods
      });

      results.push({
        ...serializeIndent(ind),
        stage,
        canApprove: Boolean(evalRes.ok)
      });
    }

    res.json({ data: results, total: results.length });
  } catch (err) {
    next(err);
  }
};

exports.hodApproveIndent = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid indent ID' });
    }

    const indent = await findIndentByIdRaw(id);
    if (!indent) return res.status(404).json({ message: 'Indent not found' });

    const evalRes = evaluateHodAction({ actor: req.user, indent });
    if (!evalRes.ok) {
      return res.status(evalRes.status).json({ message: evalRes.message });
    }

    const updated = await transitionIndent({
      id: indent._id,
      fromStatus: 'REQUESTED',
      set: {
        status: 'HOD_APPROVED',
        hodApprovedBy: req.user._id,
        hodApprovedAt: new Date()
      }
    });

    if (!updated) {
      const current = await findIndentByIdRaw(id);
      if (!current) return res.status(404).json({ message: 'Indent not found' });
      return res.status(409).json({ message: `Cannot process an indent with status ${current.status}.` });
    }

    const selfApproved = getIdString(indent.requester) === String(req.user._id);

    await logAction({
      actorId: req.user._id,
      action: 'INDENT_HOD_APPROVE',
      details: {
        indentNo: updated.indentNo,
        department: updated.department,
        selfApproved
      },
      req
    });

    await notifyHodApproved({ indent: updated, actorId: req.user._id });

    const serialized = serializeIndent(updated);
    res.json({
      data: {
        message: `Indent ${serialized.indentNo} approved by HOD`,
        indent: serialized
      }
    });
  } catch (err) {
    next(err);
  }
};

async function executeHodReject(req, res, next, rawReason) {
  try {
    const { id } = req.params;
    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid indent ID' });
    }

    const indent = await findIndentByIdRaw(id);
    if (!indent) return res.status(404).json({ message: 'Indent not found' });

    const evalRes = evaluateHodAction({ actor: req.user, indent });
    if (!evalRes.ok) {
      return res.status(evalRes.status).json({ message: evalRes.message });
    }

    const reasonRes = validateRejectionReason(rawReason);
    if (reasonRes.error) {
      return res.status(400).json({ message: reasonRes.error });
    }

    const updated = await transitionIndent({
      id: indent._id,
      fromStatus: 'REQUESTED',
      set: {
        status: 'REJECTED',
        rejectedBy: req.user._id,
        rejectedAt: new Date(),
        rejectedStage: 'HOD',
        rejectionReason: reasonRes.reason
      }
    });

    if (!updated) {
      const current = await findIndentByIdRaw(id);
      if (!current) return res.status(404).json({ message: 'Indent not found' });
      return res.status(409).json({ message: `Cannot process an indent with status ${current.status}.` });
    }

    const selfRejected = getIdString(indent.requester) === String(req.user._id);

    await logAction({
      actorId: req.user._id,
      action: 'INDENT_REJECT',
      details: {
        indentNo: updated.indentNo,
        department: updated.department,
        stage: 'HOD',
        selfRejected,
        reason: reasonRes.reason
      },
      req
    });

    await notifyIndentRejected({
      indent: updated,
      stage: 'HOD',
      reason: reasonRes.reason,
      actorId: req.user._id
    });

    const serialized = serializeIndent(updated);
    res.json({
      data: {
        message: `Indent ${serialized.indentNo} rejected`,
        indent: serialized
      }
    });
  } catch (err) {
    next(err);
  }
}

exports.hodRejectIndent = async (req, res, next) => {
  return executeHodReject(req, res, next, req.body?.reason);
};

exports.aoApproveIndent = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid indent ID' });
    }

    const indent = await findIndentByIdRaw(id);
    if (!indent) return res.status(404).json({ message: 'Indent not found' });

    const activeHods = await getActiveHodsByDepartment(indent.department);
    const evalRes = evaluateAoAction({ actor: req.user, indent, activeHods });
    if (!evalRes.ok) {
      return res.status(evalRes.status).json({ message: evalRes.message });
    }

    const setPayload = {
      status: 'APPROVED',
      aoApprovedBy: req.user._id,
      aoApprovedAt: new Date()
    };
    if (evalRes.skippedHod) {
      setPayload.hodSkipped = true;
    }

    const updated = await transitionIndent({
      id: indent._id,
      fromStatus: indent.status,
      set: setPayload
    });

    if (!updated) {
      const current = await findIndentByIdRaw(id);
      if (!current) return res.status(404).json({ message: 'Indent not found' });
      return res.status(409).json({ message: `Cannot process an indent with status ${current.status}.` });
    }

    const selfApproved = getIdString(indent.requester) === String(req.user._id);

    await logAction({
      actorId: req.user._id,
      action: 'INDENT_AO_APPROVE',
      details: {
        indentNo: updated.indentNo,
        department: updated.department,
        skippedHod: Boolean(evalRes.skippedHod),
        selfApproved
      },
      req
    });

    await notifyAoApproved({ indent: updated, actorId: req.user._id });

    const serialized = serializeIndent(updated);
    res.json({
      data: {
        message: `Indent ${serialized.indentNo} approved by AO`,
        indent: serialized
      }
    });
  } catch (err) {
    next(err);
  }
};

async function executeAoReject(req, res, next, rawReason) {
  try {
    const { id } = req.params;
    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid indent ID' });
    }

    const indent = await findIndentByIdRaw(id);
    if (!indent) return res.status(404).json({ message: 'Indent not found' });

    const activeHods = await getActiveHodsByDepartment(indent.department);
    const evalRes = evaluateAoAction({ actor: req.user, indent, activeHods });
    if (!evalRes.ok) {
      return res.status(evalRes.status).json({ message: evalRes.message });
    }

    const reasonRes = validateRejectionReason(rawReason);
    if (reasonRes.error) {
      return res.status(400).json({ message: reasonRes.error });
    }

    const updated = await transitionIndent({
      id: indent._id,
      fromStatus: indent.status,
      set: {
        status: 'REJECTED',
        rejectedBy: req.user._id,
        rejectedAt: new Date(),
        rejectedStage: 'AO',
        rejectionReason: reasonRes.reason
      }
    });

    if (!updated) {
      const current = await findIndentByIdRaw(id);
      if (!current) return res.status(404).json({ message: 'Indent not found' });
      return res.status(409).json({ message: `Cannot process an indent with status ${current.status}.` });
    }

    const selfRejected = getIdString(indent.requester) === String(req.user._id);

    await logAction({
      actorId: req.user._id,
      action: 'INDENT_REJECT',
      details: {
        indentNo: updated.indentNo,
        department: updated.department,
        stage: 'AO',
        selfRejected,
        reason: reasonRes.reason
      },
      req
    });

    await notifyIndentRejected({
      indent: updated,
      stage: 'AO',
      reason: reasonRes.reason,
      actorId: req.user._id
    });

    const serialized = serializeIndent(updated);
    res.json({
      data: {
        message: `Indent ${serialized.indentNo} rejected`,
        indent: serialized
      }
    });
  } catch (err) {
    next(err);
  }
}

exports.aoRejectIndent = async (req, res, next) => {
  return executeAoReject(req, res, next, req.body?.reason);
};

exports.aliasRejectIndent = async (req, res, next) => {
  try {
    const rawReason = req.body?.reason !== undefined ? req.body.reason : req.body?.remarks;

    if (req.user.role === 'ao') {
      return executeAoReject(req, res, next, rawReason);
    }

    if (req.user.role === 'hod') {
      return executeHodReject(req, res, next, rawReason);
    }

    // admin routes by current status: HOD_APPROVED -> AO stage, otherwise HOD stage
    const { id } = req.params;
    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid indent ID' });
    }
    const indent = await findIndentByIdRaw(id);
    if (!indent) return res.status(404).json({ message: 'Indent not found' });

    if (indent.status === 'HOD_APPROVED') {
      return executeAoReject(req, res, next, rawReason);
    }
    return executeHodReject(req, res, next, rawReason);
  } catch (err) {
    next(err);
  }
};

exports.issueIndent = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { itemsIssued, remarks } = req.body || {};

    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid indent ID' });
    }

    const indent = await findIndentByIdRaw(id);
    if (!indent) {
      return res.status(404).json({ message: 'Indent not found' });
    }

    if (indent.status === 'ISSUED') {
      return res.status(409).json({ message: 'Indent has already been issued' });
    }
    if (indent.status !== 'APPROVED') {
      return res.status(409).json({ message: `Cannot issue an indent with status ${indent.status}.` });
    }

    const indentItemMap = new Map(indent.items.map(it => [String(it.item), it]));
    const overrideMap = new Map();

    if (itemsIssued !== undefined) {
      if (!Array.isArray(itemsIssued)) {
        return res.status(400).json({ message: 'itemsIssued must be an array' });
      }
      if (itemsIssued.length === 0) {
        return res.status(400).json({ message: 'Nothing to issue.' });
      }
      for (const entry of itemsIssued) {
        if (!entry || entry.itemId === undefined || entry.itemId === null) {
          return res.status(400).json({ message: 'Each itemsIssued entry requires itemId' });
        }
        const key = String(entry.itemId);
        if (!indentItemMap.has(key)) {
          return res.status(400).json({ message: `Item ${key} is not on this indent` });
        }
        if (overrideMap.has(key)) {
          return res.status(400).json({ message: `Duplicate itemId in itemsIssued: ${key}` });
        }
        const qty = entry.qtyIssued;
        const matchedItem = indentItemMap.get(key);
        if (!Number.isInteger(qty) || qty < 0 || qty > matchedItem.qtyRequested) {
          return res.status(400).json({
            message: `qtyIssued for '${matchedItem.nameSnapshot}' must be an integer between 0 and ${matchedItem.qtyRequested}`
          });
        }
        overrideMap.set(key, qty);
      }
    }

    const originalItems = indent.items.map(it => ({
      item: it.item,
      nameSnapshot: it.nameSnapshot,
      unit: it.unit,
      qtyRequested: it.qtyRequested,
      qtyIssued: it.qtyIssued || 0
    }));
    const originalRemarks = indent.remarks;

    const plannedItems = originalItems.map(it => {
      const key = String(it.item);
      const qtyIssued = itemsIssued !== undefined
        ? (overrideMap.has(key) ? overrideMap.get(key) : 0)
        : it.qtyRequested;
      return {
        ...it,
        qtyIssued
      };
    });

    const totalToIssue = plannedItems.reduce((sum, it) => sum + it.qtyIssued, 0);
    if (totalToIssue <= 0) {
      return res.status(400).json({ message: 'Nothing to issue.' });
    }

    // 1. Atomically claim indent APPROVED -> ISSUED before stock deductions
    const claimed = await transitionIndent({
      id: indent._id,
      fromStatus: 'APPROVED',
      set: {
        status: 'ISSUED',
        issuedBy: req.user._id,
        issuedAt: new Date(),
        items: plannedItems,
        ...(remarks ? { remarks } : {})
      }
    });

    if (!claimed) {
      const current = await findIndentByIdRaw(id);
      if (!current) return res.status(404).json({ message: 'Indent not found' });
      if (current.status === 'ISSUED') {
        return res.status(409).json({ message: 'Indent has already been issued' });
      }
      return res.status(409).json({ message: `Cannot issue an indent with status ${current.status}.` });
    }

    // 2. Deduct stock item by item; roll back everything if any deduction fails
    const deducted = [];
    let failedItemName = null;

    for (const itemEntry of plannedItems) {
      const issueQty = itemEntry.qtyIssued;
      if (issueQty <= 0) continue;

      if (isConnected()) {
        const updatedItem = await Item.findOneAndUpdate(
          { _id: itemEntry.item, stock: { $gte: issueQty } },
          { $inc: { stock: -issueQty } },
          { new: true }
        );
        if (!updatedItem) {
          failedItemName = itemEntry.nameSnapshot;
          break;
        }
        deducted.push({
          item: itemEntry.item,
          qty: issueQty,
          balanceAfter: updatedItem.stock,
          nameSnapshot: itemEntry.nameSnapshot
        });
      } else {
        const itemIdx = mem.items.findIndex(i => i._id === itemEntry.item);
        if (itemIdx === -1 || mem.items[itemIdx].stock < issueQty) {
          failedItemName = itemEntry.nameSnapshot;
          break;
        }
        mem.items[itemIdx].stock -= issueQty;
        deducted.push({
          item: itemEntry.item,
          itemIdx,
          qty: issueQty,
          balanceAfter: mem.items[itemIdx].stock,
          nameSnapshot: itemEntry.nameSnapshot
        });
      }
    }

    if (failedItemName) {
      // Roll back deducted stock
      for (const d of deducted) {
        if (isConnected()) {
          await Item.updateOne({ _id: d.item }, { $inc: { stock: d.qty } });
        } else {
          mem.items[d.itemIdx].stock += d.qty;
        }
      }

      // Revert claim ISSUED -> APPROVED
      await transitionIndent({
        id: indent._id,
        fromStatus: 'ISSUED',
        set: {
          status: 'APPROVED',
          issuedBy: null,
          issuedAt: null,
          items: originalItems,
          remarks: originalRemarks
        }
      });

      return res.status(400).json({
        message: `Concurrent inventory conflict or insufficient stock for '${failedItemName}'. Requisition aborted.`
      });
    }

    // 3. Write ledger rows only after all deductions succeed
    for (const d of deducted) {
      if (isConnected()) {
        await StockTransaction.create({
          item: d.item,
          change: -d.qty,
          type: 'ISSUE',
          reference: claimed.indentNo,
          balanceAfter: d.balanceAfter,
          by: req.user._id,
          at: new Date()
        });
      } else {
        mem.stockTransactions.unshift({
          _id: 'st' + Date.now() + Math.random().toString(36).slice(2, 6),
          item: d.item,
          change: -d.qty,
          type: 'ISSUE',
          reference: claimed.indentNo,
          balanceAfter: d.balanceAfter,
          by: req.user._id,
          at: new Date()
        });
      }
    }

    await logAction({
      actorId: req.user._id,
      action: 'INDENT_ISSUE',
      details: { indentNo: claimed.indentNo, issuedBy: req.user.staffId },
      req
    });

    await notifyIndentIssued({ indent: claimed, actorId: req.user._id });

    const serialized = serializeIndent(claimed);
    res.json({
      data: {
        message: `Indent ${serialized.indentNo} successfully issued`,
        indent: serialized
      }
    });
  } catch (err) {
    next(err);
  }
};

exports.cancelIndent = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (isConnected() && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid indent ID' });
    }

    const indent = await findIndentByIdRaw(id);
    if (!indent) return res.status(404).json({ message: 'Indent not found' });

    const requesterId = getIdString(indent.requester);
    if (requesterId !== String(req.user._id) && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'You are not authorized to cancel this indent' });
    }

    const cancellableStatuses = ['REQUESTED', 'HOD_APPROVED', 'APPROVED'];
    if (!cancellableStatuses.includes(indent.status)) {
      return res.status(409).json({ message: `Cannot cancel an indent with status ${indent.status}.` });
    }

    const cancelled = await transitionIndent({
      id: indent._id,
      fromStatus: cancellableStatuses,
      set: {
        status: 'CANCELLED',
        ...(req.body?.remarks ? { remarks: req.body.remarks } : {})
      }
    });

    if (!cancelled) {
      const current = await findIndentByIdRaw(id);
      if (!current) return res.status(404).json({ message: 'Indent not found' });
      return res.status(409).json({ message: `Cannot cancel an indent with status ${current.status}.` });
    }

    await logAction({
      actorId: req.user._id,
      action: 'INDENT_CANCEL',
      details: { indentNo: cancelled.indentNo },
      req
    });

    const serialized = serializeIndent(cancelled);
    res.json({
      data: {
        message: `Indent ${serialized.indentNo} cancelled`,
        indent: serialized
      }
    });
  } catch (err) {
    next(err);
  }
};
