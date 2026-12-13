require('dotenv').config();
delete process.env.MONGO_URI;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_for_password_security';

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const app = require('../app');
const { mem, initMemoryStore } = require('../src/services/store');
const {
  validatePasswordPolicy,
  generateTemporaryPassword,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH
} = require('../src/utils/passwordPolicy');

test('Backend Password Security & Mandatory First-Login Change', async (t) => {
  const originalEnforceFlag = process.env.ENFORCE_MUST_CHANGE_PASSWORD;

  t.after(() => {
    if (originalEnforceFlag === undefined) {
      delete process.env.ENFORCE_MUST_CHANGE_PASSWORD;
    } else {
      process.env.ENFORCE_MUST_CHANGE_PASSWORD = originalEnforceFlag;
    }
    initMemoryStore();
  });

  function seedTempUsers() {
    initMemoryStore();
    delete process.env.ENFORCE_MUST_CHANGE_PASSWORD;
    const tempHash = bcrypt.hashSync('TempReconcile#2026', 10);
    mem.users = mem.users.map(u => {
      if (u.staffId === 'HOD02' || u.staffId === 'AO01' || u.staffId === 'STF101') {
        return {
          ...u,
          passwordHash: tempHash,
          mustChangePassword: true,
          tokenVersion: 0
        };
      }
      return u;
    });
  }

  await t.test('1 & 2. Login succeeds with mustChangePassword: true and exposes flag without passwordHash', async () => {
    seedTempUsers();

    for (const staffId of ['HOD02', 'AO01', 'STF101']) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ staffId, password: 'TempReconcile#2026' });

      assert.equal(res.statusCode, 200);
      assert.ok(res.body.data.token);
      assert.equal(res.body.data.user.staffId, staffId);
      assert.equal(res.body.data.user.mustChangePassword, true);
      assert.equal(res.body.data.user.passwordHash, undefined);
      assert.equal(res.body.data.user.tokenVersion, undefined);

      const meRes = await request(app)
        .get('/api/me')
        .set('Authorization', `Bearer ${res.body.data.token}`);
      assert.equal(meRes.statusCode, 200);
      assert.equal(meRes.body.data.mustChangePassword, true);
      assert.equal(meRes.body.data.passwordHash, undefined);
      assert.equal(meRes.body.data.tokenVersion, undefined);
    }
  });

  await t.test('3, 8, 9 & Session invalidation: Successful password change updates hash, clears mustChangePassword, preserves devices/fields, invalidates old JWT', async () => {
    seedTempUsers();
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'HOD02', password: 'TempReconcile#2026' });
    const oldToken = loginRes.body.data.token;
    const beforeUser = structuredClone(mem.users.find(u => u.staffId === 'HOD02'));
    const oldHash = beforeUser.passwordHash;

    const changeRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${oldToken}`)
      .send({ oldPassword: 'TempReconcile#2026', newPassword: 'Vikram@Personal2026!' });

    assert.equal(changeRes.statusCode, 200);
    assert.equal(changeRes.body.data.user.mustChangePassword, false);
    assert.ok(changeRes.body.data.token);
    assert.notEqual(changeRes.body.data.token, oldToken);
    assert.equal(changeRes.body.data.user.passwordHash, undefined);

    const afterUser = mem.users.find(u => u.staffId === 'HOD02');
    assert.equal(afterUser.mustChangePassword, false);
    assert.notEqual(afterUser.passwordHash, oldHash);
    assert.notEqual(afterUser.passwordHash, 'Vikram@Personal2026!');
    assert.equal(await bcrypt.compare('Vikram@Personal2026!', afterUser.passwordHash), true);
    assert.ok(afterUser.passwordChangedAt instanceof Date);
    // Devices, role, department, email preserved
    assert.deepEqual(afterUser.devices, beforeUser.devices);
    assert.equal(afterUser.role, beforeUser.role);
    assert.equal(afterUser.department, beforeUser.department);
    assert.equal(afterUser.email, beforeUser.email);

    // Old token is invalidated immediately
    const oldTokenAttempt = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${oldToken}`);
    assert.equal(oldTokenAttempt.statusCode, 401);

    // Rotated token works immediately
    const newTokenAttempt = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${changeRes.body.data.token}`);
    assert.equal(newTokenAttempt.statusCode, 200);
    assert.equal(newTokenAttempt.body.data.mustChangePassword, false);

    // Old temporary password no longer logs in; new password logs in
    const oldPassLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'HOD02', password: 'TempReconcile#2026' });
    assert.equal(oldPassLogin.statusCode, 401);

    const newPassLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'HOD02', password: 'Vikram@Personal2026!' });
    assert.equal(newPassLogin.statusCode, 200);
    assert.equal(newPassLogin.body.data.user.mustChangePassword, false);
  });

  await t.test('4, 5, 6 & 7. Rejects wrong current password, empty/blank, weak, oversized, reused, and default Password@123 for temp accounts', async () => {
    seedTempUsers();
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'AO01', password: 'TempReconcile#2026' });
    const aoToken = loginRes.body.data.token;
    const initialHash = mem.users.find(u => u.staffId === 'AO01').passwordHash;

    // Wrong current password
    const wrongCurrent = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${aoToken}`)
      .send({ oldPassword: 'WrongCurrent@2026', newPassword: 'AoOfficer#New2026!' });
    assert.equal(wrongCurrent.statusCode, 400);

    // Empty & whitespace-only passwords
    for (const emptyPwd of ['', '   ', '            ']) {
      const emptyRes = await request(app)
        .post('/api/auth/change-password')
        .set('Authorization', `Bearer ${aoToken}`)
        .send({ oldPassword: 'TempReconcile#2026', newPassword: emptyPwd });
      assert.equal(emptyRes.statusCode, 400);
    }

    // Weak passwords (<12 chars, no complexity, >128 chars) + Password@123 for mustChangePassword account
    const tooLong = 'Aa1!' + 'x'.repeat(MAX_PASSWORD_LENGTH);
    for (const badPwd of [
      'Short@123',
      'abcdefghijkl',
      '123456789012',
      'OnlyLettersAbc',
      'MissingSpecial12',
      'Password@123',
      tooLong
    ]) {
      const badRes = await request(app)
        .post('/api/auth/change-password')
        .set('Authorization', `Bearer ${aoToken}`)
        .send({ oldPassword: 'TempReconcile#2026', newPassword: badPwd });
      assert.equal(badRes.statusCode, 400, `Expected 400 for bad password length=${badPwd.length}`);
    }

    // Password reuse rejected
    const reuseRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${aoToken}`)
      .send({ oldPassword: 'TempReconcile#2026', newPassword: 'TempReconcile#2026' });
    assert.equal(reuseRes.statusCode, 400);
    assert.match(reuseRes.body.message, /different from your current password/i);

    // Hash and mustChangePassword remain unchanged after failed attempts
    const aoUser = mem.users.find(u => u.staffId === 'AO01');
    assert.equal(aoUser.passwordHash, initialHash);
    assert.equal(aoUser.mustChangePassword, true);

    assert.equal(validatePasswordPolicy('ValidUser#2026').valid, true);
    assert.equal(MIN_PASSWORD_LENGTH, 12);
    assert.equal(MAX_PASSWORD_LENGTH, 128);
  });

  await t.test('10 & 11. Enforcement is disabled by default and existing accounts with mustChangePassword: false continue working', async () => {
    seedTempUsers();

    // Default (ENFORCE_MUST_CHANGE_PASSWORD unset / false): AO01 with mustChangePassword=true can still access business endpoints
    const aoLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'AO01', password: 'TempReconcile#2026' });
    const aoToken = aoLogin.body.data.token;

    const pendingRes = await request(app)
      .get('/api/indents/pending-ao')
      .set('Authorization', `Bearer ${aoToken}`);
    assert.equal(pendingRes.statusCode, 200);

    const unitsRes = await request(app)
      .get('/api/units')
      .set('Authorization', `Bearer ${aoToken}`);
    assert.equal(unitsRes.statusCode, 200);

    // Explicit ENFORCE_MUST_CHANGE_PASSWORD=false also keeps existing mustChangePassword=false accounts unaffected
    process.env.ENFORCE_MUST_CHANGE_PASSWORD = 'false';
    const facLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'FAC101', password: 'Password@123' });
    const itemsRes = await request(app)
      .get('/api/items')
      .set('Authorization', `Bearer ${facLogin.body.data.token}`);
    assert.equal(itemsRes.statusCode, 200);
  });

  await t.test('12, 13 & 14. Enforcement enabled restricts mustChangePassword: true users to auth/change-password/logout/me, unblocks after change, leaves others unaffected', async () => {
    seedTempUsers();
    process.env.ENFORCE_MUST_CHANGE_PASSWORD = 'true';

    // User who must change password (STF101)
    const stfLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'STF101', password: 'TempReconcile#2026' });
    const stfToken = stfLogin.body.data.token;
    assert.equal(stfLogin.body.data.user.mustChangePassword, true);

    // Protected business endpoints MUST be blocked with 403 MUST_CHANGE_PASSWORD
    const blockedItems = await request(app)
      .get('/api/items')
      .set('Authorization', `Bearer ${stfToken}`);
    assert.equal(blockedItems.statusCode, 403);
    assert.equal(blockedItems.body.code, 'MUST_CHANGE_PASSWORD');

    const blockedIndent = await request(app)
      .post('/api/indents')
      .set('Authorization', `Bearer ${stfToken}`)
      .send({
        department: 'Accounting',
        items: [{ itemId: 'i001', quantity: 1 }],
        confirmation: { method: 'biometric', deviceId: 'dev-phone-suresh' }
      });
    assert.equal(blockedIndent.statusCode, 403);
    assert.equal(blockedIndent.body.code, 'MUST_CHANGE_PASSWORD');

    const blockedUnits = await request(app)
      .get('/api/units')
      .set('Authorization', `Bearer ${stfToken}`);
    assert.equal(blockedUnits.statusCode, 403);

    const blockedNotif = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${stfToken}`);
    assert.equal(blockedNotif.statusCode, 403);

    // Essential auth endpoints remain accessible during enforcement: /me and /change-password
    const meAllowed = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${stfToken}`);
    assert.equal(meAllowed.statusCode, 200);
    assert.equal(meAllowed.body.data.mustChangePassword, true);

    // Unaffected account with mustChangePassword: false (FAC101) continues normal usage while enforcement is ON
    const facLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'FAC101', password: 'Password@123' });
    const facItems = await request(app)
      .get('/api/items')
      .set('Authorization', `Bearer ${facLogin.body.data.token}`);
    assert.equal(facItems.statusCode, 200);

    // User changes password while enforcement is enabled
    const changeRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${stfToken}`)
      .send({ oldPassword: 'TempReconcile#2026', newPassword: 'Suresh@Private2026!' });
    assert.equal(changeRes.statusCode, 200);
    assert.equal(changeRes.body.data.user.mustChangePassword, false);

    // Old token rejected; new token now accesses business endpoints cleanly
    const oldTokenAfter = await request(app)
      .get('/api/items')
      .set('Authorization', `Bearer ${stfToken}`);
    assert.equal(oldTokenAfter.statusCode, 401);

    const newItemsAccess = await request(app)
      .get('/api/items')
      .set('Authorization', `Bearer ${changeRes.body.data.token}`);
    assert.equal(newItemsAccess.statusCode, 200);

    // Logout is allowed during enforcement & invalidates session
    const hodLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'HOD02', password: 'TempReconcile#2026' });
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${hodLogin.body.data.token}`);
    assert.equal(logoutRes.statusCode, 200);

    const postLogoutMe = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${hodLogin.body.data.token}`);
    assert.equal(postLogoutMe.statusCode, 401);
  });

  await t.test('15. Unauthenticated / cross-user access cannot change another user password', async () => {
    seedTempUsers();

    // Unauthenticated rejected (401)
    const unauthRes = await request(app)
      .post('/api/auth/change-password')
      .send({ oldPassword: 'Password@123', newPassword: 'HackerPassword#2026' });
    assert.equal(unauthRes.statusCode, 401);

    // Even if userId or staffId of another user is injected in body, changePassword strictly targets req.user._id
    const facLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'FAC101', password: 'Password@123' });
    const aoUser = mem.users.find(u => u.staffId === 'AO01');
    const aoHashBefore = aoUser.passwordHash;

    const spoofAttempt = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${facLogin.body.data.token}`)
      .send({
        userId: aoUser._id,
        staffId: 'AO01',
        oldPassword: 'TempReconcile#2026', // AO01's password, NOT FAC101's
        newPassword: 'HijackedPassword#2026'
      });
    assert.equal(spoofAttempt.statusCode, 400);
    assert.equal(aoUser.passwordHash, aoHashBefore);
  });

  await t.test('16 (Task 4A). Admin password reset generates secure temporary password, sets mustChangePassword=true, increments tokenVersion, invalidates old JWT, preserves devices, and emits audit', async () => {
    seedTempUsers();
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'EMP001', password: 'Password@123' });
    const adminToken = adminLogin.body.data.token;

    const facLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'FAC101', password: 'Password@123' });
    const facTokenBefore = facLogin.body.data.token;
    const facBefore = structuredClone(mem.users.find(u => u.staffId === 'FAC101'));

    // Weak/default explicit tempPassword rejected
    const badReset = await request(app)
      .post(`/api/users/${facBefore._id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tempPassword: 'Password@123' });
    assert.equal(badReset.statusCode, 400);

    // CSPRNG temporary password generated when omitted
    const resetRes = await request(app)
      .post(`/api/users/${facBefore._id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    assert.equal(resetRes.statusCode, 200);
    const tempPw = resetRes.body.data.temporaryPassword;
    assert.ok(typeof tempPw === 'string' && tempPw.length >= MIN_PASSWORD_LENGTH);
    assert.notEqual(tempPw, 'Password@123');
    assert.equal(validatePasswordPolicy(tempPw, { forbidDemoPassword: true }).valid, true);
    assert.equal(resetRes.body.data.mustChangePassword, true);
    assert.equal(resetRes.body.data.passwordHash, undefined);
    assert.equal(resetRes.body.data.tokenVersion, undefined);

    const facAfter = mem.users.find(u => u.staffId === 'FAC101');
    assert.equal(facAfter.mustChangePassword, true);
    assert.equal(facAfter.tokenVersion, (facBefore.tokenVersion || 0) + 1);
    assert.deepEqual(facAfter.devices, facBefore.devices);

    // Old JWT is invalidated immediately
    const oldTokenCheck = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${facTokenBefore}`);
    assert.equal(oldTokenCheck.statusCode, 401);

    // Audit event recorded without exposing temp password
    const resetAudit = mem.auditLogs.find(a => a.action === 'PASSWORD_RESET_ADMIN' && a.details?.targetUserId === facBefore._id);
    assert.ok(resetAudit);
    assert.equal(JSON.stringify(resetAudit).includes(tempPw), false);

    // New temporary password authenticates and exposes mustChangePassword=true
    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'FAC101', password: tempPw });
    assert.equal(newLogin.statusCode, 200);
    assert.equal(newLogin.body.data.user.mustChangePassword, true);

    // Subsequent user list & profile responses never include temporaryPassword or passwordHash
    const usersListRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(usersListRes.statusCode, 200);
    const facListed = usersListRes.body.data.find(u => u.staffId === 'FAC101');
    assert.equal(facListed.temporaryPassword, undefined);
    assert.equal(facListed.passwordHash, undefined);
    assert.equal(facListed.tokenVersion, undefined);
  });

  await t.test('17 (Task 4B). User creation avoids predictable default password, generates unique secure temp password once, and never exposes it in later queries', async () => {
    seedTempUsers();
    const adminLogin = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'EMP001', password: 'Password@123' });
    const adminToken = adminLogin.body.data.token;

    // Reject explicit Password@123 on create
    const badCreate = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'FAC_BAD', name: 'Bad Pwd', role: 'ao', tempPassword: 'Password@123' });
    assert.equal(badCreate.statusCode, 400);

    // Two generated users receive distinct CSPRNG temp passwords
    const c1 = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'AO_NEW1', name: 'AO One', role: 'ao' });
    const c2 = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ staffId: 'AO_NEW2', name: 'AO Two', role: 'ao' });

    assert.equal(c1.statusCode, 201);
    assert.equal(c2.statusCode, 201);
    assert.ok(c1.body.data.temporaryPassword);
    assert.ok(c2.body.data.temporaryPassword);
    assert.notEqual(c1.body.data.temporaryPassword, 'Password@123');
    assert.notEqual(c1.body.data.temporaryPassword, c2.body.data.temporaryPassword);
    assert.equal(validatePasswordPolicy(c1.body.data.temporaryPassword, { forbidDemoPassword: true }).valid, true);
    assert.equal(c1.body.data.mustChangePassword, true);
    assert.equal(c1.body.data.passwordHash, undefined);
    assert.equal(c1.body.data.tokenVersion, undefined);

    // Generated password cannot reuse hardcoded Password@123
    const demoLoginFail = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'AO_NEW1', password: 'Password@123' });
    assert.equal(demoLoginFail.statusCode, 401);

    // Works with generated temp password
    const tempLoginOk = await request(app)
      .post('/api/auth/login')
      .send({ staffId: 'AO_NEW1', password: c1.body.data.temporaryPassword });
    assert.equal(tempLoginOk.statusCode, 200);
    assert.equal(tempLoginOk.body.data.user.mustChangePassword, true);

    // Not exposed on later GET /api/users or GET /api/me
    const listRes = await request(app).get('/api/users').set('Authorization', `Bearer ${adminToken}`);
    const aoListed = listRes.body.data.find(u => u.staffId === 'AO_NEW1');
    assert.equal(aoListed.temporaryPassword, undefined);
    assert.equal(aoListed.passwordHash, undefined);

    const meRes = await request(app).get('/api/me').set('Authorization', `Bearer ${tempLoginOk.body.data.token}`);
    assert.equal(meRes.body.data.temporaryPassword, undefined);
    assert.equal(meRes.body.data.passwordHash, undefined);
    assert.equal(meRes.body.data.tokenVersion, undefined);

    // Direct helper generates valid CSPRNG passwords
    const gen = generateTemporaryPassword(16);
    assert.equal(validatePasswordPolicy(gen, { forbidDemoPassword: true }).valid, true);
  });

  await t.test('18 (Task 4C). Legacy users and legacy JWTs without tokenVersion authenticate safely and invalidate upon password change or admin reset', async () => {
    seedTempUsers();
    const facUser = mem.users.find(u => u.staffId === 'FAC101');
    delete facUser.tokenVersion; // Simulate legacy DB document lacking tokenVersion

    // Legacy token signed without tokenVersion claim
    const legacyJwt = jwt.sign(
      { id: facUser._id, staffId: facUser.staffId, role: facUser.role },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    const meRes = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${legacyJwt}`);
    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.body.data.staffId, 'FAC101');

    // Password change invalidates the legacy token cleanly
    const chgRes = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${legacyJwt}`)
      .send({ oldPassword: 'Password@123', newPassword: 'LegacyFixed@2026!' });
    assert.equal(chgRes.statusCode, 200);
    assert.equal(facUser.tokenVersion, 1);

    const postChangeAttempt = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${legacyJwt}`);
    assert.equal(postChangeAttempt.statusCode, 401);

    // Repeat with another legacy user without tokenVersion + admin reset
    const hodUser = mem.users.find(u => u.staffId === 'HOD01');
    delete hodUser.tokenVersion;
    const legacyHodJwt = jwt.sign(
      { id: hodUser._id, staffId: hodUser.staffId, role: hodUser.role },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
    const adminLogin = await request(app).post('/api/auth/login').send({ staffId: 'EMP001', password: 'Password@123' });
    const resetHodRes = await request(app)
      .post(`/api/users/${hodUser._id}/reset-password`)
      .set('Authorization', `Bearer ${adminLogin.body.data.token}`)
      .send({});
    assert.equal(resetHodRes.statusCode, 200);
    assert.equal(hodUser.tokenVersion, 1);

    const postResetAttempt = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${legacyHodJwt}`);
    assert.equal(postResetAttempt.statusCode, 401);
  });
});
