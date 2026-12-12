export const ACADEMIC = ['CSE', 'AIDS', 'AIML', 'BioTech', 'MECH', 'CCE', 'ECE', 'VLSI', 'CSBS'];

export const NON_ACADEMIC = ['Library', 'Accounting', 'Admin Office'];

export const ALL_UNITS = [...ACADEMIC, ...NON_ACADEMIC];

function isRawId(str) {
  return (
    /^[0-9a-fA-F]{24}$/.test(str) ||
    /^u\d+$/.test(str) ||
    /^[0-9a-fA-F-]{36}$/.test(str)
  );
}

/**
 * Formats a user/person display name with branch ONLY for HODs:
 * - HOD: "Name · HOD, CSE" (or "Name · HOD" if no branch)
 * - Everyone else (faculty, staff, ao, storekeeper, admin): just the name
 */
export function formatPersonWithBranch(user, fallback = 'Staff') {
  if (!user) return fallback;

  if (typeof user === 'string') {
    return isRawId(user) ? fallback : user;
  }

  if (typeof user !== 'object') return fallback;

  const rawName = user.name || (user.staffId ? String(user.staffId) : fallback);
  const role = (user.role || '').toLowerCase();

  if (role === 'hod') {
    const branch =
      user.department ||
      (Array.isArray(user.departments) && user.departments.length > 0 ? user.departments[0] : '');
    return branch ? `${rawName} · HOD, ${branch}` : `${rawName} · HOD`;
  }

  return rawName;
}
