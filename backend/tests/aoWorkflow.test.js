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
  assert.equal(res.statusCode, 200, `Expected login success for ${staffId}`);
  return res.body.data.token;
}

function assertNoHodSkipped(obj, context = '') {
  const json = JSON.stringify(obj);
  assert.equal(json.includes('hodSkipped'), false, `Response must never contain hodSkipped (${context})`);
}

test('Phase 4 - AO Workflow, Serialized Indents, Counter, Concurrency & Hardening', async (t) => {
  initMemoryStore();

  const fac1Token = await login('FAC101'); // CSE, AIDS; device: dev-phone-aditya
  const stfToken = await login('STF101');  // Accounting; device: dev-phone-suresh
  const hodCseToken = await login('HOD01'); // CSE; device: dev-hod-phone
  const hodEceToken = await login('HOD02'); // ECE; device: dev-hod-ece
  const aoToken = await login('AO01');     // AO; device: dev-ao-pc
  const skToken = await login('SK001');    // Storekeeper
  const adminToken = await login('EMP001'); // Admin; device: dev-admin-pc

  await t.test('1. Indent number does not collide after simulated restart', async () => {
    const { generateIndentNumber, resetIndentCounter } = require('../src/utils/indentNumber');
    // Seed has IND-2026-000101; simulate restart by resetting internal counter
    resetIndentCounter(0);
    const nextNo = await generateIndentNumber();
    const existingNos = new Set(mem.indents.map(i => i.indentNo));
    assert.equal(existingNos.has(nextNo), false, `Generated ${nextNo} must not collide with existing indentNos`);
    assert.match(nextNo, /^IND-\d{4}-\d{6}$/);
  });

  await t.test('2. Creating indents validates allowed departments and returns serialized 201 contract', async () => {
    // Faculty with 2 depts fails without department
    const missingDept = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    assert.equal(missingDept.statusCode, 400);
    assert.equal(missingDept.body.message, 'department is required.');

    // Fails for unit not theirs
    const foreignDept = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'ECE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    assert.equal(foreignDept.statusCode, 403);
    assert.equal(foreignDept.body.message, 'You do not belong to that department.');

    // Fails for invalid unit
    const badDept = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'cse',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    assert.equal(badDept.statusCode, 400);

    // Succeeds for both allowed departments
    const cseRes = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    assert.equal(cseRes.statusCode, 201);
    assert.equal(cseRes.body.data.department, 'CSE');
    assert.equal(typeof cseRes.body.data.requester, 'string');
    assert.equal(cseRes.body.data.hodApprovedBy, null);
    assert.equal(cseRes.body.data.aoApprovedBy, null);
    assert.equal(cseRes.body.data.rejectedBy, null);
    assert.equal(cseRes.body.data.rejectedStage, null);
    assertNoHodSkipped(cseRes.body, 'create CSE');

    const aidsRes = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'AIDS',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    assert.equal(aidsRes.statusCode, 201);
    assert.equal(aidsRes.body.data.department, 'AIDS');

    // Single-department staff can omit department
    const stfRes = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${stfToken}`)
      .send({
        items: [{ itemId: 'i002', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-suresh' }
      });
    assert.equal(stfRes.statusCode, 201);
    assert.equal(stfRes.body.data.department, 'Accounting');

    // Legacy user with no valid unit gets 400
    mem.users.push({
      _id: 'u_legacy_ind',
      staffId: 'LEGIND1',
      name: 'Legacy No Unit',
      role: 'faculty',
      department: 'Old Dept',
      departments: [],
      passwordHash: mem.users[0].passwordHash,
      active: true,
      devices: [{ deviceId: 'dev-leg', label: 'Phone', approved: true }]
    });
    const legToken = await login('LEGIND1');
    const legRes = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${legToken}`)
      .send({
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-leg' }
      });
    assert.equal(legRes.statusCode, 400);
    assert.equal(legRes.body.message, 'Your account has no valid department. Please contact the administrator.');
  });

  await t.test('3. CSE HOD refused on ECE & non-academic indents; HOD self-approve & AO rules enforced', async () => {
    // Create ECE indent by admin
    const eceIndRes = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        department: 'ECE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-admin-pc' }
      });
    assert.equal(eceIndRes.statusCode, 201);
    const eceId = eceIndRes.body.data._id;

    // CSE HOD refused on ECE approve and reject
    const cseApproveEce = await request(app)
      .patch(`/api/indents/${eceId}/hod-approve`)
      .set('Authorization', `Bearer ${hodCseToken}`);
    assert.equal(cseApproveEce.statusCode, 403);

    const cseRejectEce = await request(app)
      .patch(`/api/indents/${eceId}/hod-reject`)
      .set('Authorization', `Bearer ${hodCseToken}`)
      .send({ reason: 'Not my dept' });
    assert.equal(cseRejectEce.statusCode, 403);

    // CSE HOD does not see ECE indent in GET /api/indents
    const hodListRes = await request(app)
      .get('/api/indents')
      .set('Authorization', `Bearer ${hodCseToken}`);
    assert.equal(hodListRes.statusCode, 200);
    assert.equal(hodListRes.body.data.some(i => i._id === eceId), false);

    // HOD self-approve allowed
    const hodSelfInd = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${hodCseToken}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-hod-phone' }
      });
    assert.equal(hodSelfInd.statusCode, 201);
    const hodSelfApprove = await request(app)
      .patch(`/api/indents/${hodSelfInd.body.data._id}/hod-approve`)
      .set('Authorization', `Bearer ${hodCseToken}`);
    assert.equal(hodSelfApprove.statusCode, 200);
    assert.equal(hodSelfApprove.body.data.indent.status, 'HOD_APPROVED');
    assertNoHodSkipped(hodSelfApprove.body, 'hod self-approve');

    const hodAudit = mem.auditLogs.find(a => a.action === 'INDENT_HOD_APPROVE' && a.details?.indentNo === hodSelfApprove.body.data.indent.indentNo);
    assert.equal(hodAudit.details.selfApproved, true);

    // AO refused on academic REQUESTED while HOD is available
    const aoWaitRes = await request(app)
      .patch(`/api/indents/${eceId}/ao-approve`)
      .set('Authorization', `Bearer ${aoToken}`);
    assert.equal(aoWaitRes.statusCode, 403);
    assert.equal(aoWaitRes.body.message, 'The Head of Department is available. This request is awaiting HOD approval.');

    // Library / Accounting / Admin Office requests approved directly by AO and refused for HOD
    for (const nonAcad of ['Library', 'Accounting', 'Admin Office']) {
      const naRes = await request(app)
        .post('/api/indents')
        .set('Authorization', `Bearer ${aoToken}`)
        .send({
          department: nonAcad,
          items: [{ itemId: 'i001', quantity: 1 }],
          confirmation: { method: 'biometric', deviceId: 'dev-ao-pc' }
        });
      assert.equal(naRes.statusCode, 201);
      const naId = naRes.body.data._id;

      const hodTry = await request(app)
        .patch(`/api/indents/${naId}/hod-approve`)
        .set('Authorization', `Bearer ${hodCseToken}`);
      assert.equal(hodTry.statusCode, 403);

      // AO self-approve allowed
      const aoDirect = await request(app)
        .patch(`/api/indents/${naId}/ao-approve`)
        .set('Authorization', `Bearer ${aoToken}`);
      assert.equal(aoDirect.statusCode, 200);
      assert.equal(aoDirect.body.data.indent.status, 'APPROVED');
      assertNoHodSkipped(aoDirect.body, `ao direct ${nonAcad}`);
    }

    // Faculty, staff, storekeeper cannot approve or reject
    for (const roleToken of [fac1Token, stfToken, skToken]) {
      assert.equal((await request(app).patch(`/api/indents/${eceId}/hod-approve`).set('Authorization', `Bearer ${roleToken}`)).statusCode, 403);
      assert.equal((await request(app).patch(`/api/indents/${eceId}/ao-approve`).set('Authorization', `Bearer ${roleToken}`)).statusCode, 403);
      assert.equal((await request(app).patch(`/api/indents/${eceId}/hod-reject`).set('Authorization', `Bearer ${roleToken}`).send({ reason: 'no' })).statusCode, 403);
      assert.equal((await request(app).patch(`/api/indents/${eceId}/ao-reject`).set('Authorization', `Bearer ${roleToken}`).send({ reason: 'no' })).statusCode, 403);
    }

    // Reject without, blank, or 501-char reason -> 400
    assert.equal((await request(app).patch(`/api/indents/${eceId}/hod-reject`).set('Authorization', `Bearer ${hodEceToken}`).send({})).statusCode, 400);
    assert.equal((await request(app).patch(`/api/indents/${eceId}/hod-reject`).set('Authorization', `Bearer ${hodEceToken}`).send({ reason: '   ' })).statusCode, 400);
    assert.equal((await request(app).patch(`/api/indents/${eceId}/hod-reject`).set('Authorization', `Bearer ${hodEceToken}`).send({ reason: 'x'.repeat(501) })).statusCode, 400);
  });

  await t.test('4. pending-ao lists only the three stage types oldest first with canApprove', async () => {
    initMemoryStore();
    mem.indents = []; // Clean slate for deterministic pending-ao assertions

    const createInd = async (token, dept, deviceId) => {
      const r = await request(app)
        .post('/api/indents')
        .set('Authorization', `Bearer ${token}`)
        .send({
          department: dept,
          items: [{ itemId: 'i001', quantity: 1 }],
          confirmation: { method: 'biometric', deviceId }
        });
      assert.equal(r.statusCode, 201);
      return r.body.data;
    };

    // 1. Academic REQUESTED with available HOD -> should NOT appear in pending-ao
    const cseAwaitHod = await createInd(fac1Token, 'CSE', 'dev-phone-aditya');
    // 2. Academic HOD_APPROVED -> AWAITING_AO
    const cseHodApproved = await createInd(fac1Token, 'CSE', 'dev-phone-aditya');
    await request(app).patch(`/api/indents/${cseHodApproved._id}/hod-approve`).set('Authorization', `Bearer ${hodCseToken}`);
    // 3. Non-academic REQUESTED -> AWAITING_AO_DIRECT
    const accDirect = await createInd(stfToken, 'Accounting', 'dev-phone-suresh');
    // 4. Academic REQUESTED with no active HOD (AIDS) -> AWAITING_HOD_UNAVAILABLE
    const aidsNoHod = await createInd(fac1Token, 'AIDS', 'dev-phone-aditya');

    // Adjust timestamps to guarantee oldest-first order verification
    mem.indents.find(i => i._id === aidsNoHod._id).createdAt = new Date(Date.now() - 10000);
    mem.indents.find(i => i._id === accDirect._id).createdAt = new Date(Date.now() - 20000);
    mem.indents.find(i => i._id === cseHodApproved._id).createdAt = new Date(Date.now() - 30000);

    const pendingRes = await request(app)
      .get('/api/indents/pending-ao')
      .set('Authorization', `Bearer ${aoToken}`);
    assert.equal(pendingRes.statusCode, 200);
    assert.equal(pendingRes.body.total, 3);
    assert.deepEqual(
      pendingRes.body.data.map(i => [i._id, i.stage, i.canApprove]),
      [
        [cseHodApproved._id, 'AWAITING_AO', true],
        [accDirect._id, 'AWAITING_AO_DIRECT', true],
        [aidsNoHod._id, 'AWAITING_HOD_UNAVAILABLE', true]
      ]
    );
    assert.equal(pendingRes.body.data.some(i => i._id === cseAwaitHod._id), false);
    assertNoHodSkipped(pendingRes.body, 'pending-ao');

    // Approve aidsNoHod -> verify hodSkipped is stored internally in mem but NOT in response
    const approveSkipRes = await request(app)
      .patch(`/api/indents/${aidsNoHod._id}/ao-approve`)
      .set('Authorization', `Bearer ${aoToken}`);
    assert.equal(approveSkipRes.statusCode, 200);
    assert.equal(approveSkipRes.body.data.indent.status, 'APPROVED');
    assertNoHodSkipped(approveSkipRes.body, 'ao approve skipped');
    assert.equal(mem.indents.find(i => i._id === aidsNoHod._id).hodSkipped, true);
  });

  await t.test('5. Concurrent double approve, concurrent double issue, stock rollback, and cancel status guards', async () => {
    // Double HOD approve
    const ind1Res = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 2 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    const ind1Id = ind1Res.body.data._id;

    const [h1, h2] = await Promise.all([
      request(app).patch(`/api/indents/${ind1Id}/hod-approve`).set('Authorization', `Bearer ${hodCseToken}`),
      request(app).patch(`/api/indents/${ind1Id}/hod-approve`).set('Authorization', `Bearer ${hodCseToken}`)
    ]);
    assert.deepEqual([h1.statusCode, h2.statusCode].sort(), [200, 409]);

    // Double AO approve
    const [a1, a2] = await Promise.all([
      request(app).patch(`/api/indents/${ind1Id}/ao-approve`).set('Authorization', `Bearer ${aoToken}`),
      request(app).patch(`/api/indents/${ind1Id}/ao-approve`).set('Authorization', `Bearer ${aoToken}`)
    ]);
    assert.deepEqual([a1.statusCode, a2.statusCode].sort(), [200, 409]);

    // Issue validation: non-integer, > requested, unknown item, nothing to issue -> 400
    assert.equal((await request(app).patch(`/api/indents/${ind1Id}/issue`).set('Authorization', `Bearer ${skToken}`).send({ itemsIssued: [{ itemId: 'i001', qtyIssued: 1.5 }] })).statusCode, 400);
    assert.equal((await request(app).patch(`/api/indents/${ind1Id}/issue`).set('Authorization', `Bearer ${skToken}`).send({ itemsIssued: [{ itemId: 'i001', qtyIssued: 3 }] })).statusCode, 400);
    assert.equal((await request(app).patch(`/api/indents/${ind1Id}/issue`).set('Authorization', `Bearer ${skToken}`).send({ itemsIssued: [{ itemId: 'unknown', qtyIssued: 1 }] })).statusCode, 400);
    assert.equal((await request(app).patch(`/api/indents/${ind1Id}/issue`).set('Authorization', `Bearer ${skToken}`).send({ itemsIssued: [{ itemId: 'i001', qtyIssued: 0 }] })).statusCode, 400);

    // Double concurrent issue -> one 200, one 409, stock deducted once
    const stockBefore = mem.items.find(i => i._id === 'i001').stock;
    const [is1, is2] = await Promise.all([
      request(app).patch(`/api/indents/${ind1Id}/issue`).set('Authorization', `Bearer ${skToken}`).send({}),
      request(app).patch(`/api/indents/${ind1Id}/issue`).set('Authorization', `Bearer ${skToken}`).send({})
    ]);
    assert.deepEqual([is1.statusCode, is2.statusCode].sort(), [200, 409]);
    assert.equal(mem.items.find(i => i._id === 'i001').stock, stockBefore - 2);

    // Rollback on second item insufficient stock
    const ind2Res = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'AIDS',
        items: [
          { itemId: 'i001', quantity: 2 },
          { itemId: 'i004', quantity: 2 } // i004 initial stock is 6
        ],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    const ind2Id = ind2Res.body.data._id;
    await request(app).patch(`/api/indents/${ind2Id}/ao-approve`).set('Authorization', `Bearer ${aoToken}`);

    // Lower i004 stock to 1 so second item deduction fails
    const item1Before = mem.items.find(i => i._id === 'i001').stock;
    mem.items.find(i => i._id === 'i004').stock = 1;

    const rollbackRes = await request(app)
      .patch(`/api/indents/${ind2Id}/issue`)
      .set('Authorization', `Bearer ${skToken}`)
      .send({});
    assert.equal(rollbackRes.statusCode, 400);
    assert.equal(mem.items.find(i => i._id === 'i001').stock, item1Before, 'First item stock must roll back');
    assert.equal(mem.items.find(i => i._id === 'i004').stock, 1);
    assert.equal(mem.indents.find(i => i._id === ind2Id).status, 'APPROVED', 'Indent status must roll back to APPROVED');
    assert.equal(mem.indents.find(i => i._id === ind2Id).items[0].qtyIssued, 0);

    // Issue from non-APPROVED fails with 409
    const reqInd = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    assert.equal(
      (await request(app).patch(`/api/indents/${reqInd.body.data._id}/issue`).set('Authorization', `Bearer ${skToken}`)).statusCode,
      409
    );

    // Cancel from ISSUED -> 409; Cancel from REJECTED -> 409; Cancel from REQUESTED -> 200
    assert.equal((await request(app).patch(`/api/indents/${ind1Id}/cancel`).set('Authorization', `Bearer ${adminToken}`)).statusCode, 409);

    const rejInd = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    await request(app)
      .patch(`/api/indents/${rejInd.body.data._id}/hod-reject`)
      .set('Authorization', `Bearer ${hodCseToken}`)
      .send({ reason: 'Not needed' });
    assert.equal((await request(app).patch(`/api/indents/${rejInd.body.data._id}/cancel`).set('Authorization', `Bearer ${fac1Token}`)).statusCode, 409);
  });

  await t.test('6. Query operator injection & GET /api/indents validation', async () => {
    assert.equal((await request(app).get('/api/indents?status[$ne]=ISSUED').set('Authorization', `Bearer ${adminToken}`)).statusCode, 400);
    assert.equal((await request(app).get('/api/indents?department[$gt]=').set('Authorization', `Bearer ${adminToken}`)).statusCode, 400);
    assert.equal((await request(app).get('/api/indents?search[$regex]=.*').set('Authorization', `Bearer ${adminToken}`)).statusCode, 400);
    assert.equal((await request(app).get('/api/indents?status=BOGUS').set('Authorization', `Bearer ${adminToken}`)).statusCode, 400);
    assert.equal((await request(app).get('/api/indents?department=cse').set('Authorization', `Bearer ${adminToken}`)).statusCode, 400);
    assert.equal((await request(app).get('/api/indents?search=IND-2026.*+?').set('Authorization', `Bearer ${adminToken}`)).statusCode, 200);
  });

  await t.test('7. Alias /reject routes by role/status and accepts legacy remarks; ao-reject works cleanly', async () => {
    // 1. AO reject via /ao-reject
    const naRes = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${stfToken}`)
      .send({
        department: 'Accounting',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-suresh' }
      });
    assert.equal(naRes.statusCode, 201);

    const aoRej = await request(app)
      .patch(`/api/indents/${naRes.body.data._id}/ao-reject`)
      .set('Authorization', `Bearer ${aoToken}`)
      .send({ reason: 'Insufficient justification' });
    assert.equal(aoRej.statusCode, 200);
    assert.equal(aoRej.body.data.indent.status, 'REJECTED');
    assert.equal(aoRej.body.data.indent.rejectedStage, 'AO');
    assert.equal(aoRej.body.data.indent.rejectionReason, 'Insufficient justification');

    // 2. Admin /reject on HOD_APPROVED -> AO stage with legacy remarks
    const cseRes = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    await request(app).patch(`/api/indents/${cseRes.body.data._id}/hod-approve`).set('Authorization', `Bearer ${hodCseToken}`);

    const adminAoRej = await request(app)
      .patch(`/api/indents/${cseRes.body.data._id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ remarks: 'Admin rejected at AO stage' });
    assert.equal(adminAoRej.statusCode, 200);
    assert.equal(adminAoRej.body.data.indent.status, 'REJECTED');
    assert.equal(adminAoRej.body.data.indent.rejectedStage, 'AO');
    assert.equal(adminAoRej.body.data.indent.rejectionReason, 'Admin rejected at AO stage');

    // 3. Admin /reject on REQUESTED -> HOD stage
    const cseRes2 = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${fac1Token}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    const adminHodRej = await request(app)
      .patch(`/api/indents/${cseRes2.body.data._id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Admin rejected at HOD stage' });
    assert.equal(adminHodRej.statusCode, 200);
    assert.equal(adminHodRej.body.data.indent.rejectedStage, 'HOD');
  });
});
