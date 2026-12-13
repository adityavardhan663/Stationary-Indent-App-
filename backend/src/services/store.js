const bcrypt = require('bcryptjs');
const { isConnected } = require('../config/db');
const User = require('../models/User');
const Item = require('../models/Item');

// In-memory collections used when MongoDB Atlas is not yet connected
const mem = {
  users: [],
  items: [],
  indents: [],
  stockTransactions: [],
  auditLogs: [],
  notifications: []
};

const initialUsers = [
  {
    _id: 'u001',
    staffId: 'EMP001',
    name: 'Dr. Ramesh Sharma',
    department: '',
    departments: [],
    role: 'admin',
    available: true,
    mustChangePassword: false,
    email: 'admin@college.edu',
    phone: '+91 9876543201',
    devices: [{ deviceId: 'dev-admin-pc', label: 'Admin Workstation', approved: true, registeredAt: new Date() }],
    active: true
  },
  {
    _id: 'u002',
    staffId: 'SK001',
    name: 'Rajesh Kumar',
    department: '',
    departments: [],
    role: 'storekeeper',
    available: true,
    mustChangePassword: false,
    email: 'stores@college.edu',
    phone: '+91 9876543202',
    devices: [{ deviceId: 'dev-store-tab', label: 'Counter Tablet', approved: true, registeredAt: new Date() }],
    active: true
  },
  {
    _id: 'u006',
    staffId: 'AO01',
    name: 'AO Officer',
    department: '',
    departments: [],
    role: 'ao',
    available: true,
    mustChangePassword: false,
    email: 'ao@college.edu',
    phone: '+91 9876543204',
    devices: [{ deviceId: 'dev-ao-pc', label: 'AO Workstation', approved: true, registeredAt: new Date() }],
    active: true
  },
  {
    _id: 'u003',
    staffId: 'HOD01',
    name: 'Dr. Ananya Rao',
    department: 'CSE',
    departments: ['CSE'],
    role: 'hod',
    available: true,
    mustChangePassword: false,
    email: 'hod.cse@college.edu',
    phone: '+91 9876543203',
    devices: [{ deviceId: 'dev-hod-phone', label: 'Pixel 8', approved: true, registeredAt: new Date() }],
    active: true
  },
  {
    _id: 'u007',
    staffId: 'HOD02',
    name: 'Dr. Vikram Menon',
    department: 'ECE',
    departments: ['ECE'],
    role: 'hod',
    available: true,
    mustChangePassword: false,
    email: 'hod.ece@college.edu',
    phone: '+91 9876543205',
    devices: [{ deviceId: 'dev-hod-ece', label: 'Pixel 9', approved: true, registeredAt: new Date() }],
    active: true
  },
  {
    _id: 'u009',
    staffId: 'F1234',
    name: 'Aditya Vardhan',
    department: 'MECH',
    departments: ['MECH'],
    role: 'hod',
    available: true,
    mustChangePassword: false,
    email: 'hod.mech@college.edu',
    phone: '+91 9876543207',
    devices: [{ deviceId: 'dev-hod-mech', label: 'Office Phone', approved: true, registeredAt: new Date() }],
    active: true
  },
  {
    _id: 'u004',
    staffId: 'FAC101',
    name: 'Prof. Aditya Verma',
    department: 'CSE',
    departments: ['CSE', 'AIDS'],
    role: 'faculty',
    available: true,
    mustChangePassword: false,
    email: 'aditya.v@college.edu',
    phone: '+91 9876543210',
    devices: [{ deviceId: 'dev-phone-aditya', label: 'OnePlus 11', approved: true, registeredAt: new Date() }],
    active: true
  },
  {
    _id: 'u005',
    staffId: 'FAC102',
    name: 'Dr. Meera Patel',
    department: 'MECH',
    departments: ['MECH'],
    role: 'faculty',
    available: true,
    mustChangePassword: false,
    email: 'meera.p@college.edu',
    phone: '+91 9876543220',
    devices: [{ deviceId: 'dev-phone-meera', label: 'Samsung S22', approved: true, registeredAt: new Date() }],
    active: true
  },
  {
    _id: 'u008',
    staffId: 'STF101',
    name: 'Suresh Nair',
    department: 'Accounting',
    departments: ['Accounting'],
    role: 'staff',
    available: true,
    mustChangePassword: false,
    email: 'suresh.n@college.edu',
    phone: '+91 9876543206',
    devices: [{ deviceId: 'dev-phone-suresh', label: 'Redmi Note 13', approved: true, registeredAt: new Date() }],
    active: true
  }
];

const initialItems = [
  {
    _id: 'i001',
    name: 'A4 Copier Paper 75GSM',
    code: 'PAP-A4-75',
    category: 'Paper',
    unit: 'ream',
    stock: 85,
    reorderLevel: 20,
    maxPerIndent: 5,
    active: true
  },
  {
    _id: 'i002',
    name: 'Blue Ballpoint Pen (Box of 20)',
    code: 'PEN-BLU-20',
    category: 'Writing',
    unit: 'box',
    stock: 35,
    reorderLevel: 10,
    maxPerIndent: 3,
    active: true
  },
  {
    _id: 'i003',
    name: 'Black Gel Pen (Box of 10)',
    code: 'PEN-BLK-10',
    category: 'Writing',
    unit: 'box',
    stock: 18,
    reorderLevel: 10,
    maxPerIndent: 2,
    active: true
  },
  {
    _id: 'i004',
    name: 'Red Marking Pen (Box of 10)',
    code: 'PEN-RED-10',
    category: 'Writing',
    unit: 'box',
    stock: 6,
    reorderLevel: 10,
    maxPerIndent: 2,
    active: true
  },
  {
    _id: 'i005',
    name: 'Box File (Spring Type)',
    code: 'FIL-BOX-01',
    category: 'Filing',
    unit: 'piece',
    stock: 45,
    reorderLevel: 15,
    maxPerIndent: 10,
    active: true
  },
  {
    _id: 'i006',
    name: 'Whiteboard Marker Set (4 Colors)',
    code: 'MRK-WB-SET',
    category: 'Writing',
    unit: 'set',
    stock: 8,
    reorderLevel: 15,
    maxPerIndent: 4,
    active: true
  },
  {
    _id: 'i007',
    name: 'Heavy Duty Stapler',
    code: 'STP-HD-01',
    category: 'Office Supplies',
    unit: 'piece',
    stock: 12,
    reorderLevel: 5,
    maxPerIndent: 2,
    active: true
  },
  {
    _id: 'i008',
    name: 'Stapler Pins 24/6 (Pack of 10 boxes)',
    code: 'PIN-STP-24',
    category: 'Office Supplies',
    unit: 'packet',
    stock: 60,
    reorderLevel: 15,
    maxPerIndent: 5,
    active: true
  },
  {
    _id: 'i009',
    name: 'Post-it Sticky Notes (Yellow 3x3)',
    code: 'NOT-STK-YEL',
    category: 'Paper',
    unit: 'pad',
    stock: 25,
    reorderLevel: 10,
    maxPerIndent: 5,
    active: true
  },
  {
    _id: 'i010',
    name: 'Correction Tape (5mm x 6m)',
    code: 'COR-TAP-01',
    category: 'Office Supplies',
    unit: 'piece',
    stock: 4,
    reorderLevel: 10,
    maxPerIndent: 3,
    active: true
  }
];

// Initialize development in-memory store synchronously
function initMemoryStore() {
  const defaultPasswordHash = bcrypt.hashSync('Password@123', 10);

  mem.users = initialUsers.map(u => ({
    ...u,
    tokenVersion: 0,
    passwordHash: defaultPasswordHash,
    createdAt: new Date(),
    updatedAt: new Date()
  }));

  mem.items = initialItems.map(i => ({
    ...i,
    createdAt: new Date(),
    updatedAt: new Date()
  }));

  mem.indents = [
    {
      _id: 'ind001',
      indentNo: 'IND-2026-000101',
      requester: 'u004', // Prof. Aditya
      department: 'CSE',
      items: [
        { item: 'i001', nameSnapshot: 'A4 Copier Paper 75GSM', unit: 'ream', qtyRequested: 2, qtyIssued: 0 },
        { item: 'i006', nameSnapshot: 'Whiteboard Marker Set (4 Colors)', unit: 'set', qtyRequested: 1, qtyIssued: 0 }
      ],
      status: 'REQUESTED',
      confirmation: {
        method: 'biometric',
        at: new Date(Date.now() - 3600000 * 2),
        deviceId: 'dev-phone-aditya'
      },
      remarks: 'For mid-term exam review sessions',
      createdAt: new Date(Date.now() - 3600000 * 2),
      updatedAt: new Date(Date.now() - 3600000 * 2)
    },
    {
      _id: 'ind002',
      indentNo: 'IND-2026-000100',
      requester: 'u005', // Dr. Meera
      department: 'MECH',
      items: [
        { item: 'i002', nameSnapshot: 'Blue Ballpoint Pen (Box of 20)', unit: 'box', qtyRequested: 1, qtyIssued: 1 },
        { item: 'i005', nameSnapshot: 'Box File (Spring Type)', unit: 'piece', qtyRequested: 4, qtyIssued: 4 }
      ],
      status: 'ISSUED',
      confirmation: {
        method: 'biometric',
        at: new Date(Date.now() - 86400000),
        deviceId: 'dev-phone-meera'
      },
      issuedBy: 'u002',
      issuedAt: new Date(Date.now() - 86400000 + 1800000),
      remarks: 'Lab record filing',
      createdAt: new Date(Date.now() - 86400000),
      updatedAt: new Date(Date.now() - 86400000 + 1800000)
    }
  ];

  mem.stockTransactions = [
    {
      _id: 'st001',
      item: 'i001',
      change: 85,
      type: 'STOCK_IN',
      reference: 'Opening Inventory Verification',
      balanceAfter: 85,
      by: 'u002',
      at: new Date(Date.now() - 86400000 * 7)
    },
    {
      _id: 'st002',
      item: 'i002',
      change: -1,
      type: 'ISSUE',
      reference: 'IND-2026-000100',
      balanceAfter: 35,
      by: 'u002',
      at: new Date(Date.now() - 86400000 + 1800000)
    }
  ];

  mem.auditLogs = [
    {
      _id: 'a001',
      actor: 'u001',
      action: 'SYSTEM_BOOTSTRAP',
      details: { message: 'Database initialized with demo stationery catalog and role accounts' },
      ip: '127.0.0.1',
      userAgent: 'Stationery-Indent-App/1.0',
      at: new Date()
    }
  ];

  mem.notifications = [];
}

// Populate development in-memory store immediately on module load
initMemoryStore();

function sameStringArray(a, b) {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  return arrA.length === arrB.length && arrA.every((v, i) => v === arrB[i]);
}

function findSeedUserMismatches(existing, expected) {
  const mismatches = [];
  const existingDept = existing.department ?? '';
  const expectedDept = expected.department ?? '';
  const existingDepts = Array.isArray(existing.departments) ? existing.departments : [];
  const expectedDepts = Array.isArray(expected.departments) ? expected.departments : [];

  if (existing.role !== expected.role) {
    mismatches.push({ field: 'role', current: existing.role, expected: expected.role });
  }
  if (existingDept !== expectedDept) {
    mismatches.push({ field: 'department', current: existingDept, expected: expectedDept });
  }
  if (!sameStringArray(existingDepts, expectedDepts)) {
    mismatches.push({ field: 'departments', current: [...existingDepts], expected: [...expectedDepts] });
  }
  return mismatches;
}

// Idempotent seeding for MongoDB Atlas / local MongoDB (never overwrites existing records)
async function seedDatabase(options = {}) {
  const UserModel = options.UserModel || User;
  const ItemModel = options.ItemModel || Item;
  const checkConnected = options.checkConnected || isConnected;

  if (!checkConnected()) {
    throw new Error('Cannot seed database: MongoDB is not connected.');
  }

  const defaultPasswordHash = await bcrypt.hash('Password@123', 10);

  let usersCreated = 0;
  let usersSkipped = 0;
  let usersMatched = 0;
  let usersMismatched = 0;
  const mismatches = [];

  for (const userDef of initialUsers) {
    const existing = await UserModel.findOne({ staffId: userDef.staffId });
    if (!existing) {
      const { _id, ...userData } = userDef;
      await UserModel.create({
        ...userData,
        passwordHash: defaultPasswordHash
      });
      usersCreated++;
      console.log(`[Seed] Created demo user: ${userDef.staffId} (${userDef.role})`);
    } else {
      usersSkipped++;
      const fieldDiffs = findSeedUserMismatches(existing, userDef);
      if (fieldDiffs.length === 0) {
        usersMatched++;
        console.log(`[Seed] Existing user ${userDef.staffId} matches authoritative assignment.`);
      } else {
        usersMismatched++;
        mismatches.push({ staffId: userDef.staffId, diffs: fieldDiffs });
        const summary = fieldDiffs.map(d => d.field).join(', ');
        console.warn(`[Seed Mismatch] Existing user ${userDef.staffId} differs on [${summary}]; leaving database record unchanged.`);
      }
    }
  }

  let itemsCreated = 0;
  let itemsSkipped = 0;

  for (const itemDef of initialItems) {
    const existing = await ItemModel.findOne({ code: itemDef.code });
    if (!existing) {
      const { _id, ...itemData } = itemDef;
      await ItemModel.create(itemData);
      itemsCreated++;
      console.log(`[Seed] Created stationery item: ${itemDef.code} - ${itemDef.name}`);
    } else {
      itemsSkipped++;
      console.log(`[Seed] Stationery item ${itemDef.code} already exists, skipping.`);
    }
  }

  return {
    usersCreated,
    usersSkipped,
    usersMatched,
    usersMismatched,
    mismatches,
    itemsCreated,
    itemsSkipped
  };
}

module.exports = {
  mem,
  initialUsers,
  findSeedUserMismatches,
  initMemoryStore,
  seedDatabase,
  initSeed: seedDatabase
};
