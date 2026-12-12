const { isValidUnit, isAcademicUnit, unitHasHod } = require('../config/units');

function isHodAvailable(user) {
  return Boolean(user) && user.available !== false;
}

function getActiveHodsForDepartment(users, department) {
  if (!Array.isArray(users) || !department) return [];
  return users.filter(
    u => u && u.role === 'hod' && u.active === true && u.department === department
  );
}

function hasAnyAvailableActiveHod(activeHods, department) {
  if (!Array.isArray(activeHods) || activeHods.length === 0) return false;
  return activeHods.some(h => {
    if (!h) return false;
    if (h.role !== undefined && h.role !== 'hod') return false;
    if (h.active === false) return false;
    if (h.department !== undefined && department !== undefined && h.department !== department) {
      return false;
    }
    return h.available !== false;
  });
}

function evaluateHodAction({ actor, indent }) {
  if (!actor || !['hod', 'admin'].includes(actor.role)) {
    return {
      ok: false,
      status: 403,
      message: 'You are not authorized to perform this action.'
    };
  }

  if (!indent || indent.status !== 'REQUESTED') {
    return {
      ok: false,
      status: 409,
      message: `Cannot process an indent with status ${indent?.status}.`
    };
  }

  if (actor.role === 'hod') {
    if (!unitHasHod(indent.department)) {
      return {
        ok: false,
        status: 403,
        message: 'This request does not require Head of Department approval.'
      };
    }

    if (indent.department !== actor.department) {
      return {
        ok: false,
        status: 403,
        message: 'You can only act on requests from your own department.'
      };
    }
  }

  return { ok: true };
}

function evaluateAoAction({ actor, indent, activeHods = [] }) {
  if (!actor || !['ao', 'admin'].includes(actor.role)) {
    return {
      ok: false,
      status: 403,
      message: 'You are not authorized to perform this action.'
    };
  }

  if (!indent) {
    return {
      ok: false,
      status: 404,
      message: 'Indent not found'
    };
  }

  if (indent.status === 'HOD_APPROVED') {
    return { ok: true, skippedHod: false };
  }

  if (indent.status === 'REQUESTED') {
    if (actor.role === 'admin') {
      return { ok: true, skippedHod: isAcademicUnit(indent.department) };
    }

    if (!isValidUnit(indent.department)) {
      return {
        ok: false,
        status: 403,
        message: 'This request has an unrecognised department. Please ask an administrator to correct it.'
      };
    }

    if (!isAcademicUnit(indent.department)) {
      return { ok: true, skippedHod: false };
    }

    if (hasAnyAvailableActiveHod(activeHods, indent.department)) {
      return {
        ok: false,
        status: 403,
        message: 'The Head of Department is available. This request is awaiting HOD approval.'
      };
    }

    return { ok: true, skippedHod: true };
  }

  return {
    ok: false,
    status: 409,
    message: `Cannot process an indent with status ${indent.status}.`
  };
}

function resolveStage(indent, activeHods = []) {
  if (!indent) return null;

  if (indent.status === 'HOD_APPROVED') {
    return 'AWAITING_AO';
  }

  if (indent.status === 'REQUESTED') {
    if (!isValidUnit(indent.department)) {
      return null;
    }
    if (!isAcademicUnit(indent.department)) {
      return 'AWAITING_AO_DIRECT';
    }
    if (!hasAnyAvailableActiveHod(activeHods, indent.department)) {
      return 'AWAITING_HOD_UNAVAILABLE';
    }
    return null;
  }

  return null;
}

function validateRejectionReason(reason) {
  if (typeof reason !== 'string' || !reason.trim()) {
    return { error: 'A rejection reason is required.' };
  }
  const trimmed = reason.trim();
  if (trimmed.length > 500) {
    return { error: 'Rejection reason must be 500 characters or fewer.' };
  }
  return { reason: trimmed };
}

module.exports = {
  isHodAvailable,
  getActiveHodsForDepartment,
  hasAnyAvailableActiveHod,
  evaluateHodAction,
  evaluateAoAction,
  resolveStage,
  validateRejectionReason
};
