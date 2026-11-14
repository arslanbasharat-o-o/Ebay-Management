"use client";

import * as React from "react";
import type { Role } from "@/lib/rbac/roles";
import type { Permission } from "@/lib/rbac/roles";
import { hasPermission, resolvePermissions } from "@/lib/rbac/permissions";

export interface UserAuthorization {
  role: Role;
  permissions: readonly Permission[];
}

const RoleContext = React.createContext<UserAuthorization | undefined>(undefined);

export function RoleProvider({
  role,
  permissions,
  children,
}: {
  role: Role;
  permissions?: readonly Permission[];
  children: React.ReactNode;
}) {
  return <RoleContext.Provider value={{ role, permissions: permissions ?? resolvePermissions(role) }}>{children}</RoleContext.Provider>;
}

export function useUserRole() {
  return React.useContext(RoleContext)?.role;
}

export function useUserAuthorization() {
  return React.useContext(RoleContext);
}

export function useUserPermission(permission: Permission) {
  const authorization = React.useContext(RoleContext);
  return authorization ? hasPermission(authorization, permission) : false;
}
