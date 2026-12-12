require('dotenv').config();
const { connectDB, disconnectDB, isConnected } = require('../config/db');
const { ACADEMIC_UNITS, isValidUnit, isAcademicUnit } = require('../config/units');
const User = require('../models/User');
const Indent = require('../models/Indent');

const SUGGESTION_MAP = {
  'computer science': 'CSE',
  'mechanical engineering': 'MECH',
  'electronics and communication engineering': 'ECE',
  'artificial intelligence and data science': 'AIDS',
  'artificial intelligence and machine learning': 'AIML',
  biotechnology: 'BioTech',
  'computer and communication engineering': 'CCE',
  'computer science and business systems': 'CSBS',
  library: 'Library',
  accounts: 'Accounting',
  accounting: 'Accounting',
  administration: 'Admin Office',
  'admin office': 'Admin Office'
};

const IN_FLIGHT_STATUSES = new Set(['REQUESTED', 'HOD_APPROVED', 'APPROVED']);

function suggestUnit(rawValue) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) return 'UNMAPPED';
  const key = rawValue.trim().toLowerCase();
  return SUGGESTION_MAP[key] || 'UNMAPPED';
}

function summarizeUser(user) {
  return {
    staffId: user.staffId,
    name: user.name,
    role: user.role
  };
}

function buildReport({ users = [], indents = [] } = {}) {
  const invalidUserDepartments = [];
  const invalidHods = [];
  const facultyStaffWithoutValidUnit = [];
  const activeHodsByUnit = new Map();

  for (const unit of ACADEMIC_UNITS) {
    activeHodsByUnit.set(unit, []);
  }

  for (const u of users) {
    const deptValues = [];
    if (typeof u.department === 'string' && u.department !== '') {
      deptValues.push(u.department);
    } else if (u.department !== undefined && u.department !== null && u.department !== '') {
      deptValues.push(String(u.department));
    }

    if (Array.isArray(u.departments)) {
      for (const d of u.departments) {
        if (d !== '' && d !== undefined && d !== null && !deptValues.includes(d)) {
          deptValues.push(d);
        }
      }
    }

    // 1. Invalid values in department / departments
    const badValues = [];
    for (const val of deptValues) {
      if (!isValidUnit(val)) {
        badValues.push({
          value: val,
          suggestedUnit: suggestUnit(val)
        });
      }
    }
    if (badValues.length > 0) {
      invalidUserDepartments.push({
        ...summarizeUser(u),
        invalidValues: badValues
      });
    }

    // 2. HOD checks (missing or non-academic unit; active HOD tracking)
    if (u.role === 'hod') {
      if (!isAcademicUnit(u.department)) {
        invalidHods.push({
          ...summarizeUser(u),
          department: u.department || '(missing)'
        });
      } else if (u.active === true) {
        activeHodsByUnit.get(u.department).push(summarizeUser(u));
      }
    }

    // 5. Faculty / staff with zero valid units
    if (u.role === 'faculty' || u.role === 'staff') {
      const candidateUnits = Array.isArray(u.departments) && u.departments.length > 0
        ? u.departments
        : (u.department ? [u.department] : []);
      const hasValid = candidateUnits.some(val => isValidUnit(val));
      if (!hasValid) {
        facultyStaffWithoutValidUnit.push(summarizeUser(u));
      }
    }
  }

  // 3 & 4. Duplicate and missing active HODs per academic unit
  const duplicateActiveHods = [];
  const missingActiveHods = [];
  for (const unit of ACADEMIC_UNITS) {
    const hods = activeHodsByUnit.get(unit) || [];
    if (hods.length > 1) {
      duplicateActiveHods.push({ unit, hods });
    } else if (hods.length === 0) {
      missingActiveHods.push({ unit });
    }
  }

  // 6. Indents with invalid department grouped by department and status
  const indentGroups = new Map();
  for (const ind of indents) {
    if (!isValidUnit(ind.department)) {
      const deptLabel = ind.department || '(missing)';
      const statusLabel = ind.status || '(unknown)';
      const key = `${deptLabel}|||${statusLabel}`;
      if (!indentGroups.has(key)) {
        indentGroups.set(key, {
          department: deptLabel,
          status: statusLabel,
          isInFlight: IN_FLIGHT_STATUSES.has(statusLabel),
          count: 0
        });
      }
      indentGroups.get(key).count += 1;
    }
  }

  const invalidIndentDepartments = Array.from(indentGroups.values()).sort((a, b) => {
    if (a.department !== b.department) return a.department.localeCompare(b.department);
    return a.status.localeCompare(b.status);
  });

  return {
    invalidUserDepartments,
    invalidHods,
    duplicateActiveHods,
    missingActiveHods,
    facultyStaffWithoutValidUnit,
    invalidIndentDepartments
  };
}

function formatReport(report) {
  const lines = [];
  lines.push('=== Department Mismatch Audit Report (Read-Only) ===');

  lines.push('\n[1] Users with unrecognized department values:');
  if (report.invalidUserDepartments.length === 0) {
    lines.push('  None');
  } else {
    for (const u of report.invalidUserDepartments) {
      const details = u.invalidValues.map(v => `'${v.value}' -> ${v.suggestedUnit}`).join(', ');
      lines.push(`  - ${u.staffId} | ${u.name} | ${u.role} | ${details}`);
    }
  }

  lines.push('\n[2] HODs with missing or non-academic unit:');
  if (report.invalidHods.length === 0) {
    lines.push('  None');
  } else {
    for (const h of report.invalidHods) {
      lines.push(`  - ${h.staffId} | ${h.name} | ${h.role} | dept: ${h.department}`);
    }
  }

  lines.push('\n[3] Academic units with duplicate active HODs:');
  if (report.duplicateActiveHods.length === 0) {
    lines.push('  None');
  } else {
    for (const entry of report.duplicateActiveHods) {
      const who = entry.hods.map(h => `${h.staffId} (${h.name}, ${h.role})`).join('; ');
      lines.push(`  - ${entry.unit}: ${who}`);
    }
  }

  lines.push('\n[4] Academic units with no active HOD:');
  if (report.missingActiveHods.length === 0) {
    lines.push('  None');
  } else {
    for (const entry of report.missingActiveHods) {
      lines.push(`  - ${entry.unit}`);
    }
  }

  lines.push('\n[5] Faculty/Staff with no valid unit:');
  if (report.facultyStaffWithoutValidUnit.length === 0) {
    lines.push('  None');
  } else {
    for (const u of report.facultyStaffWithoutValidUnit) {
      lines.push(`  - ${u.staffId} | ${u.name} | ${u.role}`);
    }
  }

  lines.push('\n[6] Indents with invalid department grouped by department & status:');
  if (report.invalidIndentDepartments.length === 0) {
    lines.push('  None');
  } else {
    for (const g of report.invalidIndentDepartments) {
      const flag = g.isInFlight ? ' [IN-FLIGHT]' : '';
      lines.push(`  - ${g.department} | ${g.status}${flag}: ${g.count}`);
    }
  }

  return lines.join('\n');
}

async function run() {
  try {
    const connected = await connectDB();
    if (!connected || !isConnected()) {
      throw new Error('Database connection unavailable.');
    }

    const [users, indents] = await Promise.all([
      User.find({}, '-passwordHash -email').lean(),
      Indent.find({}, 'indentNo department status').lean()
    ]);

    const report = buildReport({ users, indents });
    console.log(formatReport(report));
    process.exitCode = 0;
  } catch (err) {
    console.error('[Report Error]', err.message);
    process.exitCode = 1;
  } finally {
    await disconnectDB();
  }
}

if (require.main === module) {
  run();
}

module.exports = {
  SUGGESTION_MAP,
  suggestUnit,
  buildReport,
  formatReport
};
