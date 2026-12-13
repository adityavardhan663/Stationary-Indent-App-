import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  requiresPasswordChange,
  validateNewPasswordClient,
  performLogout,
  submitPasswordChange,
  isMustChangePasswordResponse,
  createTempPasswordNotice
} from '../src/utils/sessionSecurity.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('Admin Web Logout, Mandatory Password Change & Temp-Password Security', async (t) => {
  await t.test('1. performLogout calls POST /api/auth/logout, clears local session, and prevents duplicate requests', async () => {
    const calls = [];
    let cleared = 0;
    let resolveFetch;
    const pendingFetch = (url, opts) => {
      calls.push({ url, opts });
      return new Promise(resolve => {
        resolveFetch = () => resolve({ ok: true, status: 200 });
      });
    };
    const inFlightRef = { current: false };

    const p1 = performLogout({
      token: 'jwt-abc-123',
      fetchImpl: pendingFetch,
      apiBase: '/api',
      inFlightRef,
      clearLocalSession: () => { cleared += 1; }
    });
    const p2 = performLogout({
      token: 'jwt-abc-123',
      fetchImpl: pendingFetch,
      apiBase: '/api',
      inFlightRef,
      clearLocalSession: () => { cleared += 1; }
    });

    assert.equal(await p2, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/auth/logout');
    assert.equal(calls[0].opts.method, 'POST');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer jwt-abc-123');

    resolveFetch();
    assert.equal(await p1, true);
    assert.equal(cleared, 1);
    assert.equal(inFlightRef.current, false);
  });

  await t.test('2. performLogout still clears local session safely when backend/network is unavailable', async () => {
    let cleared = 0;
    const inFlightRef = { current: false };
    const ok = await performLogout({
      token: 'jwt-offline',
      fetchImpl: async () => {
        throw new Error('Network unreachable');
      },
      apiBase: '/api',
      inFlightRef,
      clearLocalSession: () => { cleared += 1; }
    });

    assert.equal(ok, true);
    assert.equal(cleared, 1);
    assert.equal(inFlightRef.current, false);
  });

  await t.test('3. requiresPasswordChange flags mustChangePassword=true users and ignores false/absent', () => {
    assert.equal(requiresPasswordChange({ role: 'admin', mustChangePassword: true }), true);
    assert.equal(requiresPasswordChange({ role: 'storekeeper', mustChangePassword: false }), false);
    assert.equal(requiresPasswordChange({ role: 'admin' }), false);
    assert.equal(requiresPasswordChange(null), false);
  });

  await t.test('4 & 5. submitPasswordChange enforces policy, calls change-password contract, and returns replacement JWT', async () => {
    assert.equal(
      validateNewPasswordClient({
        currentPassword: 'Temp#Password2026',
        newPassword: 'short',
        confirmPassword: 'short'
      }).valid,
      false
    );
    assert.equal(
      validateNewPasswordClient({
        currentPassword: 'Temp#Password2026',
        newPassword: 'ValidNew#Password2026',
        confirmPassword: 'Mismatch#Password2026'
      }).valid,
      false
    );

    const captured = [];
    const res = await submitPasswordChange({
      currentPassword: 'Temp#Password2026',
      newPassword: 'Admin@NewPassword2026!',
      confirmPassword: 'Admin@NewPassword2026!',
      token: 'old-temp-jwt',
      apiBase: '/api',
      fetchImpl: async (url, opts) => {
        captured.push({ url, opts });
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              data: {
                message: 'Password changed successfully',
                token: 'fresh-rotated-jwt',
                user: {
                  id: 'u001',
                  staffId: 'EMP001',
                  name: 'Dr. Ramesh Sharma',
                  role: 'admin',
                  mustChangePassword: false
                }
              }
            };
          }
        };
      }
    });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].url, '/api/auth/change-password');
    assert.equal(captured[0].opts.method, 'POST');
    assert.equal(captured[0].opts.headers.Authorization, 'Bearer old-temp-jwt');
    assert.deepEqual(JSON.parse(captured[0].opts.body), {
      oldPassword: 'Temp#Password2026',
      newPassword: 'Admin@NewPassword2026!'
    });

    assert.equal(res.ok, true);
    assert.equal(res.token, 'fresh-rotated-jwt');
    assert.equal(res.user.mustChangePassword, false);
  });

  await t.test('6. isMustChangePasswordResponse detects 403 MUST_CHANGE_PASSWORD strictly', () => {
    assert.equal(
      isMustChangePasswordResponse(403, { code: 'MUST_CHANGE_PASSWORD', message: 'Password change required' }),
      true
    );
    assert.equal(isMustChangePasswordResponse(403, { message: 'Forbidden role' }), false);
    assert.equal(isMustChangePasswordResponse(401, { code: 'MUST_CHANGE_PASSWORD' }), false);
  });

  await t.test('7. createTempPasswordNotice prepares one-time display data after creation or reset and App.jsx has no Password@123 fallback', () => {
    const notice = createTempPasswordNotice({
      action: 'Password Reset',
      staffId: 'HOD02',
      name: 'Dr. Vikram Menon',
      temporaryPassword: 'Random$Sec#Temp2026'
    });
    assert.deepEqual(notice, {
      action: 'Password Reset',
      staffId: 'HOD02',
      name: 'Dr. Vikram Menon',
      temporaryPassword: 'Random$Sec#Temp2026'
    });
    assert.equal(createTempPasswordNotice({ action: 'Reset', temporaryPassword: '' }), null);

    const appSource = fs.readFileSync(path.join(__dirname, '../src/App.jsx'), 'utf8');
    assert.equal(appSource.includes('Password@123'), false, 'App.jsx must not contain hardcoded Password@123 defaults');
  });
});
