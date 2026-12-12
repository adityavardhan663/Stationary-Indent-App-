require('dotenv').config();
delete process.env.MONGO_URI;

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../app');
const { mem, initMemoryStore } = require('../src/services/store');

async function login(staffId) {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ staffId, password: 'Password@123' });
  assert.equal(res.statusCode, 200);
  return res.body.data.token;
}

test('Phase 5 - HOD Availability Endpoints & Guards', async (t) => {
  initMemoryStore();

  const facToken = await login('FAC101');
  const aoToken = await login('AO01');
  const adminToken = await login('EMP001');
  const hodCseToken = await login('HOD01');
  const hodEceToken = await login('HOD02');

  await t.test('1. Non-HOD calling /me/availability is denied with 403', async () => {
    for (const token of [facToken, aoToken, adminToken]) {
      const res = await request(app)
        .patch('/api/users/me/availability')
        .set('Authorization', `Bearer ${token}`)
        .send({ available: false });
      assert.equal(res.statusCode, 403);
    }
  });

  await t.test('2. Non-boolean available is rejected with 400', async () => {
    for (const bad of ['false', 0, null, undefined, {}]) {
      const res = await request(app)
        .patch('/api/users/me/availability')
        .set('Authorization', `Bearer ${hodCseToken}`)
        .send(bad === undefined ? {} : { available: bad });
      assert.equal(res.statusCode, 400);
    }
  });

  await t.test('3. HOD toggles /me/availability; repeated same value produces no duplicate audit; AO can then approve CSE REQUESTED', async () => {
    const auditsBefore = mem.auditLogs.filter(a => a.action === 'HOD_AVAILABILITY_CHANGE').length;

    const toggleOff = await request(app)
      .patch('/api/users/me/availability')
      .set('Authorization', `Bearer ${hodCseToken}`)
      .send({ available: false });
    assert.equal(toggleOff.statusCode, 200);
    assert.equal(toggleOff.body.data.available, false);
    assert.ok(toggleOff.body.data.availabilityUpdatedAt);

    const auditsAfter1 = mem.auditLogs.filter(a => a.action === 'HOD_AVAILABILITY_CHANGE');
    assert.equal(auditsAfter1.length, auditsBefore + 1);
    assert.equal(auditsAfter1[0].details.staffId, 'HOD01');
    assert.equal(auditsAfter1[0].details.department, 'CSE');
    assert.equal(auditsAfter1[0].details.available, false);

    // Repeating same value -> 200, NO new audit
    const repeatOff = await request(app)
      .patch('/api/users/me/availability')
      .set('Authorization', `Bearer ${hodCseToken}`)
      .send({ available: false });
    assert.equal(repeatOff.statusCode, 200);
    assert.equal(repeatOff.body.data.available, false);
    assert.equal(mem.auditLogs.filter(a => a.action === 'HOD_AVAILABILITY_CHANGE').length, auditsAfter1.length);

    // AO can now see & approve CSE REQUESTED indent (ind001 in seed is CSE REQUESTED)
    const pendingRes = await request(app)
      .get('/api/indents/pending-ao')
      .set('Authorization', `Bearer ${aoToken}`);
    assert.equal(pendingRes.statusCode, 200);
    const cseInd = pendingRes.body.data.find(i => i._id === 'ind001');
    assert.ok(cseInd, 'CSE REQUESTED indent should appear in pending-ao when CSE HOD is unavailable');
    assert.equal(cseInd.stage, 'AWAITING_HOD_UNAVAILABLE');
    assert.equal(cseInd.canApprove, true);

    const aoApproveCse = await request(app)
      .patch('/api/indents/ind001/ao-approve')
      .set('Authorization', `Bearer ${aoToken}`);
    assert.equal(aoApproveCse.statusCode, 200);
    assert.equal(aoApproveCse.body.data.indent.status, 'APPROVED');
  });

  await t.test('4. HOD cannot toggle another HOD via /:id/availability (403); Admin toggling non-HOD -> 400; Admin toggling HOD -> 200', async () => {
    const hodEceUser = mem.users.find(u => u.staffId === 'HOD02');
    const facUser = mem.users.find(u => u.staffId === 'FAC101');

    // HOD trying /:id/availability -> 403
    const hodForOther = await request(app)
      .patch(`/api/users/${hodEceUser._id}/availability`)
      .set('Authorization', `Bearer ${hodCseToken}`)
      .send({ available: false });
    assert.equal(hodForOther.statusCode, 403);

    // Admin trying non-HOD -> 400
    const adminNonHod = await request(app)
      .patch(`/api/users/${facUser._id}/availability`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ available: false });
    assert.equal(adminNonHod.statusCode, 400);

    // Admin toggling non-existent user -> 404
    const adminMissing = await request(app)
      .patch('/api/users/u_does_not_exist/availability')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ available: false });
    assert.equal(adminMissing.statusCode, 404);

    // Admin toggling HOD02 -> 200
    const adminToggle = await request(app)
      .patch(`/api/users/${hodEceUser._id}/availability`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ available: false });
    assert.equal(adminToggle.statusCode, 200);
    assert.equal(adminToggle.body.data.userId, hodEceUser._id);
    assert.equal(adminToggle.body.data.available, false);
    assert.ok(adminToggle.body.data.availabilityUpdatedAt);

    // HOD02 toggling self back on -> 200
    const hodEceBackOn = await request(app)
      .patch('/api/users/me/availability')
      .set('Authorization', `Bearer ${hodEceToken}`)
      .send({ available: true });
    assert.equal(hodEceBackOn.statusCode, 200);
    assert.equal(hodEceBackOn.body.data.available, true);
  });
});
