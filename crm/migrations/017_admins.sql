-- Roles: Ben, David and Max are admins; everyone else with an @ecolens.io account is a member.
-- Roles are changed in Settings → Users from here on (ADMIN_EMAILS only seeds the role on first sign-in).
UPDATE users SET role = 'admin'
WHERE lower(email) IN ('ben@ecolens.io', 'david@ecolens.io', 'max@ecolens.io')
   OR (lower(email) LIKE '%@ecolens.io' AND lower(name) IN ('ben bassett', 'david gersten', 'max robbins'));
UPDATE users SET role = 'member'
WHERE role = 'admin'
  AND lower(email) NOT IN ('ben@ecolens.io', 'david@ecolens.io', 'max@ecolens.io')
  AND lower(name) NOT IN ('ben bassett', 'david gersten', 'max robbins');
