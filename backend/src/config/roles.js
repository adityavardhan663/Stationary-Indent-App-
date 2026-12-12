const ROLES = ['faculty', 'staff', 'hod', 'ao', 'storekeeper', 'admin'];

function isValidRole(role) {
  return typeof role === 'string' && ROLES.includes(role);
}

module.exports = {
  ROLES,
  isValidRole
};
