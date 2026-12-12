export const DEFAULT_ACADEMIC_UNITS = [
  'CSE',
  'AIDS',
  'AIML',
  'BioTech',
  'MECH',
  'CCE',
  'ECE',
  'VLSI',
  'CSBS'
];

export const DEFAULT_NON_ACADEMIC_UNITS = [
  'Library',
  'Accounting',
  'Admin Office'
];

export const ROLE_OPTIONS = [
  { value: 'faculty', label: 'Faculty' },
  { value: 'staff', label: 'Staff' },
  { value: 'hod', label: 'HOD' },
  { value: 'ao', label: 'AO' },
  { value: 'storekeeper', label: 'Storekeeper' },
  { value: 'admin', label: 'Admin' }
];

export const NO_DEPARTMENT_ROLES = ['ao', 'storekeeper', 'admin'];

export function roleRequiresDepartment(role) {
  if (NO_DEPARTMENT_ROLES.includes(role)) return 'none';
  if (role === 'hod') return 'single-academic';
  if (role === 'faculty' || role === 'staff') return 'multi-any';
  return 'none';
}

function dedupeValidUnits(list, allowedUnits) {
  const validSet = new Set(allowedUnits);
  const out = [];
  for (const unit of list) {
    if (!validSet.has(unit)) {
      return { error: `Invalid department '${unit}'.` };
    }
    if (!out.includes(unit)) {
      out.push(unit);
    }
  }
  return { units: out };
}

export function buildCreateUserPayload(form, unitCatalog = {}) {
  const academicUnits = Array.isArray(unitCatalog.academic) && unitCatalog.academic.length > 0
    ? unitCatalog.academic
    : DEFAULT_ACADEMIC_UNITS;
  const nonAcademicUnits = Array.isArray(unitCatalog.nonAcademic) && unitCatalog.nonAcademic.length > 0
    ? unitCatalog.nonAcademic
    : DEFAULT_NON_ACADEMIC_UNITS;
  const allUnits = [...academicUnits, ...nonAcademicUnits];

  const staffId = typeof form?.staffId === 'string' ? form.staffId.trim().toUpperCase() : '';
  const name = typeof form?.name === 'string' ? form.name.trim() : '';
  const role = form?.role;

  if (!staffId) return { error: 'Staff ID is required.' };
  if (!name) return { error: 'Full Name is required.' };
  if (!ROLE_OPTIONS.some(r => r.value === role)) {
    return { error: 'Invalid role selected.' };
  }

  const payload = {
    staffId,
    name,
    role
  };

  if (typeof form?.email === 'string' && form.email.trim()) {
    payload.email = form.email.trim();
  }
  if (typeof form?.phone === 'string' && form.phone.trim()) {
    payload.phone = form.phone.trim();
  }

  const deptMode = roleRequiresDepartment(role);

  if (deptMode === 'none') {
    // AO, Storekeeper, and Admin do not use departments; omit department fields completely
    return { payload };
  }

  if (deptMode === 'single-academic') {
    const dept = form?.department;
    if (!dept || !academicUnits.includes(dept)) {
      return { error: 'HOD requires a single valid academic department.' };
    }
    payload.department = dept;
    return { payload };
  }

  // multi-any: faculty / staff
  const rawDepts = Array.isArray(form?.departments) && form.departments.length > 0
    ? form.departments
    : (typeof form?.department === 'string' && form.department ? [form.department] : []);

  if (rawDepts.length === 0) {
    return { error: 'Faculty and staff require at least one department.' };
  }

  const dedupedRes = dedupeValidUnits(rawDepts, allUnits);
  if (dedupedRes.error) {
    return { error: dedupedRes.error };
  }

  payload.departments = dedupedRes.units;
  return { payload };
}

function getOriginalDepartmentsArray(user) {
  if (Array.isArray(user?.departments) && user.departments.length > 0) {
    return user.departments;
  }
  return user?.department ? [user.department] : [];
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function getInitialCreateUserForm(unitCatalog = {}, overrides = {}) {
  const academicUnits = Array.isArray(unitCatalog.academic) && unitCatalog.academic.length > 0
    ? unitCatalog.academic
    : DEFAULT_ACADEMIC_UNITS;
  const defaultDept = academicUnits[0] || 'CSE';
  return {
    staffId: '',
    name: '',
    role: 'faculty',
    department: defaultDept,
    departments: [defaultDept],
    email: '',
    phone: '',
    ...overrides
  };
}

export function toEditUserForm(user) {
  const departments = getOriginalDepartmentsArray(user);
  return {
    staffId: user?.staffId || '',
    name: user?.name || '',
    role: user?.role || 'faculty',
    department: user?.department || departments[0] || '',
    departments,
    email: user?.email || '',
    phone: user?.phone || '',
    active: user?.active !== false
  };
}

export function buildEditUserPayload(originalUser, form, unitCatalog = {}) {
  const academicUnits = Array.isArray(unitCatalog.academic) && unitCatalog.academic.length > 0
    ? unitCatalog.academic
    : DEFAULT_ACADEMIC_UNITS;
  const nonAcademicUnits = Array.isArray(unitCatalog.nonAcademic) && unitCatalog.nonAcademic.length > 0
    ? unitCatalog.nonAcademic
    : DEFAULT_NON_ACADEMIC_UNITS;
  const allUnits = [...academicUnits, ...nonAcademicUnits];

  const payload = {};

  const nextName = typeof form?.name === 'string' ? form.name.trim() : '';
  if (!nextName) return { error: 'Full Name is required.' };
  if (nextName !== (originalUser?.name || '')) {
    payload.name = nextName;
  }

  const nextEmail = typeof form?.email === 'string' ? form.email.trim() : '';
  if (nextEmail !== (originalUser?.email || '')) {
    payload.email = nextEmail;
  }

  const nextPhone = typeof form?.phone === 'string' ? form.phone.trim() : '';
  if (nextPhone !== (originalUser?.phone || '')) {
    payload.phone = nextPhone;
  }

  if (typeof form?.active === 'boolean' && form.active !== Boolean(originalUser?.active)) {
    payload.active = form.active;
  }

  const nextRole = form?.role;
  if (!ROLE_OPTIONS.some(r => r.value === nextRole)) {
    return { error: 'Invalid role selected.' };
  }

  const roleChanged = nextRole !== originalUser?.role;
  if (roleChanged) {
    payload.role = nextRole;
  }

  const deptMode = roleRequiresDepartment(nextRole);

  if (deptMode === 'single-academic') {
    const nextDept = form?.department || '';
    const deptChanged = nextDept !== (originalUser?.department || '');
    if (roleChanged || deptChanged) {
      if (!nextDept || !academicUnits.includes(nextDept)) {
        return { error: 'HOD requires a single valid academic department.' };
      }
      payload.department = nextDept;
    }
  } else if (deptMode === 'multi-any') {
    const origDepts = getOriginalDepartmentsArray(originalUser);
    const rawNextDepts = Array.isArray(form?.departments) ? form.departments : [];
    const deptsChanged = !arraysEqual(rawNextDepts, origDepts);

    if (roleChanged || deptsChanged) {
      if (rawNextDepts.length === 0) {
        return { error: 'Faculty and staff require at least one department.' };
      }
      const dedupedRes = dedupeValidUnits(rawNextDepts, allUnits);
      if (dedupedRes.error) {
        return { error: dedupedRes.error };
      }
      payload.departments = dedupedRes.units;
    }
  }
  // If deptMode === 'none', omit department/departments so backend clears them when role changed and avoids sending invalid values.

  return { payload };
}

export function computeHodCoverage(usersList = [], academicUnits = DEFAULT_ACADEMIC_UNITS) {
  const rows = academicUnits.map(department => {
    const hods = (Array.isArray(usersList) ? usersList : []).filter(
      u => u && u.role === 'hod' && u.active !== false && u.department === department
    );

    if (hods.length === 0) {
      return {
        department,
        status: 'missing',
        hods: [],
        primaryHod: null
      };
    }

    const primaryHod = hods[0];
    if (hods.length > 1) {
      return {
        department,
        status: 'duplicate',
        hods,
        primaryHod
      };
    }

    return {
      department,
      status: primaryHod.available === false ? 'unavailable' : 'covered',
      hods,
      primaryHod
    };
  });

  const missingDepartments = rows.filter(r => r.status === 'missing').map(r => r.department);
  const coveredCount = rows.filter(r => r.status !== 'missing').length;

  return {
    rows,
    coveredCount,
    totalCount: academicUnits.length,
    missingDepartments
  };
}

export function formatUserDepartments(user) {
  if (!user) return '';
  if (NO_DEPARTMENT_ROLES.includes(user.role)) {
    return user.department ? user.department : 'Global (No Unit)';
  }
  if (Array.isArray(user.departments) && user.departments.length > 0) {
    return user.departments.join(', ');
  }
  return user.department || 'No Department';
}
