function getUserRole(user) {
  if (user?.isSuperAdmin === true) return 'superadmin';
  if (user?.isAdmin === true) return 'admin';
  return 'client';
}

module.exports = { getUserRole };
