require('dotenv').config();
delete process.env.MONGO_URI;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Phase 7 - Department Mismatch Report Script (Pure Unit Tests + Read-Only Audit)', async (t) => {
  await t.test('1. Script source contains zero write calls and projects out passwordHash/email', () => {
    const scriptPath = path.join(__dirname, '../src/scripts/reportDepartmentMismatches.js');
    const source = fs.readFileSync(scriptPath, 'utf8');

    const forbidden = /\b(create|update|delete|save|insert|remove)\b/i;
    const match = source.match(forbidden);
    assert.equal(match, null, `Found forbidden write keyword in report script: ${match && match[0]}`);
    assert.equal(source.includes('.lean()'), true, 'Script must use .lean()');
    assert.equal(source.includes('-passwordHash') && source.includes('-email'), true, 'Script must exclude passwordHash and email');
  });

  await t.test('2. buildReport computes all 6 sections accurately without leaking emails or hashes', () => {
    const { buildReport, formatReport, suggestUnit } = require('../src/scripts/reportDepartmentMismatches');

    // Mapping checks
    assert.equal(suggestUnit('computer science'), 'CSE');
    assert.equal(suggestUnit('Mechanical Engineering'), 'MECH');
    assert.equal(suggestUnit('Accounts'), 'Accounting');
    assert.equal(suggestUnit('Administration'), 'Admin Office');
    assert.equal(suggestUnit('Central Stores'), 'UNMAPPED');

    const fakeUsers = [
      { staffId: 'HOD01', name: 'HOD CSE 1', role: 'hod', department: 'CSE', departments: ['CSE'], active: true, email: 'leak1@test.com', passwordHash: 'hash1' },
      { staffId: 'HOD01B', name: 'HOD CSE 2', role: 'hod', department: 'CSE', departments: ['CSE'], active: true, email: 'leak2@test.com', passwordHash: 'hash2' },
      { staffId: 'HOD_BAD', name: 'HOD Lib', role: 'hod', department: 'Library', departments: ['Library'], active: true },
      { staffId: 'FAC_OLD', name: 'Old Fac', role: 'faculty', department: 'Computer Science', departments: [] },
      { staffId: 'STF_NONE', name: 'No Dept Staff', role: 'staff', department: '', departments: [] },
      { staffId: 'ADM_OLD', name: 'Old Admin', role: 'admin', department: 'Administration', departments: [] }
    ];

    const fakeIndents = [
      { indentNo: 'IND-1', department: 'Computer Science', status: 'REQUESTED' },
      { indentNo: 'IND-2', department: 'Computer Science', status: 'REQUESTED' },
      { indentNo: 'IND-3', department: 'Computer Science', status: 'ISSUED' },
      { indentNo: 'IND-4', department: 'CSE', status: 'APPROVED' }
    ];

    const report = buildReport({ users: fakeUsers, indents: fakeIndents });

    // Section 1: invalidUserDepartments
    assert.equal(report.invalidUserDepartments.length, 2);
    const facEntry = report.invalidUserDepartments.find(u => u.staffId === 'FAC_OLD');
    assert.equal(facEntry.invalidValues[0].suggestedUnit, 'CSE');
    const admEntry = report.invalidUserDepartments.find(u => u.staffId === 'ADM_OLD');
    assert.equal(admEntry.invalidValues[0].suggestedUnit, 'Admin Office');

    // Section 2: HODs with missing or non-academic unit
    assert.deepEqual(report.invalidHods.map(h => h.staffId), ['HOD_BAD']);

    // Section 3: academic units with duplicate active HODs
    assert.equal(report.duplicateActiveHods.length, 1);
    assert.equal(report.duplicateActiveHods[0].unit, 'CSE');
    assert.equal(report.duplicateActiveHods[0].hods.length, 2);

    // Section 4: academic units with no active HOD (all 8 others)
    assert.equal(report.missingActiveHods.length, 8);
    assert.equal(report.missingActiveHods.some(m => m.unit === 'ECE'), true);
    assert.equal(report.missingActiveHods.some(m => m.unit === 'CSE'), false);

    // Section 5: faculty/staff with no valid unit
    assert.deepEqual(
      report.facultyStaffWithoutValidUnit.map(u => u.staffId).sort(),
      ['FAC_OLD', 'STF_NONE']
    );

    // Section 6: invalid indent departments grouped by department and status
    assert.equal(report.invalidIndentDepartments.length, 2);
    const reqGroup = report.invalidIndentDepartments.find(g => g.department === 'Computer Science' && g.status === 'REQUESTED');
    assert.equal(reqGroup.count, 2);
    assert.equal(reqGroup.isInFlight, true);
    const issGroup = report.invalidIndentDepartments.find(g => g.department === 'Computer Science' && g.status === 'ISSUED');
    assert.equal(issGroup.count, 1);
    assert.equal(issGroup.isInFlight, false);

    // Ensure formatted text never leaks emails or hashes
    const text = formatReport(report);
    assert.equal(text.includes('leak1@test.com'), false);
    assert.equal(text.includes('hash1'), false);
    assert.equal(text.includes('IN-FLIGHT'), true);
  });
});
