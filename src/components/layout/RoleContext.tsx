"use client";

import * as React from "react";
import type { Role } from "@/lib/rbac/roles";

const RoleContext = React.createContext<Role | undefined>(undefined);

export function RoleProvider({
  role,
  children,
}: {
  role: Role;
  children: React.ReactNode;
}) {
  return <RoleContext.Provider value={role}>{children}</RoleContext.Provider>;
}

export function useUserRole() {
  return React.useContext(RoleContext);
}
