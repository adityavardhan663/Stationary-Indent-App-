delete process.env.MONGO_URI;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const reconcileModule = require('../src/scripts/reconcileUsers');
const { initialUsers, seedDatabase, findSeedUserMismatches } = require('../src/services/store');

const VALID_NEW_USER_PASSWORD = 'StrongTest#Reconcile!2026';

function createAtlasLikeSnapshot() {
  return [
    {
      _id: '6b00039f5a2c974a4e8d21f8',
      staffId: 'EMP001',
      name: 'Dr. Ramesh Sharma (Admin)',
      role: 'admin',
      department: 'Administration',
      departments: [],
      passwordHash: '$2b$10$existinghash_emp001',
      email: 'admin@college.edu',
      phone: '+91 9876543201',
      mustChangePassword: false,
      active: true,
      available: true,
      customTag: 'preserve-me-emp',
      devices: [{ deviceId: 'dev-admin-pc', label: 'Admin Workstation', approved: true }]
    },
    {
      _id: '6b00039f5a2c974a4e8d21f9',
      staffId: 'SK001',
      name: 'Rajesh Kumar (Storekeeper)',
      role: 'storekeeper',
      department: 'Central Stores',
      departments: [],
      passwordHash: '$2b$10$existinghash_sk001',
      email: 'stores@college.edu',
      phone: '+91 9876543202',
      mustChangePassword: false,
      active: true,
      available: true,
      devices: [{ deviceId: 'dev-store-tab', label: 'Counter Tablet', approved: true }]
    },
    {
      _id: '6b00039f5a2c974a4e8d21fa',
      staffId: 'HOD01',
      name: 'Dr. Ananya Rao (HOD CSE)',
      role: 'hod',
      department: 'Computer Science',
      departments: [],
      passwordHash: '$2b$10$existinghash_hod01',
      email: 'hod.cse@college.edu',
      phone: '+91 9876543203',
      mustChangePassword: false,
      active: true,
      available: true,
      devices: [
        { deviceId: 'dev-hod-1', label: 'Pixel 8', approved: true },
        { deviceId: 'dev-hod-2', label: 'Laptop', approved: false }
      ]
    },
    {
      _id: '6b1d7362755feb8bfd13eb62',
      staffId: 'F1234',
      name: 'Aditya vardhan',
      role: 'hod',
      department: 'CSE',
      departments: ['CSE'],
      passwordHash: '$2b$10$existinghash_f1234',
      email: 'f1234@college.edu',
      phone: '+91 9000000001',
      mustChangePassword: false,
      active: true,
      available: false,
      extraMeta: { note: 'keep-intact' },
      devices: [{ deviceId: 'dev-f1234', label: 'Phone', approved: true }]
    },
    {
      _id: '6b00039f5a2c974a4e8d21fb',
      staffId: 'FAC101',
      name: 'Prof. Aditya Verma',
      role: 'faculty',
      department: 'Computer Science',
      departments: [],
      passwordHash: '$2b$10$existinghash_fac101',
      email: 'aditya.v@college.edu',
      phone: '+91 9876543210',
      mustChangePassword: false,
      active: true,
      available: true,
      devices: [
        { deviceId: 'd1', label: 'P1', approved: true },
        { deviceId: 'd2', label: 'P2', approved: true },
        { deviceId: 'd3', label: 'P3', approved: false }
      ]
    },
    {
      _id: '6b0003a05a2c974a4e8d21fc',
      staffId: 'FAC102',
      name: 'Dr. Meera Patel',
      role: 'faculty',
      department: 'Mechanical Engineering',
      departments: [],
      passwordHash: '$2b$10$existinghash_fac102',
      email: 'meera.p@college.edu',
      phone: '+91 9876543220',
      mustChangePassword: false,
      active: true,
      available: true,
      devices: [{ deviceId: 'dev-meera', label: 'Samsung', approved: true }]
    },
    {
      _id: '6b1d7362755feb8bfd13eb61',
      staffId: 'F1233',
      name: 'Aditya vardhan',
      role: 'faculty',
      department: 'Computer Science',
      departments: [],
      passwordHash: '$2b$10$existinghash_f1233',
      email: 'f1233@college.edu',
      phone: '+91 9000000002',
      mustChangePassword: false,
      active: true,
      available: true,
      devices: [{ deviceId: 'dev-f1233', label: 'Phone', approved: true }]
    },
    {
      _id: '6b1d7362755feb8bfd13eb63',
      staffId: 'F1235',
      name: 'sasi',
      role: 'storekeeper',
      department: '',
      departments: [],
      passwordHash: '$2b$10$existinghash_f1235',
      email: 'f1235@college.edu',
      phone: '+91 9000000003',
      mustChangePassword: true,
      active: true,
      available: true,
      devices: []
    },
    {
      _id: '6b1d7362755feb8bfd13eb64',
      staffId: 'GD1234',
      name: 'tharun',
      role: 'staff',
      department: 'Computer Science',
      departments: [],
      passwordHash: '$2b$10$existinghash_gd1234',
      email: 'gd1234@college.edu',
      phone: '+91 9000000004',
      mustChangePassword: false,
      active: true,
      available: true,
      devices: []
    }
  ];
}

function createInitialIndents() {
  return [
    {
      _id: 'ind_hist_1',
      indentNo: 'IND-2026-000101',
      department: 'Computer Science',
      status: 'ISSUED',
      remarks: 'Historical record'
    }
  ];
}

function matchFilter(doc, filter = {}) {
  if (!filter || Object.keys(filter).length === 0) return true;
  if (Array.isArray(filter.$or)) {
    return filter.$or.some(sub => matchFilter(doc, sub));
  }
  for (const [k, v] of Object.entries(filter)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if ('$in' in v && !v.$in.includes(doc[k])) return false;
      if ('$exists' in v) {
        const exists = doc[k] !== undefined;
        if (v.$exists !== exists) return false;
      }
    } else if (doc[k] !== v) {
      return false;
    }
  }
  return true;
}

// Transactional fake Mongo database supporting snapshot reads, session spy, and automatic rollback
function createFakeDatabase(initialUsersDocs, initialIndentDocs = createInitialIndents(), options = {}) {
  let committedUsers = initialUsersDocs.map(d => structuredClone(d));
  const committedIndents = initialIndentDocs.map(d => structuredClone(d));
  let workingUsers = null;
  let activeSessionToken = null;
  let txAttempt = 0;
  let globalWriteCount = 0;

  const spy = {
    queries: [],
    writes: [],
    indentWrites: [],
    helloCalls: 0,
    sessionsStarted: 0,
    txCommits: 0,
    txAborts: 0
  };

  function getReadableUsers(session) {
    if (session && workingUsers && session === activeSessionToken) {
      return workingUsers;
    }
    return committedUsers;
  }

  function getWritableUsers(session) {
    if (!session || session !== activeSessionToken || !workingUsers) {
      throw new Error('Test spy violation: write occurred without active transaction session.');
    }
    return workingUsers;
  }

  function enforceUniqueConstraints(pool, candidate, excludeId) {
    if (pool.some(d => d._id !== excludeId && d.staffId === candidate.staffId)) {
      const err = new Error(`E11000 duplicate key staffId: ${candidate.staffId}`);
      err.code = 11000;
      throw err;
    }
    if (candidate.role === 'hod' && candidate.active !== false) {
      const clash = pool.find(
        d =>
          d._id !== excludeId &&
          d.role === 'hod' &&
          d.active !== false &&
          d.department === candidate.department
      );
      if (clash) {
        const err = new Error(`E11000 duplicate active HOD for ${candidate.department}`);
        err.code = 11000;
        throw err;
      }
    }
  }

  const UserModel = {
    find(filter = {}, projection = null, opts = {}) {
      const session = opts && opts.session;
      spy.queries.push({ model: 'User', method: 'find', filter, projection, hasSession: Boolean(session), session });
      const pool = getReadableUsers(session);
      const matched = pool.filter(d => matchFilter(d, filter)).map(d => structuredClone(d));
      const queryObj = {
        sort() { return this; },
        lean() { return Promise.resolve(matched); },
        then(resolve, reject) { return Promise.resolve(matched).then(resolve, reject); }
      };
      return queryObj;
    },
    async updateOne(filter, update, opts = {}) {
      const session = opts && opts.session;
      spy.writes.push({ model: 'User', method: 'updateOne', filter, update, hasSession: Boolean(session), session });
      globalWriteCount += 1;
      if (options.forceZeroMatchedCountOnStaffId && filter?._id === options.forceZeroMatchedCountOnStaffId) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (options.failAtWriteNumber && globalWriteCount === options.failAtWriteNumber) {
        throw new Error(`Simulated failure at write #${globalWriteCount}`);
      }
      const pool = getWritableUsers(session);
      const idx = pool.findIndex(d => matchFilter(d, filter));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      const next = { ...pool[idx], ...(update.$set || {}) };
      enforceUniqueConstraints(pool, next, pool[idx]._id);
      pool[idx] = next;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async create(docOrArray, opts = {}) {
      const session = opts && opts.session;
      const list = Array.isArray(docOrArray) ? docOrArray : [docOrArray];
      const pool = getWritableUsers(session);
      for (const doc of list) {
        spy.writes.push({ model: 'User', method: 'create', staffId: doc.staffId, hasSession: Boolean(session), session });
        globalWriteCount += 1;
        if (options.failAtWriteNumber && globalWriteCount === options.failAtWriteNumber) {
          throw new Error(`Simulated failure at write #${globalWriteCount}`);
        }
        const newDoc = {
          _id: `new_${doc.staffId.toLowerCase()}`,
          ...structuredClone(doc)
        };
        enforceUniqueConstraints(pool, newDoc, null);
        pool.push(newDoc);
      }
      return Array.isArray(docOrArray) ? list : list[0];
    }
  };

  const IndentModel = {
    find(filter = {}, projection = null, opts = {}) {
      const session = opts && opts.session;
      spy.queries.push({ model: 'Indent', method: 'find', filter, projection, hasSession: Boolean(session), session });
      const matched = committedIndents.map(d => structuredClone(d));
      return {
        lean() { return Promise.resolve(matched); },
        then(resolve, reject) { return Promise.resolve(matched).then(resolve, reject); }
      };
    },
    async updateOne() {
      spy.indentWrites.push('updateOne');
      throw new Error('Indents must never be written');
    },
    async create() {
      spy.indentWrites.push('create');
      throw new Error('Indents must never be written');
    }
  };

  async function runHello() {
    spy.helloCalls += 1;
    if (options.helloResponse !== undefined) return options.helloResponse;
    return { setName: 'atlas-rs-0', ok: 1 };
  }

  async function startSession() {
    spy.sessionsStarted += 1;
    const token = {
      id: `session-${spy.sessionsStarted}`,
      async withTransaction(fn, txOpts) {
        txAttempt += 1;
        spy.lastTxOptions = txOpts;
        activeSessionToken = token;
        if (typeof options.onBeforeTransactionCallback === 'function' && txAttempt === 1) {
          committedUsers = options.onBeforeTransactionCallback(committedUsers);
        }
        workingUsers = committedUsers.map(d => structuredClone(d));
        try {
          const out = await fn();
          if (options.retryOnceTransient && txAttempt === 1) {
            workingUsers = null;
            spy.txAborts += 1;
            // simulate retry per MongoDB driver withTransaction
            workingUsers = committedUsers.map(d => structuredClone(d));
            const out2 = await fn();
            committedUsers = workingUsers;
            workingUsers = null;
            activeSessionToken = null;
            spy.txCommits += 1;
            return out2;
          }
          committedUsers = workingUsers;
          workingUsers = null;
          activeSessionToken = null;
          spy.txCommits += 1;
          return out;
        } catch (err) {
          workingUsers = null;
          activeSessionToken = null;
          spy.txAborts += 1;
          throw err;
        }
      },
      async endSession() {
        activeSessionToken = null;
      }
    };
    return token;
  }

  return {
    UserModel,
    IndentModel,
    runHello,
    startSession,
    spy,
    getUsers: () => committedUsers.map(d => structuredClone(d)),
    getIndents: () => committedIndents.map(d => structuredClone(d)),
    resetWriteCounter: () => { globalWriteCount = 0; }
  };
}

function makeMemoryBackupWriter(options = {}) {
  const calls = [];
  const files = new Map();
  const writer = async ({ filePath, content }) => {
    calls.push({ filePath, content });
    if (options.fail) {
      throw new Error('EACCES: permission denied writing backup');
    }
    files.set(filePath, content);
  };
  return { writer, calls, files };
}

test('Hardened User Reconciliation & Seed Safety (All 32 Checks)', async (t) => {
  await t.test('Checks 1, 4, 5, 6, 7, 8, 9, 10, 11, 25, 27, 28, 29, 31: Full apply order, hashes, backup, session spy, and preservation', async () => {
    const db = createFakeDatabase(createAtlasLikeSnapshot(), createInitialIndents());
    const backup = makeMemoryBackupWriter();
    const logLines = [];

    const result = await reconcileModule.executeReconciliation({
      apply: true,
      confirm: true,
      newUserPassword: VALID_NEW_USER_PASSWORD,
      UserModel: db.UserModel,
      IndentModel: db.IndentModel,
      runHello: db.runHello,
      startSession: db.startSession,
      backupDir: path.join(os.tmpdir(), 'reconcile-backups-outside-repo'),
      writeBackupFile: backup.writer,
      now: () => new Date('2026-12-13T00:00:00.000Z'),
      logger: {
        log: msg => logLines.push(String(msg)),
        warn: msg => logLines.push(String(msg)),
        error: msg => logLines.push(String(msg))
      }
    });

    assert.equal(result.mode, 'apply');
    assert.equal(result.usedTransaction, true);
    assert.equal(db.spy.txCommits, 1);
    assert.equal(db.spy.txAborts, 0);
    assert.deepEqual(db.spy.lastTxOptions, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' }
    });

    // Check 1: Operation order F1234 -> HOD01 -> HOD02 before others
    const order = result.plan.operations.map(op => `${op.type}:${op.staffId}`);
    assert.equal(order[0], 'UPDATE_USER:F1234');
    assert.equal(order[1], 'UPDATE_USER:HOD01');
    assert.equal(order[2], 'CREATE_USER:HOD02');

    // Check 25: Every query and write inside transaction received the exact session
    assert.ok(db.spy.queries.some(q => q.hasSession));
    assert.ok(db.spy.writes.length === result.plan.operations.length);
    for (const w of db.spy.writes) {
      assert.equal(w.hasSession, true);
    }
    // Updates used guarded filter containing _id, expected role, expected department
    const f1234Write = db.spy.writes.find(w => w.method === 'updateOne' && w.filter._id === '6b1d7362755feb8bfd13eb62');
    assert.equal(f1234Write.filter.role, 'hod');
    assert.equal(f1234Write.filter.department, 'CSE');

    const byId = Object.fromEntries(db.getUsers().map(u => [u.staffId, u]));

    // Check 4: Preserved fields on existing updated accounts
    assert.equal(byId.F1234._id, '6b1d7362755feb8bfd13eb62');
    assert.equal(byId.F1234.passwordHash, '$2b$10$existinghash_f1234');
    assert.equal(byId.F1234.available, false);
    assert.equal(byId.F1234.email, 'f1234@college.edu');
    assert.equal(byId.F1234.phone, '+91 9000000001');
    assert.equal(byId.F1234.mustChangePassword, false);
    assert.deepEqual(byId.F1234.extraMeta, { note: 'keep-intact' });
    assert.deepEqual(byId.F1234.devices, [{ deviceId: 'dev-f1234', label: 'Phone', approved: true }]);
    assert.equal(byId.F1234.name, 'Aditya Vardhan');
    assert.equal(byId.F1234.department, 'MECH');

    assert.equal(byId.HOD01.name, 'Dr. Ananya Rao');
    assert.equal(byId.HOD01.department, 'CSE');
    assert.equal(byId.HOD01.passwordHash, '$2b$10$existinghash_hod01');
    assert.equal(byId.HOD01.devices.length, 2);

    // Other official demo updates keep existing names
    assert.equal(byId.EMP001.name, 'Dr. Ramesh Sharma (Admin)');
    assert.equal(byId.EMP001.department, '');
    assert.deepEqual(byId.EMP001.departments, []);
    assert.equal(byId.EMP001.customTag, 'preserve-me-emp');
    assert.equal(byId.SK001.name, 'Rajesh Kumar (Storekeeper)');
    assert.equal(byId.SK001.department, '');
    assert.deepEqual(byId.SK001.departments, []);
    assert.equal(byId.FAC101.name, 'Prof. Aditya Verma');
    assert.deepEqual(byId.FAC101.departments, ['CSE', 'AIDS']);
    assert.equal(byId.FAC102.name, 'Dr. Meera Patel');
    assert.deepEqual(byId.FAC102.departments, ['MECH']);

    // Checks 5, 6, 7: New accounts HOD02, AO01, STF101 created properly with separate bcrypt hashes, mustChangePassword: true, & NO invented email/phone
    for (const newId of ['HOD02', 'AO01', 'STF101']) {
      assert.equal(byId[newId].mustChangePassword, true);
      assert.equal(byId[newId].active, true);
      assert.equal(byId[newId].available, true);
      assert.deepEqual(byId[newId].devices, []);
      assert.equal(Object.prototype.hasOwnProperty.call(byId[newId], 'email'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(byId[newId], 'phone'), false);
      assert.equal(await bcrypt.compare(VALID_NEW_USER_PASSWORD, byId[newId].passwordHash), true);
      assert.notEqual(byId[newId].passwordHash, VALID_NEW_USER_PASSWORD);
    }
    assert.notEqual(byId.HOD02.passwordHash, byId.AO01.passwordHash);
    assert.notEqual(byId.HOD02.passwordHash, byId.STF101.passwordHash);
    assert.notEqual(byId.AO01.passwordHash, byId.STF101.passwordHash);
    assert.equal(byId.AO01.role, 'ao');
    assert.equal(byId.AO01.department, '');
    assert.equal(byId.STF101.role, 'staff');
    assert.equal(byId.STF101.department, 'Accounting');
    assert.deepEqual(byId.STF101.departments, ['Accounting']);

    // Check 8: F1233 and GD1234 normalized, names & roles preserved
    assert.equal(byId.F1233.name, 'Aditya vardhan');
    assert.equal(byId.F1233.role, 'faculty');
    assert.equal(byId.F1233.department, 'CSE');
    assert.deepEqual(byId.F1233.departments, ['CSE']);
    assert.equal(byId.F1233.passwordHash, '$2b$10$existinghash_f1233');

    assert.equal(byId.GD1234.name, 'tharun');
    assert.equal(byId.GD1234.role, 'staff');
    assert.equal(byId.GD1234.department, 'CSE');
    assert.deepEqual(byId.GD1234.departments, ['CSE']);
    assert.equal(byId.GD1234.passwordHash, '$2b$10$existinghash_gd1234');

    // Check 9: F1235 never written
    assert.equal(db.spy.writes.some(w => w.filter?._id === '6b1d7362755feb8bfd13eb63'), false);

    // Checks 10 & 11: Indents never written & historical indent untouched
    assert.equal(db.spy.indentWrites.length, 0);
    assert.deepEqual(db.getIndents(), createInitialIndents());

    // Checks 28 & 29: Backup contains only approved fields for changed accounts & written outside repo before writes
    assert.equal(backup.calls.length, 1);
    const repoRoot = path.resolve(__dirname, '../..');
    assert.equal(backup.calls[0].filePath.startsWith(repoRoot), false);
    const parsedBackup = JSON.parse(backup.calls[0].content);
    assert.equal(parsedBackup.accounts.length, result.plan.updatedAccounts.length);
    for (const entry of parsedBackup.accounts) {
      assert.deepEqual(Object.keys(entry).sort(), ['_id', 'department', 'departments', 'name', 'role', 'staffId']);
    }

    // Check 31: No secret, password, hash, email, or phone exposed in formatted report or logs
    const reportText = reconcileModule.formatReconciliationReport(result, 'fake-host');
    const combined = `${reportText}\n${logLines.join('\n')}`;
    assert.equal(combined.includes(VALID_NEW_USER_PASSWORD), false);
    assert.equal(combined.includes('Password@123'), false);
    assert.equal(combined.includes('$2b$10$'), false);
    assert.equal(combined.includes('@college.edu'), false);
    assert.equal(combined.includes('+91 '), false);
  });

  await t.test('Checks 14, 15, 31: Dry-run performs zero writes, skips password requirement, reports all required sections', async () => {
    const db = createFakeDatabase(createAtlasLikeSnapshot(), createInitialIndents());
    const backup = makeMemoryBackupWriter();

    const result = await reconcileModule.executeReconciliation({
      apply: false,
      confirm: false,
      newUserPassword: undefined, // Must NOT require password in dry-run
      UserModel: db.UserModel,
      IndentModel: db.IndentModel,
      runHello: db.runHello,
      startSession: db.startSession,
      writeBackupFile: backup.writer
    });

    assert.equal(result.mode, 'dry-run');
    assert.equal(result.writesPerformed, 0);
    assert.equal(db.spy.writes.length, 0);
    assert.equal(db.spy.sessionsStarted, 0);
    assert.equal(backup.calls.length, 0);

    const text = reconcileModule.formatReconciliationReport(result, 'fake-host');
    assert.match(text, /Total Users Inspected: 9/);
    assert.match(text, /F1235/);
    assert.match(text, /Total Proposed Writes: 11/);
    assert.match(text, /Writes performed: 0/);
    assert.match(text, /Transaction Support:/);
    assert.match(text, /IND-2026-000101/);
  });

  await t.test('Check 13: Re-running reconciliation is idempotent (0 writes, no write tx opened)', async () => {
    const db1 = createFakeDatabase(createAtlasLikeSnapshot());
    const backup1 = makeMemoryBackupWriter();
    await reconcileModule.executeReconciliation({
      apply: true,
      confirm: true,
      newUserPassword: VALID_NEW_USER_PASSWORD,
      UserModel: db1.UserModel,
      IndentModel: db1.IndentModel,
      runHello: db1.runHello,
      startSession: db1.startSession,
      writeBackupFile: backup1.writer
    });

    const syncedDb = createFakeDatabase(db1.getUsers());
    const backup2 = makeMemoryBackupWriter();
    const second = await reconcileModule.executeReconciliation({
      apply: true,
      confirm: true,
      newUserPassword: VALID_NEW_USER_PASSWORD,
      UserModel: syncedDb.UserModel,
      IndentModel: syncedDb.IndentModel,
      runHello: syncedDb.runHello,
      startSession: syncedDb.startSession,
      writeBackupFile: backup2.writer
    });

    assert.equal(second.noOp, true);
    assert.equal(second.writesPerformed, 0);
    assert.equal(second.usedTransaction, false);
    assert.equal(syncedDb.spy.sessionsStarted, 0);
    assert.equal(syncedDb.spy.writes.length, 0);
    assert.equal(backup2.calls.length, 0);
  });

  await t.test('Checks 2, 3, 19, 20, 21, 22: Duplicate staffId, wrong role, inactive user, unexpected department, extra HOD in CSE/MECH/ECE abort before writes', async () => {
    const badCases = [
      {
        label: 'duplicate staffId',
        mutate: users => [...users, { ...users[0], _id: 'dup_id' }],
        pattern: /Duplicate staffId/i
      },
      {
        label: 'case-insensitive duplicate on unrelated custom account',
        mutate: users => [
          ...users,
          { _id: 'c1', staffId: 'cust99', name: 'Cust 1', role: 'faculty', department: 'AIDS', departments: ['AIDS'], active: true, passwordHash: '$2b$10$x', devices: [] },
          { _id: 'c2', staffId: 'CUST99', name: 'Cust 2', role: 'faculty', department: 'AIDS', departments: ['AIDS'], active: true, passwordHash: '$2b$10$x', devices: [] }
        ],
        pattern: /Duplicate staffId 'CUST99'/i
      },
      {
        label: 'missing active property on HOD01',
        mutate: users => users.map(u => {
          if (u.staffId !== 'HOD01') return u;
          const copy = { ...u };
          delete copy.active;
          return copy;
        }),
        pattern: /HOD01.*active/i
      },
      {
        label: 'wrong role on HOD01',
        mutate: users => users.map(u => u.staffId === 'HOD01' ? { ...u, role: 'faculty' } : u),
        pattern: /HOD01.*role/i
      },
      {
        label: 'inactive F1234',
        mutate: users => users.map(u => u.staffId === 'F1234' ? { ...u, active: false } : u),
        pattern: /F1234.*active=false/i
      },
      {
        label: 'unexpected department on FAC101',
        mutate: users => users.map(u => u.staffId === 'FAC101' ? { ...u, department: 'ECE' } : u),
        pattern: /FAC101.*department/i
      },
      {
        label: 'extra active HOD in CSE',
        mutate: users => [...users, { _id: 'ext_cse', staffId: 'EXT_CSE', name: 'Rogue', role: 'hod', department: 'CSE', departments: ['CSE'], active: true, passwordHash: '$2b$10$x', devices: [] }],
        pattern: /CSE/i
      },
      {
        label: 'extra active HOD in MECH',
        mutate: users => [...users, { _id: 'ext_mech', staffId: 'EXT_MECH', name: 'Rogue', role: 'hod', department: 'MECH', departments: ['MECH'], active: true, passwordHash: '$2b$10$x', devices: [] }],
        pattern: /MECH/i
      },
      {
        label: 'extra active HOD in ECE',
        mutate: users => [...users, { _id: 'ext_ece', staffId: 'EXT_ECE', name: 'Rogue', role: 'hod', department: 'ECE', departments: ['ECE'], active: true, passwordHash: '$2b$10$x', devices: [] }],
        pattern: /ECE/i
      },
      {
        label: 'unexpected active HOD in other academic unit VLSI',
        mutate: users => [...users, { _id: 'ext_vlsi', staffId: 'EXT_VLSI', name: 'Rogue', role: 'hod', department: 'VLSI', departments: ['VLSI'], active: true, passwordHash: '$2b$10$x', devices: [] }],
        pattern: /VLSI/i
      }
    ];

    for (const c of badCases) {
      const db = createFakeDatabase(c.mutate(createAtlasLikeSnapshot()));
      const backup = makeMemoryBackupWriter();
      await assert.rejects(
        () => reconcileModule.executeReconciliation({
          apply: true,
          confirm: true,
          newUserPassword: VALID_NEW_USER_PASSWORD,
          UserModel: db.UserModel,
          IndentModel: db.IndentModel,
          runHello: db.runHello,
          startSession: db.startSession,
          writeBackupFile: backup.writer
        }),
        c.pattern,
        `Expected abort for ${c.label}`
      );
      assert.equal(db.spy.writes.length, 0, `Zero writes for ${c.label}`);
      assert.equal(backup.calls.length, 0, `Zero backups for ${c.label}`);
    }
  });

  await t.test('Checks 16, 17, 18: Concurrent changes inside transaction adapt when allowed and abort when disallowed', async () => {
    // Allowed concurrent change: F1234 already moved to MECH by another admin before tx started
    const dbAdapt = createFakeDatabase(createAtlasLikeSnapshot(), createInitialIndents(), {
      onBeforeTransactionCallback: current =>
        current.map(u => u.staffId === 'F1234' ? { ...u, department: 'MECH', departments: ['MECH'], name: 'Aditya Vardhan' } : u)
    });
    const backupAdapt = makeMemoryBackupWriter();
    const resAdapt = await reconcileModule.executeReconciliation({
      apply: true,
      confirm: true,
      newUserPassword: VALID_NEW_USER_PASSWORD,
      UserModel: dbAdapt.UserModel,
      IndentModel: dbAdapt.IndentModel,
      runHello: dbAdapt.runHello,
      startSession: dbAdapt.startSession,
      writeBackupFile: backupAdapt.writer
    });
    assert.equal(resAdapt.plan.operations.some(op => op.staffId === 'F1234'), false);
    assert.equal(dbAdapt.getUsers().find(u => u.staffId === 'HOD01').department, 'CSE');

    // Disallowed concurrent change: another admin deactivated HOD01 before tx started
    const dbAbort = createFakeDatabase(createAtlasLikeSnapshot(), createInitialIndents(), {
      onBeforeTransactionCallback: current =>
        current.map(u => u.staffId === 'HOD01' ? { ...u, active: false } : u)
    });
    const backupAbort = makeMemoryBackupWriter();
    await assert.rejects(
      () => reconcileModule.executeReconciliation({
        apply: true,
        confirm: true,
        newUserPassword: VALID_NEW_USER_PASSWORD,
        UserModel: dbAbort.UserModel,
        IndentModel: dbAbort.IndentModel,
        runHello: dbAbort.runHello,
        startSession: dbAbort.startSession,
        writeBackupFile: backupAbort.writer
      }),
      /HOD01.*active/i
    );
    assert.equal(dbAbort.spy.writes.length, 0);
    assert.equal(backupAbort.calls.length, 0);
  });

  await t.test('Check 23: Unsupported transaction deployment aborts before writes (no non-tx fallback)', async () => {
    const db = createFakeDatabase(createAtlasLikeSnapshot(), createInitialIndents(), {
      helloResponse: { ok: 1 } // No setName and msg !== 'isdbgrid'
    });
    const backup = makeMemoryBackupWriter();
    await assert.rejects(
      () => reconcileModule.executeReconciliation({
        apply: true,
        confirm: true,
        newUserPassword: VALID_NEW_USER_PASSWORD,
        UserModel: db.UserModel,
        IndentModel: db.IndentModel,
        runHello: db.runHello,
        startSession: db.startSession,
        writeBackupFile: backup.writer
      }),
      /transaction/i
    );
    assert.equal(db.spy.writes.length, 0);
    assert.equal(db.spy.sessionsStarted, 0);
    assert.equal(backup.calls.length, 0);
  });

  await t.test('Check 24: Failure at EVERY write position rolls back all operations cleanly', async () => {
    const baseSnapshot = createAtlasLikeSnapshot();
    const totalWrites = 11;
    for (let failPos = 1; failPos <= totalWrites; failPos++) {
      const db = createFakeDatabase(baseSnapshot, createInitialIndents(), { failAtWriteNumber: failPos });
      const backup = makeMemoryBackupWriter();
      await assert.rejects(
        () => reconcileModule.executeReconciliation({
          apply: true,
          confirm: true,
          newUserPassword: VALID_NEW_USER_PASSWORD,
          UserModel: db.UserModel,
          IndentModel: db.IndentModel,
          runHello: db.runHello,
          startSession: db.startSession,
          writeBackupFile: backup.writer
        }),
        new RegExp(`Simulated failure at write #${failPos}`)
      );
      assert.equal(db.spy.txAborts, 1, `Transaction aborted at write #${failPos}`);
      assert.equal(db.spy.txCommits, 0, `Transaction never committed at write #${failPos}`);
      assert.deepEqual(db.getUsers(), baseSnapshot, `Snapshot intact after failure at write #${failPos}`);
    }
  });

  await t.test('Check 26: Missing, short, or Password@123 new-user password aborts before transaction', async () => {
    for (const badPwd of [undefined, '', 'Short1!', 'Password@123']) {
      const db = createFakeDatabase(createAtlasLikeSnapshot());
      const backup = makeMemoryBackupWriter();
      await assert.rejects(
        () => reconcileModule.executeReconciliation({
          apply: true,
          confirm: true,
          newUserPassword: badPwd,
          UserModel: db.UserModel,
          IndentModel: db.IndentModel,
          runHello: db.runHello,
          startSession: db.startSession,
          writeBackupFile: backup.writer
        }),
        /RECONCILE_NEW_USER_PASSWORD/i
      );
      assert.equal(db.spy.helloCalls, 0);
      assert.equal(db.spy.sessionsStarted, 0);
      assert.equal(db.spy.writes.length, 0);
    }
  });

  await t.test('Checks 29 & 30: Unwritable backup aborts before writes; retry in withTransaction handles backup idempotently', async () => {
    const dbFail = createFakeDatabase(createAtlasLikeSnapshot());
    const badBackup = makeMemoryBackupWriter({ fail: true });
    await assert.rejects(
      () => reconcileModule.executeReconciliation({
        apply: true,
        confirm: true,
        newUserPassword: VALID_NEW_USER_PASSWORD,
        UserModel: dbFail.UserModel,
        IndentModel: dbFail.IndentModel,
        runHello: dbFail.runHello,
        startSession: dbFail.startSession,
        writeBackupFile: badBackup.writer
      }),
      /permission denied writing backup/i
    );
    assert.equal(dbFail.spy.writes.length, 0);
    assert.equal(dbFail.spy.txAborts, 1);

    const dbRetry = createFakeDatabase(createAtlasLikeSnapshot(), createInitialIndents(), { retryOnceTransient: true });
    const retryBackup = makeMemoryBackupWriter();
    const resRetry = await reconcileModule.executeReconciliation({
      apply: true,
      confirm: true,
      newUserPassword: VALID_NEW_USER_PASSWORD,
      UserModel: dbRetry.UserModel,
      IndentModel: dbRetry.IndentModel,
      runHello: dbRetry.runHello,
      startSession: dbRetry.startSession,
      now: () => new Date('2026-12-13T00:00:00.000Z'),
      writeBackupFile: retryBackup.writer
    });
    assert.equal(resRetry.usedTransaction, true);
    assert.equal(retryBackup.calls.length, 1); // Written once for the single timestamped backup file
  });

  await t.test('Missing confirmation flags, guarded update matchedCount=0, mongos hello, and exclusive wx backup collision safety', async () => {
    // 1. Missing --confirm aborts before any query/session/write
    const dbConfirm = createFakeDatabase(createAtlasLikeSnapshot());
    await assert.rejects(
      () => reconcileModule.executeReconciliation({
        apply: true,
        confirm: false,
        newUserPassword: VALID_NEW_USER_PASSWORD,
        UserModel: dbConfirm.UserModel,
        IndentModel: dbConfirm.IndentModel,
        runHello: dbConfirm.runHello,
        startSession: dbConfirm.startSession
      }),
      /both --apply and --confirm are required/i
    );
    assert.equal(dbConfirm.spy.writes.length, 0);
    assert.equal(dbConfirm.spy.sessionsStarted, 0);

    // 2. Guarded update returning matchedCount=0 aborts transaction cleanly
    const snapshot = createAtlasLikeSnapshot();
    const dbGuard = createFakeDatabase(snapshot, createInitialIndents(), {
      forceZeroMatchedCountOnStaffId: '6b00039f5a2c974a4e8d21fa' // HOD01 _id (step 2)
    });
    const guardBackup = makeMemoryBackupWriter();
    await assert.rejects(
      () => reconcileModule.executeReconciliation({
        apply: true,
        confirm: true,
        newUserPassword: VALID_NEW_USER_PASSWORD,
        UserModel: dbGuard.UserModel,
        IndentModel: dbGuard.IndentModel,
        runHello: async () => ({ msg: 'isdbgrid', ok: 1 }), // mongos hello also accepted
        startSession: dbGuard.startSession,
        writeBackupFile: guardBackup.writer
      }),
      /matchedCount === 1/i
    );
    assert.equal(dbGuard.spy.txAborts, 1);
    assert.deepEqual(dbGuard.getUsers(), snapshot);

    // 3. Exclusive wx backup creation never overwrites existing files and generates collision-resistant filenames
    const tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reconcile-wx-test-'));
    try {
      const sameTime = new Date('2026-12-13T00:00:00.000Z');
      const p1 = reconcileModule.generateBackupFilePath(tmpBackupDir, sameTime);
      const p2 = reconcileModule.generateBackupFilePath(tmpBackupDir, sameTime);
      assert.notEqual(p1, p2);

      await reconcileModule.defaultWriteBackupFile({ filePath: p1, content: '{"first":true}' });
      await assert.rejects(
        () => reconcileModule.defaultWriteBackupFile({ filePath: p1, content: '{"overwrite":true}' }),
        err => err.code === 'EEXIST'
      );
      assert.equal(fs.readFileSync(p1, 'utf8'), '{"first":true}');

      // Backup inside repository is rejected
      assert.throws(
        () => reconcileModule.generateBackupFilePath(path.resolve(__dirname, '../..'), sameTime),
        /outside the Git repository/i
      );
    } finally {
      fs.rmSync(tmpBackupDir, { recursive: true, force: true });
    }
  });

  await t.test('Checks 12 & 32: Seed contains exact 9 demo accounts without suffixes/custom users and never overwrites existing MongoDB records', async () => {
    assert.deepEqual(
      initialUsers.map(u => u.staffId).sort(),
      ['AO01', 'EMP001', 'F1234', 'FAC101', 'FAC102', 'HOD01', 'HOD02', 'SK001', 'STF101']
    );
    for (const u of initialUsers) {
      assert.equal(/\((Admin|Storekeeper|HOD CSE|HOD ECE)\)/i.test(u.name), false, `Name suffix found on ${u.staffId}: ${u.name}`);
    }

    const seededUsers = [
      {
        _id: 'existing_hod01',
        staffId: 'HOD01',
        name: 'Dr. Ananya Rao (HOD CSE)',
        role: 'hod',
        department: 'Computer Science',
        departments: [],
        passwordHash: '$2b$10$keep_original_hash'
      },
      {
        _id: 'existing_sk001',
        staffId: 'SK001',
        name: 'Rajesh Kumar (Storekeeper)',
        role: 'storekeeper',
        department: '',
        departments: [],
        passwordHash: '$2b$10$keep_sk_hash'
      }
    ];
    const MockUser = {
      async findOne({ staffId }) {
        return seededUsers.find(u => u.staffId === staffId) || null;
      },
      async create(doc) {
        seededUsers.push(doc);
        return doc;
      }
    };
    const items = [];
    const MockItem = {
      async findOne({ code }) {
        return items.find(i => i.code === code) || null;
      },
      async create(doc) {
        items.push(doc);
        return doc;
      }
    };

    const summary = await seedDatabase({
      UserModel: MockUser,
      ItemModel: MockItem,
      checkConnected: () => true
    });

    assert.equal(summary.usersCreated, 7);
    assert.equal(summary.usersMatched, 1);
    assert.equal(summary.usersMismatched, 1);
    assert.equal(seededUsers[0].department, 'Computer Science');
    assert.equal(seededUsers[0].passwordHash, '$2b$10$keep_original_hash');
    assert.deepEqual(
      findSeedUserMismatches(seededUsers[0], initialUsers.find(u => u.staffId === 'HOD01')).map(m => m.field),
      ['department', 'departments']
    );
  });
});
