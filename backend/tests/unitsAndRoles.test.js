require('dotenv').config();
delete process.env.MONGO_URI;

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../app');

test('Phase 1 - Units & Roles Config and GET /api/units', async (t) => {
  await t.test('1. units.js exports exact case-sensitive academic and non-academic units', () => {
    const {
      UNITS,
      UNIT_NAMES,
      ACADEMIC_UNITS,
      NON_ACADEMIC_UNITS,
      isValidUnit,
      isAcademicUnit,
      unitHasHod
    } = require('../src/config/units');

    assert.deepEqual(ACADEMIC_UNITS, [
      'CSE', 'AIDS', 'AIML', 'BioTech', 'MECH', 'CCE', 'ECE', 'VLSI', 'CSBS'
    ]);
    assert.deepEqual(NON_ACADEMIC_UNITS, [
      'Library', 'Accounting', 'Admin Office'
    ]);
    assert.deepEqual(UNIT_NAMES, [...ACADEMIC_UNITS, ...NON_ACADEMIC_UNITS]);
    assert.equal(UNITS.length, 12);

    for (const name of ACADEMIC_UNITS) {
      assert.equal(isValidUnit(name), true);
      assert.equal(isAcademicUnit(name), true);
      assert.equal(unitHasHod(name), true);
    }

    for (const name of NON_ACADEMIC_UNITS) {
      assert.equal(isValidUnit(name), true);
      assert.equal(isAcademicUnit(name), false);
      assert.equal(unitHasHod(name), false);
    }

    // Strict case-sensitive & no trimming
    assert.equal(isValidUnit('cse'), false);
    assert.equal(isValidUnit(' CSE '), false);
    assert.equal(isValidUnit('Computer Science'), false);
    assert.equal(isValidUnit('AO'), false);
    assert.equal(isValidUnit(''), false);
    assert.equal(isValidUnit(null), false);
    assert.equal(isValidUnit(undefined), false);
    assert.equal(isAcademicUnit('cse'), false);
    assert.equal(unitHasHod('Library'), false);
    assert.equal(unitHasHod('unknown'), false);
  });

  await t.test('2. roles.js exports exact ROLES list', () => {
    const { ROLES } = require('../src/config/roles');
    assert.deepEqual(ROLES, ['faculty', 'staff', 'hod', 'ao', 'storekeeper', 'admin']);
  });

  await t.test('3. GET /api/units requires authentication and returns units payload', async () => {
    const unauthRes = await request(app).get('/api/units');
    assert.equal(unauthRes.statusCode, 401);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'FAC101', password: 'Password@123' });
    assert.equal(loginRes.statusCode, 200);
    const token = loginRes.body.data.token;

    const res = await request(app)
      .get('/api/units')
      .set('Authorization', `Bearer ${token}`);

    assert.equal(res.statusCode, 200);
    assert.ok(res.body.data);
    assert.equal(res.body.data.units.length, 12);
    assert.deepEqual(res.body.data.units[0], {
      name: 'CSE',
      type: 'academic',
      hasHod: true
    });
    assert.deepEqual(res.body.data.units[11], {
      name: 'Admin Office',
      type: 'non-academic',
      hasHod: false
    });
    assert.deepEqual(res.body.data.academic, [
      'CSE', 'AIDS', 'AIML', 'BioTech', 'MECH', 'CCE', 'ECE', 'VLSI', 'CSBS'
    ]);
    assert.deepEqual(res.body.data.nonAcademic, [
      'Library', 'Accounting', 'Admin Office'
    ]);
  });
});
