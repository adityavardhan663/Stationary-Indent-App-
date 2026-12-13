require('dotenv').config();
delete process.env.MONGO_URI;

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../app');
const { mem, initMemoryStore } = require('../src/services/store');

test('Phase 2 - User Model, Placement Validation, HOD Uniqueness & Seed Shape', async (t) => {
  initMemoryStore();

  await t.test('1. normalizeUserPlacement enforces all placement rules cleanly', () => {
    const { normalizeUserPlacement } = require('../src/utils/userPlacement');

    // Invalid role
    assert.deepEqual(normalizeUserPlacement({ role: 'superadmin' }), { error: 'Invalid role.' });

    // HOD requires single academic department
    assert.deepEqual(normalizeUserPlacement({ role: 'hod', department: 'CSE' }), {
      department: 'CSE',
      departments: ['CSE']
    });
    assert.deepEqual(normalizeUserPlacement({ role: 'hod' }), {
      error: 'HOD requires a single academic department.'
    });
    assert.deepEqual(normalizeUserPlacement({ role: 'hod', department: 'Library' }), {
      error: 'HOD requires a single academic department.'
    });
    assert.deepEqual(normalizeUserPlacement({ role: 'hod', department: 'cse' }), {
      error: "Invalid department 'cse'."
    });

    // Faculty & Staff accept departments array (deduped) or single department
    assert.deepEqual(
      normalizeUserPlacement({ role: 'faculty', departments: ['CSE', 'AIDS', 'CSE'] }),
      { department: 'CSE', departments: ['CSE', 'AIDS'] }
    );
    assert.deepEqual(
      normalizeUserPlacement({ role: 'staff', department: 'Accounting' }),
      { department: 'Accounting', departments: ['Accounting'] }
    );
    assert.deepEqual(
      normalizeUserPlacement({ role: 'faculty', departments: [] }),
      { error: 'Faculty and staff require at least one department.' }
    );
    assert.deepEqual(
      normalizeUserPlacement({ role: 'staff' }),
      { error: 'Faculty and staff require at least one department.' }
    );
    assert.deepEqual(
      normalizeUserPlacement({ role: 'faculty', departments: ['CSE', 'invalid'] }),
      { error: "Invalid department 'invalid'." }
    );

    // AO, storekeeper, admin ignore sent dept and store empty
    for (const r of ['ao', 'storekeeper', 'admin']) {
      assert.deepEqual(
        normalizeUserPlacement({ role: r, department: 'CSE', departments: ['CSE'] }),
        { department: '', departments: [] }
      );
    }
  });

  await t.test('2. Seed users and in-memory indents reflect new AO workflow units & roles', () => {
    const { isValidUnit } = require('../src/config/units');

    const byId = Object.fromEntries(mem.users.map(u => [u.staffId, u]));
    assert.equal(byId.EMP001.role, 'admin');
    assert.equal(byId.EMP001.department, '');
    assert.deepEqual(byId.EMP001.departments, []);

    assert.equal(byId.SK001.role, 'storekeeper');
    assert.equal(byId.SK001.department, '');
    assert.deepEqual(byId.SK001.departments, []);

    assert.equal(byId.AO01.role, 'ao');
    assert.equal(byId.AO01.name, 'AO Officer');
    assert.equal(byId.AO01.department, '');
    assert.deepEqual(byId.AO01.departments, []);

    assert.equal(byId.HOD01.role, 'hod');
    assert.equal(byId.HOD01.department, 'CSE');
    assert.deepEqual(byId.HOD01.departments, ['CSE']);

    assert.equal(byId.HOD02.role, 'hod');
    assert.equal(byId.HOD02.department, 'ECE');
    assert.deepEqual(byId.HOD02.departments, ['ECE']);

    assert.equal(byId.F1234.role, 'hod');
    assert.equal(byId.F1234.name, 'Aditya Vardhan');
    assert.equal(byId.F1234.department, 'MECH');
    assert.deepEqual(byId.F1234.departments, ['MECH']);

    assert.equal(byId.FAC101.role, 'faculty');
    assert.equal(byId.FAC101.department, 'CSE');
    assert.deepEqual(byId.FAC101.departments, ['CSE', 'AIDS']);

    assert.equal(byId.FAC102.role, 'faculty');
    assert.equal(byId.FAC102.department, 'MECH');
    assert.deepEqual(byId.FAC102.departments, ['MECH']);

    assert.equal(byId.STF101.role, 'staff');
    assert.equal(byId.STF101.department, 'Accounting');
    assert.deepEqual(byId.STF101.departments, ['Accounting']);

    for (const ind of mem.indents) {
      assert.equal(isValidUnit(ind.department), true, `Indent ${ind.indentNo} department ${ind.department} should be valid`);
    }
  });

  await t.test('3. Login, /api/me and /api/auth/me include role, department, departments, and available', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'FAC101', password: 'Password@123' });

    assert.equal(loginRes.statusCode, 200);
    const { token, user } = loginRes.body.data;
    assert.equal(user.role, 'faculty');
    assert.equal(user.department, 'CSE');
    assert.deepEqual(user.departments, ['CSE', 'AIDS']);
    assert.equal(user.available, true);

    const meRes = await request(app).get('/api/me').set('Authorization', `Bearer ${token}`);
    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.body.data.role, 'faculty');
    assert.equal(meRes.body.data.department, 'CSE');
    assert.deepEqual(meRes.body.data.departments, ['CSE', 'AIDS']);
    assert.equal(meRes.body.data.available, true);

    const authMeRes = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    assert.equal(authMeRes.statusCode, 200);
    assert.deepEqual(authMeRes.body.data.departments, ['CSE', 'AIDS']);
  });

  await t.test('4. createUser placement validation, AO creation without dept, and single active HOD check', async () => {
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'EMP001', password: 'Password@123' });
    const adminToken = adminLogin.body.data.token;

    // Invalid unit -> 400
    const badUnitRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'FAC801', name: 'Bad Unit', role: 'faculty', department: 'cse' });
    assert.equal(badUnitRes.statusCode, 400);

    // Invalid role -> 400
    const badRoleRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'FAC802', name: 'Bad Role', role: 'dean', department: 'CSE' });
    assert.equal(badRoleRes.statusCode, 400);

    // AO without department succeeds and clears department
    const aoRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'AO02', name: 'Second AO', role: 'ao', department: 'CSE' });
    assert.equal(aoRes.statusCode, 201);
    assert.equal(aoRes.body.data.department, '');
    assert.deepEqual(aoRes.body.data.departments, []);
    assert.equal(aoRes.body.data.mustChangePassword, true);

    // Multi-department faculty creation
    const multiFacRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'FAC803', name: 'Multi Fac', role: 'faculty', departments: ['AIDS', 'AIML', 'AIDS'] });
    assert.equal(multiFacRes.statusCode, 201);
    assert.equal(multiFacRes.body.data.department, 'AIDS');
    assert.deepEqual(multiFacRes.body.data.departments, ['AIDS', 'AIML']);

    // Check audit details for USER_CREATED
    const userAudit = mem.auditLogs.find(a => a.action === 'USER_CREATED' && a.details?.staffId === 'FAC803');
    assert.ok(userAudit);
    assert.equal(userAudit.details.role, 'faculty');
    assert.equal(userAudit.details.department, 'AIDS');
    assert.deepEqual(userAudit.details.departments, ['AIDS', 'AIML']);

    // Second active HOD in CSE -> 409
    const dupHodRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'HOD99', name: 'Dup HOD', role: 'hod', department: 'CSE' });
    assert.equal(dupHodRes.statusCode, 409);
    assert.equal(dupHodRes.body.message, 'An active Head of Department already exists for CSE.');
  });

  await t.test('5. updateUser preserves omitted fields, validates placement only when changed, and enforces active HOD uniqueness', async () => {
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'EMP001', password: 'Password@123' });
    const adminToken = adminLogin.body.data.token;

    // Legacy user in memory with non-standard department
    const legacyId = 'u_legacy_test';
    mem.users.push({
      _id: legacyId,
      staffId: 'LEG01',
      name: 'Legacy User',
      role: 'faculty',
      department: 'Computer Science',
      departments: [],
      passwordHash: mem.users[0].passwordHash,
      active: true,
      devices: []
    });

    // Updating only name leaves legacy department & role untouched (no error, no undefined overwrite)
    const nameUpdateRes = await request(app)
      .patch(`/api/users/${legacyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Legacy User Updated' });
    assert.equal(nameUpdateRes.statusCode, 200);
    assert.equal(nameUpdateRes.body.data.name, 'Legacy User Updated');
    assert.equal(nameUpdateRes.body.data.department, 'Computer Science');
    assert.equal(nameUpdateRes.body.data.role, 'faculty');
    assert.equal(nameUpdateRes.body.data.active, true);

    // Invalid unit on updateUser -> 400
    const badDeptUpdate = await request(app)
      .patch(`/api/users/${legacyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ department: 'cse' });
    assert.equal(badDeptUpdate.statusCode, 400);

    // Promoting to active HOD in CSE where HOD01 is already active -> 409
    const conflictHodUpdate = await request(app)
      .patch(`/api/users/${legacyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'hod', department: 'CSE' });
    assert.equal(conflictHodUpdate.statusCode, 409);
    assert.equal(conflictHodUpdate.body.message, 'An active Head of Department already exists for CSE.');

    // Creating an active HOD in VLSI succeeds, deactivating it allows another, re-activating the first -> 409
    const vlsiHod1 = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'HOD_VLSI1', name: 'VLSI HOD 1', role: 'hod', department: 'VLSI' });
    assert.equal(vlsiHod1.statusCode, 201);

    const deactRes = await request(app)
      .patch(`/api/users/${vlsiHod1.body.data._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ active: false });
    assert.equal(deactRes.statusCode, 200);

    const vlsiHod2 = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'HOD_VLSI2', name: 'VLSI HOD 2', role: 'hod', department: 'VLSI' });
    assert.equal(vlsiHod2.statusCode, 201);

    const reactRes = await request(app)
      .patch(`/api/users/${vlsiHod1.body.data._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ active: true });
    assert.equal(reactRes.statusCode, 409);
    assert.equal(reactRes.body.message, 'An active Head of Department already exists for VLSI.');
  });
});
