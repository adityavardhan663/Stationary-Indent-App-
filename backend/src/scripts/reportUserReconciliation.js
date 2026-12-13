require('dotenv').config();
const { connectDB, disconnectDB, isConnected } = require('../config/db');
const { ACADEMIC_UNITS, isValidUnit, isAcademicUnit } = require('../config/units');
const { isValidRole } = require('../config/roles');
const User = require('../models/User');

const AUTHORITATIVE_ACCOUNTS = [
  {
    staffId: 'EMP001',
    name: 'Dr. Ramesh Sharma (Admin)',
    role: 'admin',
    department: '',
    departments: []
  },
  {
    staffId: 'SK001',
    name: 'Rajesh Kumar (Storekeeper)',
    role: 'storekeeper',
    department: '',
    departments: []
  },
  {
    staffId: 'AO01',
    name: 'AO Officer',
    role: 'ao',
    department: '',
    departments: []
  },
  {
    staffId: 'HOD01',
    name: 'Dr. Ananya Rao',
    role: 'hod',
    department: 'CSE',
    departments: ['CSE']
  },
  {
    staffId: 'HOD02',
    name: 'Dr. Vikram Menon',
    role: 'hod',
    department: 'ECE',
    departments: ['ECE']
  },
  {
    staffId: 'F1234',
    name: 'Aditya Vardhan',
    role: 'hod',
    department: 'MECH',
    departments: ['MECH']
  },
  {
    staffId: 'FAC101',
    name: 'Prof. Aditya Verma',
    role: 'faculty',
    department: 'CSE',
    departments: ['CSE', 'AIDS']
  },
  {
    staffId: 'FAC102',
    name: 'Dr. Meera Patel',
    role: 'faculty',
    department: 'MECH',
    departments: ['MECH']
  },
  {
    staffId: 'STF101',
    name: 'Suresh Nair',
    role: 'staff',
    department: 'Accounting',
    departments: ['Accounting']
  }
];

function summarizeSafeUser(u) {
  return {
    id: String(u._id),
    staffId: u.staffId,
    name: u.name,
    role: u.role,
    department: u.department ?? '',
    departments: Array.isArray(u.departments) ? [...u.departments] : [],
    active: u.active !== false,
    available: u.available !== false,
    deviceCount: Array.isArray(u.devices) ? u.devices.length : 0
  };
}

function arrayEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((v, idx) => v === b[idx]);
}

function buildReconciliationReport(users = []) {
  const safeUsers = users.map(summarizeSafeUser);
  const byStaffId = new Map(safeUsers.map(u => [String(u.staffId || '').toUpperCase(), u]));
  const expectedMap = new Map(AUTHORITATIVE_ACCOUNTS.map(a => [a.staffId, a]));

  const currentHods = safeUsers.filter(u => u.role === 'hod');

  const invalidDepartments = [];
  for (const u of safeUsers) {
    const bad = [];
    if (u.department !== '' && !isValidUnit(u.department)) {
      bad.push({ field: 'department', value: u.department });
    }
    for (const d of u.departments) {
      if (!isValidUnit(d)) {
        bad.push({ field: 'departments', value: d });
      }
    }
    if (u.role === 'hod' && (u.department === '' || !isAcademicUnit(u.department))) {
      if (!bad.some(b => b.field === 'department')) {
        bad.push({ field: 'department(hod)', value: u.department || '(empty)' });
      }
    }
    if ((u.role === 'faculty' || u.role === 'staff') && u.departments.length === 0 && u.department === '') {
      bad.push({ field: 'placement', value: '(empty)' });
    }
    if (bad.length > 0) {
      invalidDepartments.push({ ...u, issues: bad });
    }
  }

  const hodsByUnit = new Map();
  for (const unit of ACADEMIC_UNITS) {
    hodsByUnit.set(unit, []);
  }
  const unrecognizedHodUnits = [];
  for (const h of currentHods) {
    if (h.active && isAcademicUnit(h.department)) {
      hodsByUnit.get(h.department).push(h);
    } else if (h.active) {
      unrecognizedHodUnits.push(h);
    }
  }

  const currentDuplicateHods = [];
  const currentMissingHodUnits = [];
  for (const unit of ACADEMIC_UNITS) {
    const list = hodsByUnit.get(unit) || [];
    if (list.length > 1) {
      currentDuplicateHods.push({ unit, hods: list });
    } else if (list.length === 0) {
      currentMissingHodUnits.push(unit);
    }
  }

  const missingAccounts = [];
  const proposedUpdates = [];
  const alignedAccounts = [];

  for (const expected of AUTHORITATIVE_ACCOUNTS) {
    const existing = byStaffId.get(expected.staffId);
    if (!existing) {
      missingAccounts.push({
        staffId: expected.staffId,
        action: 'CREATE_IF_MISSING',
        proposed: {
          name: expected.name,
          role: expected.role,
          department: expected.department,
          departments: [...expected.departments]
        }
      });
      continue;
    }

    const diffs = {};
    if (existing.role !== expected.role) {
      diffs.role = { current: existing.role, proposed: expected.role };
    }
    if (existing.department !== expected.department) {
      diffs.department = { current: existing.department, proposed: expected.department };
    }
    if (!arrayEqual(existing.departments, expected.departments)) {
      diffs.departments = { current: existing.departments, proposed: expected.departments };
    }
    // Check name mismatches separately (informational; keep existing vs expected visible)
    if (existing.name !== expected.name) {
      diffs.name = { current: existing.name, proposed: expected.name };
    }

    if (Object.keys(diffs).length > 0) {
      proposedUpdates.push({
        staffId: existing.staffId,
        id: existing.id,
        action: 'UPDATE_EXISTING',
        current: {
          name: existing.name,
          role: existing.role,
          department: existing.department,
          departments: existing.departments,
          active: existing.active,
          available: existing.available,
          deviceCount: existing.deviceCount
        },
        proposed: {
          name: expected.name,
          role: expected.role,
          department: expected.department,
          departments: [...expected.departments]
        },
        diffs,
        preserved: ['_id', 'passwordHash', 'devices', 'mustChangePassword', 'email', 'phone', 'active', 'available']
      });
    } else {
      alignedAccounts.push(existing);
    }
  }

  const extraUsers = safeUsers.filter(u => !expectedMap.has(String(u.staffId || '').toUpperCase()));

  // Simulate post-reconciliation HOD assignment uniqueness across all active HODs
  const simulatedActiveHods = new Map();
  for (const unit of ACADEMIC_UNITS) simulatedActiveHods.set(unit, []);
  for (const u of safeUsers) {
    const expected = expectedMap.get(String(u.staffId || '').toUpperCase());
    const role = expected ? expected.role : u.role;
    const dept = expected ? expected.department : u.department;
    if (u.active && role === 'hod' && isAcademicUnit(dept)) {
      simulatedActiveHods.get(dept).push(u.staffId);
    }
  }
  for (const m of missingAccounts) {
    if (m.proposed.role === 'hod' && isAcademicUnit(m.proposed.department)) {
      simulatedActiveHods.get(m.proposed.department).push(m.staffId);
    }
  }
  const postReconciliationDuplicates = [];
  for (const [unit, holders] of simulatedActiveHods.entries()) {
    if (holders.length > 1) {
      postReconciliationDuplicates.push({ unit, staffIds: holders });
    }
  }

  const invalidRoleUsers = safeUsers.filter(u => !isValidRole(u.role));

  return {
    totalUsers: safeUsers.length,
    users: safeUsers,
    currentHods,
    unrecognizedHodUnits,
    invalidDepartments,
    invalidRoleUsers,
    currentDuplicateHods,
    currentMissingHodUnits,
    missingAccounts,
    proposedUpdates,
    alignedAccounts,
    extraUsers,
    postReconciliationDuplicates
  };
}

function formatReconciliationReport(report, dbHost = 'unknown') {
  const lines = [];
  lines.push('=== User Reconciliation Dry-Run Report (READ-ONLY) ===');
  lines.push(`Database Host: ${dbHost}`);
  lines.push(`Total Users in MongoDB: ${report.totalUsers}`);

  lines.push('\n[1] Existing Users (Safe Summary - No Passwords/Secrets):');
  for (const u of report.users) {
    lines.push(
      `  - ${u.staffId} | ${u.name} | role=${u.role} | dept='${u.department}' | depts=${JSON.stringify(u.departments)} | active=${u.active} | available=${u.available} | devices=${u.deviceCount}`
    );
  }

  lines.push('\n[2] Current HOD Records:');
  if (report.currentHods.length === 0) {
    lines.push('  None');
  } else {
    for (const h of report.currentHods) {
      lines.push(
        `  - ${h.staffId} | ${h.name} | dept='${h.department}' | depts=${JSON.stringify(h.departments)} | active=${h.active} | available=${h.available}`
      );
    }
  }

  lines.push('\n[3] Invalid Departments / Placements:');
  if (report.invalidDepartments.length === 0) {
    lines.push('  None');
  } else {
    for (const u of report.invalidDepartments) {
      const issueText = u.issues.map(i => `${i.field}='${i.value}'`).join(', ');
      lines.push(`  - ${u.staffId} | ${u.role} | ${issueText}`);
    }
  }

  lines.push('\n[4] Duplicate Active HOD Assignments (Current):');
  if (report.currentDuplicateHods.length === 0) {
    lines.push('  None');
  } else {
    for (const d of report.currentDuplicateHods) {
      lines.push(`  - ${d.unit}: ${d.hods.map(h => `${h.staffId} (${h.name})`).join(', ')}`);
    }
  }
  lines.push(`Current Academic Units Missing Active HOD (${report.currentMissingHodUnits.length}): ${report.currentMissingHodUnits.join(', ') || 'None'}`);

  lines.push('\n[5] Missing Expected Accounts:');
  if (report.missingAccounts.length === 0) {
    lines.push('  None');
  } else {
    for (const m of report.missingAccounts) {
      lines.push(
        `  - ${m.staffId} (${m.action}) -> name='${m.proposed.name}', role='${m.proposed.role}', department='${m.proposed.department}', departments=${JSON.stringify(m.proposed.departments)}`
      );
    }
  }

  lines.push('\n[6] Proposed Changes to Existing Accounts (Passwords, IDs, Devices & Unrelated Fields Preserved):');
  if (report.proposedUpdates.length === 0) {
    lines.push('  None');
  } else {
    for (const p of report.proposedUpdates) {
      const diffParts = Object.entries(p.diffs).map(
        ([k, v]) => `${k}: ${JSON.stringify(v.current)} -> ${JSON.stringify(v.proposed)}`
      );
      lines.push(`  - ${p.staffId} (_id=${p.id}): ${diffParts.join(' ; ')}`);
    }
  }

  lines.push('\n[7] Non-Seed / Additional Database Accounts (Preserved Untouched):');
  if (report.extraUsers.length === 0) {
    lines.push('  None');
  } else {
    for (const u of report.extraUsers) {
      lines.push(`  - ${u.staffId} | ${u.name} | role=${u.role} | dept='${u.department}'`);
    }
  }

  lines.push('\n[8] Post-Reconciliation HOD Uniqueness Check:');
  if (report.postReconciliationDuplicates.length === 0) {
    lines.push('  OK - Zero duplicate active HOD conflicts after proposed changes.');
  } else {
    for (const d of report.postReconciliationDuplicates) {
      lines.push(`  CONFLICT - ${d.unit}: ${d.staffIds.join(', ')}`);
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

    const mongoose = require('mongoose');
    const dbHost = mongoose.connection?.host || 'unknown';
    const users = await User.find({}, '-passwordHash -email -phone')
      .sort({ staffId: 1 })
      .lean();

    const report = buildReconciliationReport(users);
    console.log(formatReconciliationReport(report, dbHost));
    process.exitCode = 0;
  } catch (err) {
    console.error('[Dry-Run Report Error]', err.message);
    process.exitCode = 1;
  } finally {
    await disconnectDB();
  }
}

if (require.main === module) {
  run();
}

module.exports = {
  AUTHORITATIVE_ACCOUNTS,
  buildReconciliationReport,
  formatReconciliationReport
};
