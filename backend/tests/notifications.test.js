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

test('Phase 6 - Notifications Model, Service, Endpoints & Workflow Triggers', async (t) => {
  initMemoryStore();

  const facToken = await login('FAC101');
  const stfToken = await login('STF101');
  const hodCseToken = await login('HOD01');
  const aoToken = await login('AO01');
  const skToken = await login('SK001');
  const adminToken = await login('EMP001');

  const facUser = mem.users.find(u => u.staffId === 'FAC101');
  const stfUser = mem.users.find(u => u.staffId === 'STF101');
  const hodCseUser = mem.users.find(u => u.staffId === 'HOD01');
  const aoUser = mem.users.find(u => u.staffId === 'AO01');
  const skUser = mem.users.find(u => u.staffId === 'SK001');
  const adminUser = mem.users.find(u => u.staffId === 'EMP001');

  await t.test('1. Academic flow triggers exact notifications and excludes actor', async () => {
    mem.notifications = [];

    // 1a. Faculty creates CSE indent -> CSE HOD notified
    const createRes = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${facToken}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    assert.equal(createRes.statusCode, 201);
    const ind = createRes.body.data;

    const hodNotifRes = await request(app).get('/api/notifications').set('Authorization', `Bearer ${hodCseToken}`);
    assert.equal(hodNotifRes.statusCode, 200);
    assert.equal(hodNotifRes.body.total, 1);
    assert.equal(hodNotifRes.body.data[0].title, 'New indent awaiting approval');
    assert.equal(hodNotifRes.body.data[0].message, `New indent ${ind.indentNo} from CSE awaiting your approval.`);
    assert.equal(hodNotifRes.body.data[0].indent, ind._id);
    assert.equal(hodNotifRes.body.data[0].read, false);

    // AO not notified yet
    assert.equal((await request(app).get('/api/notifications/unread-count').set('Authorization', `Bearer ${aoToken}`)).body.data.count, 0);

    // 1b. HOD approves -> AO and Faculty notified, NOT HOD self
    const hodApp = await request(app).patch(`/api/indents/${ind._id}/hod-approve`).set('Authorization', `Bearer ${hodCseToken}`);
    assert.equal(hodApp.statusCode, 200);

    const aoNotifs = await request(app).get('/api/notifications').set('Authorization', `Bearer ${aoToken}`);
    assert.equal(aoNotifs.body.total, 1);
    assert.equal(aoNotifs.body.data[0].title, 'Indent awaiting AO approval');
    assert.equal(aoNotifs.body.data[0].message, `Indent ${ind.indentNo} from CSE was approved by the HOD and awaits your approval.`);

    const facNotifs1 = await request(app).get('/api/notifications').set('Authorization', `Bearer ${facToken}`);
    assert.equal(facNotifs1.body.total, 1);
    assert.equal(facNotifs1.body.data[0].title, 'Indent approved by HOD');
    assert.equal(facNotifs1.body.data[0].message, `Your indent ${ind.indentNo} was approved by the HOD of CSE and is awaiting AO approval.`);

    // 1c. AO approves -> Faculty and Storekeeper notified
    const aoApp = await request(app).patch(`/api/indents/${ind._id}/ao-approve`).set('Authorization', `Bearer ${aoToken}`);
    assert.equal(aoApp.statusCode, 200);

    const facNotifs2 = await request(app).get('/api/notifications').set('Authorization', `Bearer ${facToken}`);
    assert.equal(facNotifs2.body.data[0].title, 'Indent approved');
    assert.equal(facNotifs2.body.data[0].message, `Your indent ${ind.indentNo} was approved by AO and sent to the store.`);

    const skNotifs = await request(app).get('/api/notifications').set('Authorization', `Bearer ${skToken}`);
    assert.equal(skNotifs.body.total, 1);
    assert.equal(skNotifs.body.data[0].title, 'Indent ready to issue');
    assert.equal(skNotifs.body.data[0].message, `Indent ${ind.indentNo} from CSE is approved and ready to issue.`);

    // 1d. Storekeeper issues -> Faculty notified
    const issueRes = await request(app).patch(`/api/indents/${ind._id}/issue`).set('Authorization', `Bearer ${skToken}`).send({});
    assert.equal(issueRes.statusCode, 200);

    const facNotifs3 = await request(app).get('/api/notifications').set('Authorization', `Bearer ${facToken}`);
    assert.equal(facNotifs3.body.data[0].title, 'Indent issued');
    assert.equal(facNotifs3.body.data[0].message, `Your indent ${ind.indentNo} has been issued.`);
    // Storekeeper never notified of own issue
    assert.equal(mem.notifications.some(n => String(n.user) === skUser._id && n.title === 'Indent issued'), false);
  });

  await t.test('2. Non-academic, unavailable HOD, rejections, self-actions & availability notifications', async () => {
    mem.notifications = [];

    // 2a. Non-academic request -> AO notified directly
    const stfInd = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${stfToken}`)
      .send({
        department: 'Accounting',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-suresh' }
      });
    assert.equal(stfInd.statusCode, 201);
    const aoList1 = await request(app).get('/api/notifications').set('Authorization', `Bearer ${aoToken}`);
    assert.equal(aoList1.body.data[0].title, 'New indent awaiting approval');
    assert.equal(aoList1.body.data[0].message, `New indent ${stfInd.body.data.indentNo} from Accounting awaiting your approval.`);

    // AO rejects -> Staff notified with AO rejection reason
    await request(app)
      .patch(`/api/indents/${stfInd.body.data._id}/ao-reject`)
      .set('Authorization', `Bearer ${aoToken}`)
      .send({ reason: 'Try next week' });
    const stfNotifs = await request(app).get('/api/notifications').set('Authorization', `Bearer ${stfToken}`);
    assert.equal(stfNotifs.body.data[0].title, 'Indent rejected');
    assert.equal(stfNotifs.body.data[0].message, `Your indent ${stfInd.body.data.indentNo} was rejected by AO. Reason: Try next week`);

    // 2b. HOD toggles unavailable -> AO notified; repeat -> no notification; toggles back -> AO notified
    mem.notifications = [];
    await request(app).patch('/api/users/me/availability').set('Authorization', `Bearer ${hodCseToken}`).send({ available: false });
    let aoAvail = await request(app).get('/api/notifications').set('Authorization', `Bearer ${aoToken}`);
    assert.equal(aoAvail.body.total, 1);
    assert.equal(aoAvail.body.data[0].title, 'HOD availability changed');
    assert.equal(
      aoAvail.body.data[0].message,
      `${hodCseUser.name} (HOD, CSE) is now unavailable. CSE requests can be approved by AO.`
    );

    // Repeat false -> no new notification
    await request(app).patch('/api/users/me/availability').set('Authorization', `Bearer ${hodCseToken}`).send({ available: false });
    assert.equal((await request(app).get('/api/notifications').set('Authorization', `Bearer ${aoToken}`)).body.total, 1);

    // Academic indent while CSE HOD unavailable -> AO notified (and no skipped-HOD wording!)
    const unavailInd = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${facToken}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    assert.equal(unavailInd.statusCode, 201);
    aoAvail = await request(app).get('/api/notifications').set('Authorization', `Bearer ${aoToken}`);
    assert.equal(aoAvail.body.total, 2);
    assert.equal(aoAvail.body.data[0].title, 'New indent awaiting approval');
    assert.equal(aoAvail.body.data[0].message, `New indent ${unavailInd.body.data.indentNo} from CSE awaiting your approval.`);

    // Toggle back available -> AO notified
    await request(app).patch('/api/users/me/availability').set('Authorization', `Bearer ${hodCseToken}`).send({ available: true });
    aoAvail = await request(app).get('/api/notifications').set('Authorization', `Bearer ${aoToken}`);
    assert.equal(aoAvail.body.data[0].message, `${hodCseUser.name} (HOD, CSE) is available again.`);

    // HOD rejects indent -> requester notified
    const rejInd = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${facToken}`)
      .send({
        department: 'CSE',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
      });
    await request(app)
      .patch(`/api/indents/${rejInd.body.data._id}/hod-reject`)
      .set('Authorization', `Bearer ${hodCseToken}`)
      .send({ reason: 'Quota reached' });
    const facRej = await request(app).get('/api/notifications').set('Authorization', `Bearer ${facToken}`);
    assert.equal(facRej.body.data[0].title, 'Indent rejected');
    assert.equal(facRej.body.data[0].message, `Your indent ${rejInd.body.data.indentNo} was rejected by the HOD. Reason: Quota reached`);

    // 2c. Self-actions never notify self (AO creates non-academic and self-approves)
    mem.notifications = [];
    const aoSelf = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${aoToken}`)
      .send({
        department: 'Library',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-ao-pc' }
      });
    await request(app).patch(`/api/indents/${aoSelf.body.data._id}/ao-approve`).set('Authorization', `Bearer ${aoToken}`);
    assert.equal((await request(app).get('/api/notifications').set('Authorization', `Bearer ${aoToken}`)).body.total, 0);

    // Ensure no notification mentions skipped-HOD or self-approval
    const allNotifText = JSON.stringify(mem.notifications).toLowerCase();
    assert.equal(allNotifText.includes('skip'), false);
    assert.equal(allNotifText.includes('self'), false);
  });

  await t.test('3. AO fallback to active admin when no active AO exists', async () => {
    mem.notifications = [];
    const origAoActive = aoUser.active;
    aoUser.active = false;

    try {
      const res = await request(app)
        .post('/api/indents')
        .set('Authorization', `Bearer ${stfToken}`)
        .send({
          department: 'Accounting',
          items: [{ itemId: 'i001', quantity: 1 }],
          confirmation: { method: 'biometric', deviceId: 'dev-phone-suresh' }
        });
      assert.equal(res.statusCode, 201);

      const adminNotifs = await request(app).get('/api/notifications').set('Authorization', `Bearer ${adminToken}`);
      assert.equal(adminNotifs.body.total, 1);
      assert.equal(adminNotifs.body.data[0].title, 'New indent awaiting approval');
    } finally {
      aoUser.active = origAoActive;
    }
  });

  await t.test('4. Pagination limits, read, unread-count, read-all, and cross-user isolation', async () => {
    mem.notifications = [];
    for (let i = 1; i <= 5; i++) {
      mem.notifications.push({
        _id: `n_test_${i}`,
        user: facUser._id,
        title: `Title ${i}`,
        message: `Message ${i}`,
        indent: null,
        read: false,
        createdAt: new Date(Date.now() + i * 1000)
      });
    }
    mem.notifications.push({
      _id: 'n_other_user',
      user: stfUser._id,
      title: 'Other user notif',
      message: 'Private',
      indent: null,
      read: false,
      createdAt: new Date()
    });

    // Invalid pagination -> 400
    assert.equal((await request(app).get('/api/notifications?limit=101').set('Authorization', `Bearer ${facToken}`)).statusCode, 400);
    assert.equal((await request(app).get('/api/notifications?limit=0').set('Authorization', `Bearer ${facToken}`)).statusCode, 400);
    assert.equal((await request(app).get('/api/notifications?page=0').set('Authorization', `Bearer ${facToken}`)).statusCode, 400);
    assert.equal((await request(app).get('/api/notifications?limit=abc').set('Authorization', `Bearer ${facToken}`)).statusCode, 400);

    // Pagination page=2&limit=2, newest first
    const page2 = await request(app).get('/api/notifications?page=2&limit=2').set('Authorization', `Bearer ${facToken}`);
    assert.equal(page2.statusCode, 200);
    assert.equal(page2.body.total, 5);
    assert.equal(page2.body.page, 2);
    assert.equal(page2.body.limit, 2);
    assert.deepEqual(page2.body.data.map(n => n._id), ['n_test_3', 'n_test_2']);

    // Unread count
    assert.equal((await request(app).get('/api/notifications/unread-count').set('Authorization', `Bearer ${facToken}`)).body.data.count, 5);

    // Cannot mark another user's notification read -> 404
    const crossRead = await request(app)
      .patch('/api/notifications/n_other_user/read')
      .set('Authorization', `Bearer ${facToken}`);
    assert.equal(crossRead.statusCode, 404);

    // Mark single notification read
    const readOne = await request(app)
      .patch('/api/notifications/n_test_5/read')
      .set('Authorization', `Bearer ${facToken}`);
    assert.equal(readOne.statusCode, 200);
    assert.equal(readOne.body.data.read, true);
    assert.equal((await request(app).get('/api/notifications/unread-count').set('Authorization', `Bearer ${facToken}`)).body.data.count, 4);

    // Mark all read
    const readAll = await request(app)
      .patch('/api/notifications/read-all')
      .set('Authorization', `Bearer ${facToken}`);
    assert.equal(readAll.statusCode, 200);
    assert.equal(readAll.body.data.updated, 4);
    assert.equal((await request(app).get('/api/notifications/unread-count').set('Authorization', `Bearer ${facToken}`)).body.data.count, 0);
    // Other user's notification still unread
    assert.equal((await request(app).get('/api/notifications/unread-count').set('Authorization', `Bearer ${stfToken}`)).body.data.count, 1);
  });

  await t.test('5. Failure creating notifications never fails the main request', async () => {
    const savedNotifs = mem.notifications;
    mem.notifications = null; // triggers TypeError inside createNotifications
    try {
      const res = await request(app)
        .post('/api/indents')
        .set('Authorization', `Bearer ${facToken}`)
        .send({
          department: 'CSE',
          items: [{ itemId: 'i001', quantity: 1 }],
          confirmation: { method: 'biometric', deviceId: 'dev-phone-aditya' }
        });
      assert.equal(res.statusCode, 201);
    } finally {
      mem.notifications = savedNotifs;
    }
  });
});
