import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACADEMIC_UNITS,
  DEFAULT_NON_ACADEMIC_UNITS,
  ROLE_OPTIONS,
  roleRequiresDepartment,
  getInitialCreateUserForm,
  toEditUserForm,
  buildCreateUserPayload,
  buildEditUserPayload,
  computeHodCoverage,
  formatUserDepartments
} from '../src/utils/userManagement.js';

test('Admin Web User Management, AO Creation & HOD Coverage', async (t) => {
  await t.test('1. ROLE_OPTIONS includes AO with exact backend value "ao"', () => {
    const aoOption = ROLE_OPTIONS.find(r => r.value === 'ao');
    assert.ok(aoOption, 'AO option must exist in ROLE_OPTIONS');
    assert.equal(aoOption.label, 'AO');
    assert.deepEqual(
      ROLE_OPTIONS.map(r => r.value),
      ['faculty', 'staff', 'hod', 'ao', 'storekeeper', 'admin']
    );
    assert.equal(DEFAULT_ACADEMIC_UNITS.length, 9);
    assert.deepEqual(DEFAULT_NON_ACADEMIC_UNITS, ['Library', 'Accounting', 'Admin Office']);
  });

  await t.test('2. roleRequiresDepartment distinguishes none / single-academic / multi-any', () => {
    assert.equal(roleRequiresDepartment('ao'), 'none');
    assert.equal(roleRequiresDepartment('storekeeper'), 'none');
    assert.equal(roleRequiresDepartment('admin'), 'none');
    assert.equal(roleRequiresDepartment('hod'), 'single-academic');
    assert.equal(roleRequiresDepartment('faculty'), 'multi-any');
    assert.equal(roleRequiresDepartment('staff'), 'multi-any');
  });

  await t.test('3. AO creation succeeds without department and omits unnecessary/invalid department fields', () => {
    const res = buildCreateUserPayload({
      staffId: 'ao02',
      name: '  New AO Officer ',
      role: 'ao',
      department: 'Computer Science', // leftover state must NOT be sent
      departments: ['CSE'],           // leftover state must NOT be sent
      email: ' ao2@college.edu ',
      phone: ' +91 9000000001 '
    });

    assert.equal(res.error, undefined);
    assert.deepEqual(res.payload, {
      staffId: 'AO02',
      name: 'New AO Officer',
      role: 'ao',
      email: 'ao2@college.edu',
      phone: '+91 9000000001'
    });
    assert.equal('department' in res.payload, false);
    assert.equal('departments' in res.payload, false);
  });

  await t.test('4. Storekeeper and Admin creation omit department fields too', () => {
    const skRes = buildCreateUserPayload({
      staffId: 'sk02',
      name: 'Assistant Storekeeper',
      role: 'storekeeper',
      department: 'CSE'
    });
    assert.equal(skRes.error, undefined);
    assert.equal('department' in skRes.payload, false);
    assert.equal('departments' in skRes.payload, false);
    assert.equal(skRes.payload.role, 'storekeeper');
  });

  await t.test('5. HOD creation requires a valid single academic department', () => {
    const missingRes = buildCreateUserPayload({
      staffId: 'hod03',
      name: 'Dr. Test',
      role: 'hod',
      department: ''
    });
    assert.ok(missingRes.error);

    const nonAcademicRes = buildCreateUserPayload({
      staffId: 'hod03',
      name: 'Dr. Test',
      role: 'hod',
      department: 'Library'
    });
    assert.ok(nonAcademicRes.error);

    const validRes = buildCreateUserPayload({
      staffId: 'hod03',
      name: 'Dr. Test',
      role: 'hod',
      department: 'ECE'
    });
    assert.equal(validRes.error, undefined);
    assert.deepEqual(validRes.payload, {
      staffId: 'HOD03',
      name: 'Dr. Test',
      role: 'hod',
      department: 'ECE'
    });
  });

  await t.test('6. Faculty and Staff creation support multiple departments and reject empty/invalid selections', () => {
    const emptyRes = buildCreateUserPayload({
      staffId: 'fac200',
      name: 'Prof. Empty',
      role: 'faculty',
      departments: []
    });
    assert.ok(emptyRes.error);

    const invalidRes = buildCreateUserPayload({
      staffId: 'fac200',
      name: 'Prof. Bad',
      role: 'staff',
      departments: ['Accounting', 'InvalidDept']
    });
    assert.ok(invalidRes.error);

    const validRes = buildCreateUserPayload({
      staffId: 'fac200',
      name: 'Prof. Multi',
      role: 'faculty',
      departments: ['CSE', 'AIDS', 'CSE']
    });
    assert.equal(validRes.error, undefined);
    assert.deepEqual(validRes.payload, {
      staffId: 'FAC200',
      name: 'Prof. Multi',
      role: 'faculty',
      departments: ['CSE', 'AIDS']
    });
  });

  await t.test('7. Edit user preserves unrelated/legacy fields when placement or role is unchanged', () => {
    const legacyFaculty = {
      _id: 'u99',
      staffId: 'LEG99',
      name: 'Legacy Name',
      role: 'faculty',
      department: 'Computer Science',
      departments: [],
      email: 'old@college.edu',
      phone: '11111',
      active: true
    };

    const nameOnly = buildEditUserPayload(legacyFaculty, {
      ...toEditUserForm(legacyFaculty),
      name: 'Updated Name'
    });
    assert.equal(nameOnly.error, undefined);
    assert.deepEqual(nameOnly.payload, { name: 'Updated Name' });
    assert.equal('role' in nameOnly.payload, false);
    assert.equal('department' in nameOnly.payload, false);
    assert.equal('departments' in nameOnly.payload, false);

    // Changing role to AO omits unnecessary department fields
    const toAo = buildEditUserPayload(legacyFaculty, {
      ...toEditUserForm(legacyFaculty),
      role: 'ao'
    });
    assert.equal(toAo.error, undefined);
    assert.deepEqual(toAo.payload, { role: 'ao' });

    // Adding a second department to faculty sends updated departments array
    const multiUpdate = buildEditUserPayload(legacyFaculty, {
      ...toEditUserForm(legacyFaculty),
      departments: ['CSE', 'AIDS']
    });
    assert.equal(multiUpdate.error, undefined);
    assert.deepEqual(multiUpdate.payload, { departments: ['CSE', 'AIDS'] });
  });

  await t.test('8. computeHodCoverage covers all 9 academic departments and identifies missing/unavailable HODs', () => {
    const users = [
      { _id: 'u3', staffId: 'HOD01', name: 'Dr. Ananya', role: 'hod', department: 'CSE', active: true, available: true },
      { _id: 'u7', staffId: 'HOD02', name: 'Dr. Vikram', role: 'hod', department: 'ECE', active: true, available: false },
      { _id: 'u8', staffId: 'HOD_OLD', name: 'Inactive HOD', role: 'hod', department: 'MECH', active: false, available: true },
      { _id: 'u6', staffId: 'AO01', name: 'AO Officer', role: 'ao', department: '', active: true }
    ];

    const cov = computeHodCoverage(users);
    assert.equal(cov.totalCount, 9);
    assert.equal(cov.rows.length, 9);
    assert.equal(cov.coveredCount, 2); // CSE (covered) + ECE (unavailable, still has active HOD)

    const cse = cov.rows.find(r => r.department === 'CSE');
    assert.equal(cse.status, 'covered');
    assert.equal(cse.primaryHod.staffId, 'HOD01');

    const ece = cov.rows.find(r => r.department === 'ECE');
    assert.equal(ece.status, 'unavailable');
    assert.equal(ece.primaryHod.staffId, 'HOD02');

    // Inactive HOD in MECH counts as missing
    const mech = cov.rows.find(r => r.department === 'MECH');
    assert.equal(mech.status, 'missing');
    assert.equal(mech.primaryHod, null);
    assert.equal(cov.missingDepartments.length, 7);
    assert.ok(cov.missingDepartments.includes('MECH'));
    assert.ok(cov.missingDepartments.includes('AIDS'));
  });

  await t.test('9. formatUserDepartments displays multi-dept, single-dept, and global roles cleanly', () => {
    assert.equal(formatUserDepartments({ role: 'ao', department: '', departments: [] }), 'Global (No Unit)');
    assert.equal(formatUserDepartments({ role: 'faculty', department: 'CSE', departments: ['CSE', 'AIDS'] }), 'CSE, AIDS');
    assert.equal(formatUserDepartments({ role: 'hod', department: 'ECE', departments: ['ECE'] }), 'ECE');
  });
});
