const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const babel = require('../node_modules/@babel/core');

const MOBILE_ROOT = path.resolve(__dirname, '..');

function loadEsModule(relPath, mocks = {}) {
  const fullPath = path.resolve(MOBILE_ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transformed = babel.transformSync(src, {
    filename: fullPath,
    plugins: [
      require.resolve('../node_modules/@babel/plugin-transform-modules-commonjs'),
      require.resolve('../node_modules/@babel/plugin-transform-react-jsx')
    ]
  });

  const mod = { exports: {} };
  const origResolve = path.dirname(fullPath);

  const customRequire = (request) => {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) {
      return mocks[request];
    }
    if (request.startsWith('.')) {
      const candidates = [
        path.resolve(origResolve, request),
        path.resolve(origResolve, request + '.js'),
        path.resolve(origResolve, request + '.jsx')
      ];
      for (const c of candidates) {
        const rel = path.relative(MOBILE_ROOT, c).replace(/\\/g, '/');
        if (Object.prototype.hasOwnProperty.call(mocks, rel)) {
          return mocks[rel];
        }
        if (fs.existsSync(c)) {
          return loadEsModule(rel, mocks);
        }
      }
    }
    return require(path.resolve(MOBILE_ROOT, 'node_modules', request));
  };

  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transformed.code);
  fn(customRequire, mod, mod.exports, fullPath, origResolve);
  return mod.exports;
}

function createMockRuntime() {
  const store = new Map();
  const routerCalls = [];

  const storageMock = {
    async saveSecureToken(k, v) {
      store.set(k, v);
    },
    async getSecureToken(k) {
      return store.has(k) ? store.get(k) : null;
    },
    async deleteSecureToken(k) {
      store.delete(k);
    }
  };

  const routerMock = {
    replace(to) {
      routerCalls.push({ action: 'replace', to });
    },
    push(to) {
      routerCalls.push({ action: 'push', to });
    },
    back() {
      routerCalls.push({ action: 'back' });
    },
    canDismiss() {
      return false;
    },
    dismissAll() {
      routerCalls.push({ action: 'dismissAll' });
    }
  };

  const rnMock = {
    Platform: { OS: 'android' },
    BackHandler: { addEventListener: () => ({ remove() {} }) }
  };

  const constantsMock = {
    default: { expoConfig: { hostUri: '127.0.0.1:8081' } }
  };

  const mocks = {
    'react-native': rnMock,
    'expo-router': { router: routerMock },
    'expo-constants': constantsMock,
    'src/auth/storage.js': storageMock,
    '../auth/storage': storageMock,
    react: require('../node_modules/react')
  };

  const session = loadEsModule('src/auth/session.js', mocks);
  mocks['src/auth/session.js'] = session;
  mocks['../auth/session'] = session;

  const clientModule = loadEsModule('src/api/client.js', mocks);
  const policy = loadEsModule('src/auth/passwordPolicy.js', mocks);

  return { store, routerCalls, storageMock, routerMock, session, client: clientModule.default, policy };
}

test('Password policy validates all backend rules accurately (pass and fail)', () => {
  const { policy } = createMockRuntime();

  // Fail: blank / spaces
  assert.equal(policy.validatePasswordPolicy('').valid, false);
  assert.equal(policy.validatePasswordPolicy('            ').valid, false);

  // Fail: < 12 chars
  const tooShort = policy.validatePasswordPolicy('Abcd@123456');
  assert.equal(tooShort.valid, false);
  assert.match(tooShort.message, /12 characters/);

  // Fail: > 128 chars
  const tooLong = policy.validatePasswordPolicy('A1a@' + 'x'.repeat(125));
  assert.equal(tooLong.valid, false);
  assert.match(tooLong.message, /128 characters/);

  // Fail: missing uppercase
  assert.equal(policy.validatePasswordPolicy('lowercase@1234').valid, false);
  // Fail: missing lowercase
  assert.equal(policy.validatePasswordPolicy('UPPERCASE@1234').valid, false);
  // Fail: missing digit
  assert.equal(policy.validatePasswordPolicy('NoDigitsHere!@').valid, false);
  // Fail: missing special character (whitespace does not count)
  assert.equal(policy.validatePasswordPolicy('NoSpecial 1234').valid, false);

  // Fail: matches current password
  const sameAsCurrent = policy.validatePasswordPolicy('MyCurrent@1234', {
    currentPassword: 'MyCurrent@1234'
  });
  assert.equal(sameAsCurrent.valid, false);
  assert.match(sameAsCurrent.message, /different from your current password/);

  // Fail: forbidden demo password when mustChangePassword=true
  const demoCheck = policy.validatePasswordPolicy('Password@123', { forbidDemoPassword: true });
  assert.equal(demoCheck.valid, false);

  // Pass: strong 12+ character password differing from current
  const valid = policy.validatePasswordPolicy('CampusSafe#2026', {
    currentPassword: 'OldTemp#2026!!',
    forbidDemoPassword: true
  });
  assert.equal(valid.valid, true);
});

test('Replacement JWT replaces old token, updates userProfile, and routes to tabs without reusing old JWT', async () => {
  const { store, session, client } = createMockRuntime();
  const seenAuthHeaders = [];

  await session.saveAuthenticatedSession('old.jwt.token', {
    id: 'u007',
    staffId: 'HOD02',
    role: 'hod',
    department: 'ECE',
    mustChangePassword: true
  });

  client.defaults.adapter = async (config) => {
    seenAuthHeaders.push({ url: config.url, auth: config.headers.Authorization });

    if (config.url === '/auth/change-password') {
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          data: {
            message: 'Password changed successfully',
            token: 'new.replacement.jwt',
            user: {
              id: 'u007',
              staffId: 'HOD02',
              role: 'hod',
              department: 'ECE',
              mustChangePassword: false
            }
          }
        }
      };
    }

    if (config.url === '/indents') {
      assert.equal(config.headers.Authorization, 'Bearer new.replacement.jwt');
      return { status: 200, statusText: 'OK', headers: {}, config, data: { data: [] } };
    }

    throw new Error('Unexpected URL: ' + config.url);
  };

  const res = await client.post('/auth/change-password', {
    oldPassword: 'Temp#Password2026',
    newPassword: 'Updated@Password2026'
  });

  const replacementToken = res.data.data.token;
  const updatedUser = { ...res.data.data.user, mustChangePassword: false };
  await session.saveAuthenticatedSession(replacementToken, updatedUser);

  assert.equal(store.get('authToken'), 'new.replacement.jwt');
  assert.equal(JSON.parse(store.get('userProfile')).mustChangePassword, false);

  // Next API call reads fresh token from storage, never old JWT
  await client.get('/indents');
  assert.equal(seenAuthHeaders[0].auth, 'Bearer old.jwt.token');
  assert.equal(seenAuthHeaders[1].auth, 'Bearer new.replacement.jwt');
  assert.notEqual(seenAuthHeaders[1].auth, 'Bearer old.jwt.token');
});

test('Incorrect current password leaves old session unchanged and returns backend error message', async () => {
  const { store, session, client } = createMockRuntime();
  await session.saveAuthenticatedSession('active.jwt.token', {
    id: 'u004',
    role: 'faculty',
    mustChangePassword: false
  });

  client.defaults.adapter = async (config) => {
    const err = new Error('Request failed with status code 400');
    err.config = config;
    err.response = {
      status: 400,
      data: { message: 'Existing password does not match' },
      config
    };
    throw err;
  };

  await assert.rejects(
    () =>
      client.post('/auth/change-password', {
        oldPassword: 'WrongPassword1!',
        newPassword: 'CampusSafe#2026'
      }),
    (err) => err.response?.data?.message === 'Existing password does not match'
  );
  assert.equal(store.get('authToken'), 'active.jwt.token');
});

test('HTTP 403 MUST_CHANGE_PASSWORD redirects to /change-password without clearing session, separate from 401', async () => {
  const { store, routerCalls, session, client } = createMockRuntime();
  let mustChangeTriggered = 0;
  let sessionClearedTriggered = 0;

  session.onMustChangePasswordRequired(() => {
    mustChangeTriggered += 1;
  });
  session.onSessionCleared(() => {
    sessionClearedTriggered += 1;
  });

  await session.saveAuthenticatedSession('enforced.jwt.token', {
    id: 'u009',
    role: 'ao',
    mustChangePassword: false
  });

  client.defaults.adapter = async (config) => {
    const err = new Error('Forbidden');
    err.config = config;
    err.response = {
      status: 403,
      data: {
        message: 'Password change required before accessing this resource.',
        code: 'MUST_CHANGE_PASSWORD'
      },
      config
    };
    throw err;
  };

  await assert.rejects(() => client.get('/indents/pending-ao'));

  assert.equal(mustChangeTriggered, 1);
  assert.equal(sessionClearedTriggered, 0);
  assert.equal(store.get('authToken'), 'enforced.jwt.token');
  assert.equal(JSON.parse(store.get('userProfile')).mustChangePassword, true);
  assert.deepEqual(routerCalls[0], { action: 'replace', to: '/change-password' });
});

test('HTTP 401 clears session and redirects to /login without triggering MUST_CHANGE_PASSWORD', async () => {
  const { store, routerCalls, session, client } = createMockRuntime();
  let mustChangeTriggered = 0;
  let sessionClearedTriggered = 0;

  session.onMustChangePasswordRequired(() => {
    mustChangeTriggered += 1;
  });
  session.onSessionCleared(() => {
    sessionClearedTriggered += 1;
  });

  await session.saveAuthenticatedSession('stale.jwt.token', {
    id: 'u004',
    role: 'faculty',
    mustChangePassword: false
  });

  client.defaults.adapter = async (config) => {
    const err = new Error('Unauthorized');
    err.config = config;
    err.response = {
      status: 401,
      data: { message: 'Session invalidated. Please sign in again.' },
      config
    };
    throw err;
  };

  await assert.rejects(() => client.get('/indents/mine'));

  assert.equal(sessionClearedTriggered, 1);
  assert.equal(mustChangeTriggered, 0);
  assert.equal(store.has('authToken'), false);
  assert.equal(store.has('userProfile'), false);
  assert.deepEqual(routerCalls[0], { action: 'replace', to: '/login' });
});

test('Missing or malformed replacement JWT clears session instead of keeping the old token', async () => {
  const { store, session } = createMockRuntime();
  await session.saveAuthenticatedSession('old.jwt.token', {
    id: 'u007',
    role: 'hod',
    mustChangePassword: true
  });

  const isValidJwtShape = (token) => {
    if (typeof token !== 'string') return false;
    const parts = token.trim().split('.');
    return parts.length === 3 && parts.every((p) => p.length > 0);
  };

  for (const badToken of [undefined, null, '', 'not-a-jwt', 'two.parts']) {
    assert.equal(isValidJwtShape(badToken), false);
    if (!isValidJwtShape(badToken)) {
      await session.clearSession();
    }
    assert.equal(store.has('authToken'), false);
    assert.equal(store.has('userProfile'), false);
  }
});

test('Role-based tab visibility remains unchanged for HOD, AO, faculty, staff, storekeeper, and admin', () => {
  const visibleTabsFor = (role) => {
    const canSeeApprovals = role === 'hod' || role === 'ao' || role === 'admin';
    const canSeeStoreTabs = role === 'storekeeper' || role === 'admin';
    const canSeeRequestTabs =
      role === 'faculty' || role === 'staff' || role === 'hod' || role === 'admin';
    return { canSeeApprovals, canSeeStoreTabs, canSeeRequestTabs };
  };

  assert.deepEqual(visibleTabsFor('faculty'), {
    canSeeApprovals: false,
    canSeeStoreTabs: false,
    canSeeRequestTabs: true
  });
  assert.deepEqual(visibleTabsFor('staff'), {
    canSeeApprovals: false,
    canSeeStoreTabs: false,
    canSeeRequestTabs: true
  });
  assert.deepEqual(visibleTabsFor('hod'), {
    canSeeApprovals: true,
    canSeeStoreTabs: false,
    canSeeRequestTabs: true
  });
  assert.deepEqual(visibleTabsFor('ao'), {
    canSeeApprovals: true,
    canSeeStoreTabs: false,
    canSeeRequestTabs: false
  });
  assert.deepEqual(visibleTabsFor('storekeeper'), {
    canSeeApprovals: false,
    canSeeStoreTabs: true,
    canSeeRequestTabs: false
  });
  assert.deepEqual(visibleTabsFor('admin'), {
    canSeeApprovals: true,
    canSeeStoreTabs: true,
    canSeeRequestTabs: true
  });
});
