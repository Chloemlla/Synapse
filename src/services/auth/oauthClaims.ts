import type { User } from "../../utils/userStorage";

export function buildOAuthIdentityClaims(user: Pick<User, "role">): Record<string, unknown> {
  const isAdmin = user.role === "admin" || user.role === "superadmin";
  const isTrusted = user.role === "trusted";

  return {
    role: user.role,
    roles: [user.role],
    isAdmin,
    is_admin: isAdmin,
    admin: isAdmin,
    synapseAdmin: isAdmin,
    synapse_admin: isAdmin,
    isTrusted,
    is_trusted: isTrusted,
    synapseTrusted: isTrusted,
    synapse_trusted: isTrusted,
  };
}
