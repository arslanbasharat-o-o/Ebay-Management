"use client";

import * as React from "react";
import { Navbar } from "./Navbar";
import { Sidebar } from "./Sidebar";
import { useUserAuthorization } from "./RoleContext";
import { SidebarContext, SidebarProvider } from "./SidebarContext";
import { ROLES, type Role } from "@/lib/rbac/roles";
import type { Permission } from "@/lib/rbac/roles";
import { PageTransition } from "@/components/ui/page-transition";

interface AppShellProps {
  children: React.ReactNode;
  userRole?: string;
  userEmail?: string;
  userName?: string;
  userPermissions?: readonly Permission[];
  assignedAccountsCount?: number;
  onLogout?: () => void;
}

function AppShellInner({
  children,
  userRole,
  userEmail,
  userName,
  userPermissions,
  assignedAccountsCount,
  onLogout,
}: AppShellProps) {
  const auth = useUserAuthorization();
  const contextRole = auth?.role;
  const propRole = Object.values(ROLES).includes(userRole as Role) ? (userRole as Role) : undefined;
  const effectiveRole: Role | undefined = contextRole ?? propRole;
  const effectiveEmail = userEmail ?? auth?.userEmail;
  const effectiveName = userName ?? auth?.userName;
  const effectivePermissions = userPermissions ?? auth?.permissions;

  return (
    <div className="operations-shell flex min-h-screen flex-col bg-background">
      <Navbar
        userRole={effectiveRole ?? userRole}
        userEmail={effectiveEmail}
        userName={effectiveName}
        userPermissions={effectivePermissions}
        assignedAccountsCount={assignedAccountsCount}
        onLogout={onLogout}
      />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar role={effectiveRole} permissions={effectivePermissions} />
        <main className="min-w-0 flex-1 px-3 py-4 sm:px-5 sm:py-6 lg:px-7 lg:py-7">
          <PageTransition className="min-w-0">{children}</PageTransition>
        </main>
      </div>
    </div>
  );
}

export function AppShell(props: AppShellProps) {
  const existingSidebar = React.useContext(SidebarContext);

  if (!existingSidebar) {
    return (
      <SidebarProvider defaultCollapsed>
        <AppShellInner {...props} />
      </SidebarProvider>
    );
  }

  return <AppShellInner {...props} />;
}
