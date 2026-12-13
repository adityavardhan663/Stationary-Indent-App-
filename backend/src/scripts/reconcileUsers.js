require('dotenv').config();
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const { connectDB, disconnectDB, isConnected } = require('../config/db');
const { ACADEMIC_UNITS, isValidUnit } = require('../config/units');
const { normalizeUserPlacement } = require('../utils/userPlacement');
const User = require('../models/User');
const Indent = require('../models/Indent');

const DEFAULT_BACKUP_DIR = path.join(os.homedir(), '.stationery-indent-backups');
const REPO_ROOT = path.resolve(__dirname, '../../..');
const SAFE_USER_PROJECTION = '_id staffId name role department departments active available devices';
const PROTECTED_HOD_UNITS = ['CSE', 'MECH', 'ECE'];
const EXPECTED_HOD_BY_UNIT = {
  CSE: 'HOD01',
  MECH: 'F1234',
  ECE: 'HOD02'
};
const IN_FLIGHT_STATUSES = new Set(['REQUESTED', 'HOD_APPROVED', 'APPROVED']);

const AUTHORITATIVE_DEMO_ACCOUNTS = [
  {
    staffId: 'F1234',
    name: 'Aditya Vardhan',
    preserveName: false,
    requiredRole: 'hod',
    role: 'hod',
    department: 'MECH',
    departments: ['MECH'],
    allowedCurrentDepartments: ['CSE', 'MECH'],
    mustExist: true,
    isNewCreation: false
  },
  {
    staffId: 'HOD01',
    name: 'Dr. Ananya Rao',
    preserveName: false,
    requiredRole: 'hod',
    role: 'hod',
    department: 'CSE',
    departments: ['CSE'],
    allowedCurrentDepartments: ['Computer Science', 'CSE'],
    mustExist: true,
    isNewCreation: false
  },
  {
    staffId: 'HOD02',
    name: 'Dr. Vikram Menon',
    preserveName: false,
    requiredRole: 'hod',
    role: 'hod',
    department: 'ECE',
    departments: ['ECE'],
    allowedCurrentDepartments: ['ECE'],
    mustExist: false,
    isNewCreation: true
  },
  {
    staffId: 'EMP001',
    preserveName: true,
    requiredRole: 'admin',
    role: 'admin',
    department: '',
    departments: [],
    allowedCurrentDepartments: ['Administration', '', null, undefined],
    mustExist: true,
    isNewCreation: false
  },
  {
    staffId: 'SK001',
    preserveName: true,
    requiredRole: 'storekeeper',
    role: 'storekeeper',
    department: '',
    departments: [],
    allowedCurrentDepartments: ['Central Stores', '', null, undefined],
    mustExist: true,
    isNewCreation: false
  },
  {
    staffId: 'AO01',
    name: 'AO Officer',
    preserveName: false,
    requiredRole: 'ao',
    role: 'ao',
    department: '',
    departments: [],
    allowedCurrentDepartments: ['', null, undefined],
    mustExist: false,
    isNewCreation: true
  },
  {
    staffId: 'FAC101',
    preserveName: true,
    requiredRole: 'faculty',
    role: 'faculty',
    department: 'CSE',
    departments: ['CSE', 'AIDS'],
    allowedCurrentDepartments: ['Computer Science', 'CSE'],
    mustExist: true,
    isNewCreation: false
  },
  {
    staffId: 'FAC102',
    preserveName: true,
    requiredRole: 'faculty',
    role: 'faculty',
    department: 'MECH',
    departments: ['MECH'],
    allowedCurrentDepartments: ['Mechanical Engineering', 'MECH'],
    mustExist: true,
    isNewCreation: false
  },
  {
    staffId: 'STF101',
    name: 'Suresh Nair',
    preserveName: false,
    requiredRole: 'staff',
    role: 'staff',
    department: 'Accounting',
    departments: ['Accounting'],
    allowedCurrentDepartments: ['Accounting'],
    mustExist: false,
    isNewCreation: true
  }
];

const APPROVED_CUSTOM_ACCOUNTS = [
  {
    staffId: 'F1233',
    preserveName: true,
    requiredRole: 'faculty',
    role: 'faculty',
    department: 'CSE',
    departments: ['CSE'],
    allowedCurrentDepartments: ['Computer Science', 'CSE'],
    mustExist: true,
    isNewCreation: false
  },
  {
    staffId: 'GD1234',
    preserveName: true,
    requiredRole: 'staff',
    role: 'staff',
    department: 'CSE',
    departments: ['CSE'],
    allowedCurrentDepartments: ['Computer Science', 'CSE'],
    mustExist: true,
    isNewCreation: false
  }
];

const ALL_RECONCILED_SPECS = [
  ...AUTHORITATIVE_DEMO_ACCOUNTS,
  ...APPROVED_CUSTOM_ACCOUNTS
];

function parseCliFlags(argv = []) {
  const args = new Set(argv);
  return {
    apply: args.has('--apply'),
    confirm: args.has('--confirm')
  };
}

function sameStringArray(a, b) {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  return arrA.length === arrB.length && arrA.every((v, i) => v === arrB[i]);
}

function summarizeSafeUser(user) {
  const hasDepartmentField = Object.prototype.hasOwnProperty.call(user, 'department');
  const rawStaffId = typeof user.staffId === 'string' ? user.staffId : String(user.staffId || '');
  return {
    _id: user._id ? String(user._id) : '',
    staffId: rawStaffId,
    normalizedStaffId: rawStaffId.trim().toUpperCase(),
    name: typeof user.name === 'string' ? user.name : '',
    role: typeof user.role === 'string' ? user.role : '',
    department: user.department ?? '',
    rawDepartment: hasDepartmentField ? user.department : undefined,
    rawDepartments: Array.isArray(user.departments) ? [...user.departments] : user.departments,
    departments: Array.isArray(user.departments) ? [...user.departments] : [],
    rawActive: user.active,
    active: user.active === true,
    available: user.available === true,
    deviceCount: Array.isArray(user.devices) ? user.devices.length : 0
  };
}

function validateNewUserPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('RECONCILE_NEW_USER_PASSWORD is required when applying reconciliation.');
  }
  if (password.length < 12 || password.trim().length < 12) {
    throw new Error('RECONCILE_NEW_USER_PASSWORD must be at least 12 characters long.');
  }
  if (password === 'Password@123') {
    throw new Error('RECONCILE_NEW_USER_PASSWORD must not be the public demo password.');
  }
}

async function defaultRunHello() {
  const db = mongoose.connection?.db;
  if (!db || typeof db.admin !== 'function') {
    throw new Error('MongoDB admin interface unavailable to check transaction support.');
  }
  return db.admin().command({ hello: 1 });
}

async function verifyTransactionSupport(runHello = defaultRunHello) {
  const hello = await runHello();
  const hasReplicaSet = Boolean(hello && typeof hello.setName === 'string' && hello.setName.trim().length > 0);
  const isMongos = Boolean(hello && hello.msg === 'isdbgrid');
  const supported = hasReplicaSet || isMongos;
  return {
    supported,
    mode: hasReplicaSet ? 'replica-set' : (isMongos ? 'mongos' : 'standalone'),
    reason: supported
      ? `Supported (${hasReplicaSet ? `setName=${hello.setName}` : 'msg=isdbgrid'})`
      : 'MongoDB deployment lacks setName and msg=isdbgrid; multi-document transactions unavailable.'
  };
}

function assertBackupPathOutsideRepo(dirPath) {
  const resolved = path.resolve(dirPath);
  const rel = path.relative(REPO_ROOT, resolved);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error('Backup directory must be located outside the Git repository.');
  }
  return resolved;
}

function generateBackupFilePath(backupDir, runTimestamp, uniqueSuffix = null) {
  const resolvedDir = assertBackupPathOutsideRepo(backupDir);
  const ts = runTimestamp.toISOString().replace(/[:.]/g, '-');
  const suffix = uniqueSuffix || crypto.randomBytes(8).toString('hex');
  return path.join(resolvedDir, `reconcile-users-backup-${ts}-${suffix}.json`);
}

async function defaultWriteBackupFile({ filePath, content }) {
  const dir = path.dirname(filePath);
  assertBackupPathOutsideRepo(dir);
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    await fs.promises.chmod(dir, 0o700);
  }
  await fs.promises.writeFile(filePath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
}

function isAllowedDepartmentValue(rawValue, allowedList) {
  return allowedList.some(allowed => {
    if (allowed === undefined || allowed === null) {
      return rawValue === undefined || rawValue === null || rawValue === '';
    }
    return rawValue === allowed;
  });
}

function isAlreadyAtTarget(existing, spec) {
  if (!existing || existing.rawActive !== true) return false;
  if (existing.role !== spec.role) return false;
  if (typeof existing.rawDepartment !== 'string' || existing.rawDepartment !== spec.department) return false;
  if (!Array.isArray(existing.rawDepartments) || !sameStringArray(existing.rawDepartments, spec.departments)) return false;
  if (!spec.preserveName && spec.name !== undefined && existing.name !== spec.name) return false;
  return true;
}

function computeUserSetFields(existing, spec) {
  const setFields = {};
  const diffs = {};
  const existingDeptDisplay = existing.department ?? '';
  const existingDeptsDisplay = Array.isArray(existing.rawDepartments) ? existing.rawDepartments : [];

  if (!spec.preserveName && spec.name !== undefined && existing.name !== spec.name) {
    setFields.name = spec.name;
    diffs.name = { before: existing.name, after: spec.name };
  }
  if (spec.role !== undefined && existing.role !== spec.role) {
    setFields.role = spec.role;
    diffs.role = { before: existing.role, after: spec.role };
  }
  if (typeof existing.rawDepartment !== 'string' || existing.rawDepartment !== spec.department) {
    setFields.department = spec.department;
    diffs.department = { before: existingDeptDisplay, after: spec.department };
  }
  if (!Array.isArray(existing.rawDepartments) || !sameStringArray(existing.rawDepartments, spec.departments)) {
    setFields.departments = [...spec.departments];
    diffs.departments = { before: [...existingDeptsDisplay], after: [...spec.departments] };
  }

  return { setFields, diffs };
}

function summarizeLegacyIndents(indents = []) {
  const groups = new Map();
  for (const ind of indents) {
    if (!isValidUnit(ind.department)) {
      const department = ind.department || '(missing)';
      const status = ind.status || '(unknown)';
      const key = `${department}|||${status}`;
      if (!groups.has(key)) {
        groups.set(key, {
          department,
          status,
          isInFlight: IN_FLIGHT_STATUSES.has(status),
          count: 0,
          indentNos: []
        });
      }
      const g = groups.get(key);
      g.count += 1;
      if (ind.indentNo) g.indentNos.push(ind.indentNo);
    }
  }
  return Array.from(groups.values()).sort((a, b) => {
    if (a.department !== b.department) return a.department.localeCompare(b.department);
    return a.status.localeCompare(b.status);
  });
}

async function validateNewUserDocumentSchema(doc) {
  const instance = new User(doc);
  await instance.validate();
}

function buildMigrationPlan({ users = [], indents = [] } = {}) {
  const blockers = [];
  const warnings = [];
  const safeUsers = users.map(summarizeSafeUser);

  // 1. Complete case-insensitive duplicate staffId check across ALL users in collection + proposed spec IDs
  const specIdCollisions = new Set();
  for (const spec of ALL_RECONCILED_SPECS) {
    const norm = spec.staffId.trim().toUpperCase();
    if (specIdCollisions.has(norm)) {
      blockers.push(`Duplicate proposed staffId '${norm}' in reconciliation spec.`);
    }
    specIdCollisions.add(norm);
  }

  const byNormalizedId = new Map();
  for (const u of safeUsers) {
    const key = u.normalizedStaffId;
    if (!key) {
      blockers.push(`User record (_id=${u._id || 'unknown'}) has empty staffId.`);
      continue;
    }
    if (!byNormalizedId.has(key)) {
      byNormalizedId.set(key, []);
    }
    byNormalizedId.get(key).push(u);
  }

  const duplicateStaffIds = [];
  for (const [normId, list] of byNormalizedId.entries()) {
    if (list.length > 1) {
      duplicateStaffIds.push(normId);
      blockers.push(`Duplicate staffId '${normId}' found ${list.length} times (case-insensitive check).`);
    }
  }

  const existingById = new Map();
  for (const [key, list] of byNormalizedId.entries()) {
    if (list.length === 1) {
      existingById.set(key, list[0]);
    }
  }

  // Verify no managed existing account has non-canonical casing/whitespace in staffId
  for (const spec of ALL_RECONCILED_SPECS) {
    const u = existingById.get(spec.staffId);
    if (u && u.staffId !== spec.staffId) {
      blockers.push(`Managed account '${spec.staffId}' stored with non-canonical staffId casing/whitespace.`);
    }
  }

  // 2. Active-HOD check across ALL academic departments
  const currentActiveHodsByUnit = new Map();
  for (const unit of ACADEMIC_UNITS) currentActiveHodsByUnit.set(unit, []);
  for (const u of safeUsers) {
    if (u.role === 'hod' && u.rawActive === true) {
      if (!currentActiveHodsByUnit.has(u.department)) {
        currentActiveHodsByUnit.set(u.department, []);
      }
      currentActiveHodsByUnit.get(u.department).push(u);
    } else if (u.role === 'hod' && u.rawActive !== false && u.rawActive !== true) {
      blockers.push(`HOD account ${u.normalizedStaffId} has invalid/missing active flag (${JSON.stringify(u.rawActive)}).`);
    }
  }

  const activeHodChecks = {};
  for (const unit of ACADEMIC_UNITS) {
    const holders = (currentActiveHodsByUnit.get(unit) || []).map(h => h.normalizedStaffId);
    activeHodChecks[unit] = holders;

    if (holders.length > 1) {
      blockers.push(`Duplicate active HOD currently assigned for ${unit}: ${holders.join(', ')}.`);
    }

    const expectedOwner = EXPECTED_HOD_BY_UNIT[unit];
    for (const holderId of holders) {
      if (!expectedOwner) {
        blockers.push(`Unexpected active HOD ${holderId} occupying academic unit ${unit}.`);
      } else {
        const isValidTemporaryF1234InCse = unit === 'CSE' && holderId === 'F1234';
        if (holderId !== expectedOwner && !isValidTemporaryF1234InCse) {
          blockers.push(`Unexpected active HOD ${holderId} occupying ${unit} (expected ${expectedOwner}).`);
        }
      }
    }
  }

  // 3. Allowed starting-state validation for all 11 managed accounts
  const allowedStateValidation = [];
  for (const spec of ALL_RECONCILED_SPECS) {
    const existing = existingById.get(spec.staffId);

    if (!existing) {
      if (spec.mustExist) {
        blockers.push(`Required existing account ${spec.staffId} is missing.`);
        allowedStateValidation.push({ staffId: spec.staffId, status: 'BLOCKED', reason: 'missing required account' });
      } else {
        allowedStateValidation.push({ staffId: spec.staffId, status: 'CREATE', reason: 'absent -> create' });
      }
      continue;
    }

    const accountBlockers = [];
    if (existing.rawActive !== true) {
      accountBlockers.push(
        `account ${spec.staffId} does not have explicit active=true (active=${JSON.stringify(existing.rawActive)})`
      );
    }
    if (existing.role !== spec.requiredRole) {
      accountBlockers.push(
        `account ${spec.staffId} has disallowed role '${existing.role}' (expected '${spec.requiredRole}')`
      );
    }

    if (spec.isNewCreation) {
      if (!isAlreadyAtTarget(existing, spec)) {
        accountBlockers.push(
          `account ${spec.staffId} exists with non-target state (role='${existing.role}', department='${existing.department}')`
        );
      }
    } else {
      if (!isAllowedDepartmentValue(existing.rawDepartment, spec.allowedCurrentDepartments)) {
        accountBlockers.push(`account ${spec.staffId} has unexpected department '${existing.department}'`);
      }
      if (
        Array.isArray(existing.rawDepartments) &&
        existing.rawDepartments.length > 0 &&
        !sameStringArray(existing.rawDepartments, spec.departments) &&
        !sameStringArray(existing.rawDepartments, [existing.department])
      ) {
        accountBlockers.push(`account ${spec.staffId} has unexpected departments array`);
      }
    }

    const placementCheck = normalizeUserPlacement({
      role: spec.role,
      department: spec.department,
      departments: spec.departments
    });
    if (placementCheck.error) {
      accountBlockers.push(`target placement invalid for ${spec.staffId}: ${placementCheck.error}`);
    }

    if (accountBlockers.length > 0) {
      for (const b of accountBlockers) blockers.push(b);
      allowedStateValidation.push({ staffId: spec.staffId, status: 'BLOCKED', reason: accountBlockers.join('; ') });
    } else {
      allowedStateValidation.push({
        staffId: spec.staffId,
        status: isAlreadyAtTarget(existing, spec) ? 'MATCHED' : 'UPDATE',
        reason: isAlreadyAtTarget(existing, spec) ? 'already at target' : 'approved starting state'
      });
    }
  }

  // 4. Deterministic ordered operations:
  //   1. Move F1234 CSE -> MECH
  //   2. Move HOD01 Computer Science -> CSE
  //   3. Create HOD02 in ECE
  //   4. Update remaining approved accounts
  //   5. Create AO01 and STF101 if absent
  const operations = [];

  function enqueueSpec(spec, phaseLabel) {
    const existing = existingById.get(spec.staffId);
    const placement = normalizeUserPlacement({
      role: spec.role,
      department: spec.department,
      departments: spec.departments
    });
    if (placement.error) {
      blockers.push(`Placement validation failed for ${spec.staffId}: ${placement.error}`);
      return;
    }

    if (!existing) {
      if (spec.isNewCreation) {
        operations.push({
          order: operations.length + 1,
          phase: phaseLabel,
          type: 'CREATE_USER',
          staffId: spec.staffId,
          userId: null,
          before: null,
          after: {
            staffId: spec.staffId,
            name: spec.name,
            role: spec.role,
            department: placement.department,
            departments: [...placement.departments]
          },
          docFields: {
            staffId: spec.staffId,
            name: spec.name,
            role: spec.role,
            department: placement.department,
            departments: [...placement.departments],
            mustChangePassword: true,
            devices: [],
            active: true,
            available: true
          },
          diffs: {
            account: { before: '(absent)', after: `${spec.role} / ${placement.department || '(global)'}` }
          }
        });
      }
      return;
    }

    const { setFields, diffs } = computeUserSetFields(existing, {
      ...spec,
      department: placement.department,
      departments: placement.departments
    });
    if (Object.keys(setFields).length > 0) {
      operations.push({
        order: operations.length + 1,
        phase: phaseLabel,
        type: 'UPDATE_USER',
        staffId: existing.staffId,
        userId: existing._id,
        expectedCurrent: {
          role: existing.role,
          department: existing.department,
          rawDepartment: existing.rawDepartment
        },
        before: {
          _id: existing._id,
          staffId: existing.staffId,
          name: existing.name,
          role: existing.role,
          department: existing.department,
          departments: [...existing.departments]
        },
        after: {
          name: setFields.name ?? existing.name,
          role: setFields.role ?? existing.role,
          department: setFields.department ?? existing.department,
          departments: setFields.departments ?? [...existing.departments]
        },
        setFields,
        diffs
      });
    }
  }

  enqueueSpec(ALL_RECONCILED_SPECS.find(s => s.staffId === 'F1234'), 'Order 1: F1234 CSE -> MECH');
  enqueueSpec(ALL_RECONCILED_SPECS.find(s => s.staffId === 'HOD01'), 'Order 2: HOD01 Computer Science -> CSE');
  enqueueSpec(ALL_RECONCILED_SPECS.find(s => s.staffId === 'HOD02'), 'Order 3: Create HOD02 in ECE');

  const remaining = ALL_RECONCILED_SPECS.filter(
    s => s.staffId !== 'F1234' && s.staffId !== 'HOD01' && s.staffId !== 'HOD02'
  );
  // Step 4: Update remaining approved accounts
  for (const spec of remaining) {
    if (existingById.has(spec.staffId)) {
      enqueueSpec(spec, 'Order 4: Update Remaining Approved Account');
    }
  }
  // Step 5: Create AO01 and STF101 if absent
  for (const spec of remaining) {
    if (!existingById.has(spec.staffId)) {
      enqueueSpec(spec, 'Order 5: Create Missing Account');
    }
  }

  const createdAccounts = operations.filter(op => op.type === 'CREATE_USER');
  const updatedAccounts = operations.filter(op => op.type === 'UPDATE_USER');
  const modifiedIds = new Set(operations.map(op => op.staffId.trim().toUpperCase()));
  const untouchedAccounts = safeUsers.filter(u => !modifiedIds.has(u.normalizedStaffId));
  const f1235Untouched = Boolean(existingById.has('F1235') && !modifiedIds.has('F1235'));
  const legacyIndents = summarizeLegacyIndents(indents);

  if (legacyIndents.length > 0) {
    for (const g of legacyIndents) {
      warnings.push(
        `Legacy indent with non-canonical department '${g.department}' (status=${g.status}, count=${g.count}): report-only, untouched.`
      );
    }
  }

  return {
    totalUsersInspected: safeUsers.length,
    blockers,
    warnings,
    duplicateStaffIds,
    activeHodChecks,
    allowedStateValidation,
    operations,
    createdAccounts,
    updatedAccounts,
    untouchedAccounts,
    f1235Untouched,
    legacyIndents
  };
}

async function runQueryWithSession(Model, filter, projection, session = null) {
  const opts = session ? { session } : {};
  let q = Model.find(filter, projection, opts);
  if (session && q && typeof q.session === 'function') {
    q = q.session(session);
  }
  if (q && typeof q.lean === 'function') {
    return q.lean();
  }
  return q;
}

async function applyOperationWithModel(op, { UserModel, hashesByStaffId, session }) {
  if (!session) {
    throw new Error('Mandatory transaction session missing on database write.');
  }
  if (op.type === 'UPDATE_USER') {
    let deptFilter;
    if (op.expectedCurrent.rawDepartment === undefined) {
      deptFilter = { $exists: false };
    } else if (op.expectedCurrent.rawDepartment === null) {
      deptFilter = null;
    } else {
      deptFilter = op.expectedCurrent.rawDepartment;
    }
    const filter = {
      _id: op.userId,
      role: op.expectedCurrent.role,
      department: deptFilter
    };
    const res = await UserModel.updateOne(filter, { $set: op.setFields }, { session, runValidators: true });
    if (!res || res.matchedCount !== 1) {
      throw new Error(
        `Guarded update aborted for ${op.staffId}: expected matchedCount === 1, got ${res ? res.matchedCount : 0}.`
      );
    }
    return;
  }

  if (op.type === 'CREATE_USER') {
    const placement = normalizeUserPlacement({
      role: op.docFields.role,
      department: op.docFields.department,
      departments: op.docFields.departments
    });
    if (placement.error) {
      throw new Error(`Invalid placement for ${op.staffId}: ${placement.error}`);
    }
    const passwordHash = hashesByStaffId[op.staffId];
    if (!passwordHash) {
      throw new Error(`Missing precomputed password hash for new account ${op.staffId}.`);
    }
    const doc = {
      ...op.docFields,
      department: placement.department,
      departments: placement.departments,
      passwordHash
    };
    await validateNewUserDocumentSchema(doc);
    await UserModel.create([doc], { session });
  }
}

async function executeReconciliation({
  apply = false,
  confirm = false,
  newUserPassword = process.env.RECONCILE_NEW_USER_PASSWORD,
  UserModel = User,
  IndentModel = Indent,
  runHello = defaultRunHello,
  startSession = () => mongoose.startSession(),
  hashPassword = bcrypt.hash,
  now = () => new Date(),
  backupDir = DEFAULT_BACKUP_DIR,
  generateBackupSuffix = null,
  writeBackupFile = defaultWriteBackupFile,
  logger = console
} = {}) {
  void logger;

  if (!apply) {
    const [users, indents, txSupport] = await Promise.all([
      runQueryWithSession(UserModel, {}, SAFE_USER_PROJECTION, null),
      runQueryWithSession(IndentModel, {}, 'indentNo department status', null),
      verifyTransactionSupport(runHello).catch(err => ({
        supported: false,
        mode: 'unknown',
        reason: err.message
      }))
    ]);

    const plan = buildMigrationPlan({ users, indents });
    return {
      mode: 'dry-run',
      executed: false,
      writesPerformed: 0,
      usedTransaction: false,
      transactionSupport: txSupport,
      backupFilePath: null,
      plan
    };
  }

  // Step 1: Require explicit --apply and --confirm
  if (!confirm) {
    throw new Error('Refusing to modify database: both --apply and --confirm are required.');
  }

  // Step 2: Validate RECONCILE_NEW_USER_PASSWORD before touching DB or opening session
  validateNewUserPassword(newUserPassword);

  // Step 3: Compute separate bcrypt hashes for HOD02, AO01, STF101 before opening transaction
  const hashesByStaffId = {};
  for (const newStaffId of ['HOD02', 'AO01', 'STF101']) {
    hashesByStaffId[newStaffId] = await hashPassword(newUserPassword, 10);
  }

  // Step 4: Verify backup path is outside repo & compute initial collision-resistant backup filename
  const runTimestamp = now();
  const initialBackupPath = generateBackupFilePath(
    backupDir,
    runTimestamp,
    typeof generateBackupSuffix === 'function' ? generateBackupSuffix() : null
  );

  // Step 5: Verify mandatory transaction support (no non-tx fallback)
  const txSupport = await verifyTransactionSupport(runHello);
  if (!txSupport.supported) {
    throw new Error(`Aborting reconciliation: ${txSupport.reason}`);
  }

  // Read full users collection before opening write tx (avoid unnecessary tx if idempotent or already blocked)
  const [previewUsers, previewIndents] = await Promise.all([
    runQueryWithSession(UserModel, {}, SAFE_USER_PROJECTION, null),
    runQueryWithSession(IndentModel, {}, 'indentNo department status', null)
  ]);
  const previewPlan = buildMigrationPlan({ users: previewUsers, indents: previewIndents });
  if (previewPlan.blockers.length > 0) {
    const err = new Error(`Preflight validation failed: ${previewPlan.blockers.join(' | ')}`);
    err.plan = previewPlan;
    throw err;
  }
  if (previewPlan.operations.length === 0) {
    return {
      mode: 'apply',
      executed: true,
      noOp: true,
      writesPerformed: 0,
      usedTransaction: false,
      transactionSupport: txSupport,
      backupFilePath: null,
      plan: previewPlan
    };
  }

  // Step 6: Start mandatory MongoDB transaction with snapshot readConcern & majority writeConcern
  const session = await startSession();
  let finalPlan = previewPlan;
  let lastBackupContent = null;
  let finalBackupFilePath = null;

  try {
    await session.withTransaction(
      async () => {
        // Step 7: Fresh read of COMPLETE users collection inside transaction with { session }
        const freshUsers = await runQueryWithSession(UserModel, {}, SAFE_USER_PROJECTION, session);

        // Step 8-10: Rebuild complete plan & revalidate starting states, case-insensitive duplicates, and active HODs
        const txPlan = buildMigrationPlan({ users: freshUsers, indents: previewIndents });
        if (txPlan.blockers.length > 0) {
          const err = new Error(`Transaction preflight aborted: ${txPlan.blockers.join(' | ')}`);
          err.plan = txPlan;
          throw err;
        }
        finalPlan = txPlan;

        if (txPlan.operations.length === 0) {
          return;
        }

        // Write exclusive backup (wx) of only accounts that will change BEFORE first DB write
        if (txPlan.updatedAccounts.length > 0) {
          const backupPayload = {
            createdAt: runTimestamp.toISOString(),
            accounts: txPlan.updatedAccounts.map(op => ({
              _id: op.before._id,
              staffId: op.before.staffId,
              name: op.before.name,
              role: op.before.role,
              department: op.before.department,
              departments: [...op.before.departments]
            }))
          };
          const serialized = JSON.stringify(backupPayload, null, 2);
          if (lastBackupContent !== serialized) {
            const targetPath = lastBackupContent === null
              ? initialBackupPath
              : generateBackupFilePath(
                  backupDir,
                  now(),
                  typeof generateBackupSuffix === 'function' ? generateBackupSuffix() : null
                );
            await writeBackupFile({
              filePath: targetPath,
              content: serialized,
              flag: 'wx',
              mode: 0o600
            });
            lastBackupContent = serialized;
            finalBackupFilePath = targetPath;
          }
        }

        // Step 11: Perform ordered writes with { session }
        for (const op of txPlan.operations) {
          await applyOperationWithModel(op, { UserModel, hashesByStaffId, session });
        }
      },
      {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' }
      }
    );

    return {
      mode: 'apply',
      executed: true,
      noOp: finalPlan.operations.length === 0,
      writesPerformed: finalPlan.operations.length,
      usedTransaction: true,
      transactionSupport: txSupport,
      backupFilePath: finalBackupFilePath,
      plan: finalPlan
    };
  } finally {
    if (session && typeof session.endSession === 'function') {
      await session.endSession();
    }
  }
}

function formatReconciliationReport(result, dbHost = 'unknown') {
  const { plan, mode, writesPerformed, transactionSupport } = result;
  const lines = [];
  lines.push(`=== User Reconciliation Report (${mode.toUpperCase()}) ===`);
  lines.push(`Database Host: ${dbHost}`);
  lines.push(`Total Users Inspected: ${plan.totalUsersInspected}`);
  lines.push(`Transaction Support: ${transactionSupport ? transactionSupport.reason : 'unknown'}`);

  lines.push('\n[1] Duplicate Staff ID Checks (Complete Collection, Case-Insensitive):');
  if (plan.duplicateStaffIds.length === 0) {
    lines.push('  PASS - Zero duplicate staffIds detected.');
  } else {
    lines.push(`  FAIL - Duplicate staffIds: ${plan.duplicateStaffIds.join(', ')}`);
  }

  lines.push('\n[2] Active-HOD Checks (All Academic Departments):');
  for (const unit of ACADEMIC_UNITS) {
    const holders = plan.activeHodChecks[unit] || [];
    lines.push(`  - ${unit}: ${holders.length > 0 ? holders.join(', ') : '(none)'}`);
  }

  lines.push('\n[3] Allowed Starting-State Validation:');
  for (const row of plan.allowedStateValidation) {
    lines.push(`  - ${row.staffId}: ${row.status} (${row.reason})`);
  }
  if (plan.blockers.length > 0) {
    lines.push('  BLOCKERS:');
    for (const b of plan.blockers) lines.push(`    * ${b}`);
  }

  lines.push('\n[4] Accounts To Update:');
  if (plan.updatedAccounts.length === 0) {
    lines.push('  None');
  } else {
    for (const op of plan.updatedAccounts) {
      const diffParts = Object.entries(op.diffs).map(
        ([k, v]) => `${k}: ${JSON.stringify(v.before)} -> ${JSON.stringify(v.after)}`
      );
      lines.push(`  - #${op.order} [${op.phase}] ${op.staffId}: ${diffParts.join(' ; ')}`);
    }
  }

  lines.push('\n[5] Accounts To Create:');
  if (plan.createdAccounts.length === 0) {
    lines.push('  None');
  } else {
    for (const op of plan.createdAccounts) {
      lines.push(
        `  - #${op.order} [${op.phase}] ${op.staffId} | name='${op.after.name}' | role=${op.after.role} | dept='${op.after.department}' | depts=${JSON.stringify(op.after.departments)} | mustChangePassword=true`
      );
    }
  }

  lines.push('\n[6] Accounts Left Untouched:');
  if (plan.untouchedAccounts.length === 0) {
    lines.push('  None');
  } else {
    for (const u of plan.untouchedAccounts) {
      const tag = u.normalizedStaffId === 'F1235' ? ' [F1235 PRESERVED UNTOUCHED]' : '';
      lines.push(`  - ${u.staffId}${tag} | role=${u.role} | dept='${u.department}' | depts=${JSON.stringify(u.departments)}`);
    }
  }

  lines.push('\n[7] Ordered Migration Operations:');
  if (plan.operations.length === 0) {
    lines.push('  None (database already aligned)');
  } else {
    for (const op of plan.operations) {
      lines.push(`  ${op.order}. ${op.type} ${op.staffId} (${op.phase})`);
    }
  }

  lines.push('\n[8] Legacy Indent Warnings (Report-Only — Indents Never Written):');
  if (plan.legacyIndents.length === 0) {
    lines.push('  None');
  } else {
    for (const g of plan.legacyIndents) {
      const nos = g.indentNos.length ? ` (${g.indentNos.join(', ')})` : '';
      lines.push(`  - WARNING: dept='${g.department}' | status=${g.status} | count=${g.count}${nos}`);
    }
  }

  lines.push(`\nTotal Proposed Writes: ${plan.operations.length}`);
  lines.push(`Writes performed: ${writesPerformed}`);
  void PROTECTED_HOD_UNITS;

  return lines.join('\n');
}

async function run(argv = process.argv.slice(2)) {
  const { apply, confirm } = parseCliFlags(argv);

  if (apply && !confirm) {
    console.error('[Reconcile Error] Refusing to apply changes without both --apply and --confirm flags.');
    process.exitCode = 1;
    return;
  }

  try {
    const connected = await connectDB();
    if (!connected || !isConnected()) {
      throw new Error('Database connection unavailable.');
    }

    const dbHost = mongoose.connection?.host || 'unknown';
    const result = await executeReconciliation({
      apply,
      confirm,
      newUserPassword: process.env.RECONCILE_NEW_USER_PASSWORD,
      UserModel: User,
      IndentModel: Indent
    });

    console.log(formatReconciliationReport(result, dbHost));
    process.exitCode = result.plan.blockers.length > 0 ? 1 : 0;
  } catch (err) {
    console.error('[Reconcile Error]', err.message);
    process.exitCode = 1;
  } finally {
    await disconnectDB();
  }
}

if (require.main === module) {
  run();
}

module.exports = {
  AUTHORITATIVE_DEMO_ACCOUNTS,
  APPROVED_CUSTOM_ACCOUNTS,
  DEFAULT_BACKUP_DIR,
  SAFE_USER_PROJECTION,
  parseCliFlags,
  validateNewUserPassword,
  verifyTransactionSupport,
  generateBackupFilePath,
  defaultWriteBackupFile,
  validateNewUserDocumentSchema,
  buildMigrationPlan,
  executeReconciliation,
  formatReconciliationReport
};
