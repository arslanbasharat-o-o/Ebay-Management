"use client";

import * as React from "react";
import { normalizeUserRoles, type Role } from "@/lib/rbac/roles";
import type { Permission } from "@/lib/rbac/roles";
import { hasFullAccessRole, hasPermission, hasRole, resolvePermissions } from "@/lib/rbac/permissions";

export interface UserAuthorization {
  role: Role;
  roles: readonly Role[];
  permissions: readonly Permission[];
  userName?: string;
  userEmail?: string;
}

const RoleContext = React.createContext<UserAuthorization | undefined>(undefined);

export function RoleProvider({
  role,
  roles,
  permissions,
  userName,
  userEmail,
  children,
}: {
  role: Role;
  roles?: readonly Role[];
  permissions?: readonly Permission[];
  userName?: string;
  userEmail?: string;
  children: React.ReactNode;
}) {
  const effectiveRoles = React.useMemo(
    () => normalizeUserRoles(role, roles),
    [role, roles]
  );
  return (
    <RoleContext.Provider
      value={{
        role: effectiveRoles[0] ?? role,
        roles: effectiveRoles,
        permissions: permissions ?? resolvePermissions(effectiveRoles),
        userName,
        userEmail,
      }}
    >
      {children}
    </RoleContext.Provider>
  );
}

export function useUserRole() {
  return React.useContext(RoleContext)?.role;
}

export function useHasRole(role: Role) {
  const authorization = React.useContext(RoleContext);
  return authorization ? hasRole(authorization, role) : false;
}

export function useHasFullAccessRole() {
  const authorization = React.useContext(RoleContext);
  return authorization ? hasFullAccessRole(authorization) : false;
}

export function useUserAuthorization() {
  return React.useContext(RoleContext);
}

export function useCurrentUser() {
  const auth = React.useContext(RoleContext);
  return {
    role: auth?.role,
    roles: auth?.roles ?? (auth?.role ? [auth.role] : []),
    userName: auth?.userName,
    userEmail: auth?.userEmail,
  };
}

export function useUserPermission(permission: Permission) {
  const authorization = React.useContext(RoleContext);
  return authorization ? hasPermission(authorization, permission) : false;
}
