const { isValidUnit, isAcademicUnit } = require('../config/units');
const { isValidRole } = require('../config/roles');

function normalizeUserPlacement({ role, department, departments }) {
  if (!isValidRole(role)) {
    return { error: 'Invalid role.' };
  }

  if (role === 'ao' || role === 'storekeeper' || role === 'admin') {
    return { department: '', departments: [] };
  }

  if (role === 'hod') {
    if (department === undefined || department === null || department === '') {
      return { error: 'HOD requires a single academic department.' };
    }
    if (!isValidUnit(department)) {
      return { error: `Invalid department '${department}'.` };
    }
    if (!isAcademicUnit(department)) {
      return { error: 'HOD requires a single academic department.' };
    }
    if (Array.isArray(departments) && departments.length > 1) {
      return { error: 'HOD requires a single academic department.' };
    }
    return { department, departments: [department] };
  }

  // faculty or staff
  let rawList;
  if (departments !== undefined) {
    if (!Array.isArray(departments)) {
      return { error: 'Faculty and staff require at least one department.' };
    }
    rawList = departments;
  } else if (department !== undefined && department !== null && department !== '') {
    rawList = [department];
  } else {
    return { error: 'Faculty and staff require at least one department.' };
  }

  if (rawList.length === 0) {
    return { error: 'Faculty and staff require at least one department.' };
  }

  const deduped = [];
  for (const unit of rawList) {
    if (!isValidUnit(unit)) {
      return { error: `Invalid department '${unit}'.` };
    }
    if (!deduped.includes(unit)) {
      deduped.push(unit);
    }
  }

  return {
    department: deduped[0],
    departments: deduped
  };
}

module.exports = { normalizeUserPlacement };
