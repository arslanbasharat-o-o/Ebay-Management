"use client";

import * as React from "react";
import { Navbar } from "./Navbar";
import { Sidebar } from "./Sidebar";
import { useUserRole } from "./RoleContext";
import { SidebarContext, SidebarProvider, useSidebar } from "./SidebarContext";
import { ROLES, type Role } from "@/lib/rbac/roles";
import { cn } from "@/lib/utils";

interface AppShellProps {
  children: React.ReactNode;
  userRole?: string;
  userEmail?: string;
  assignedAccountsCount?: number;
  onLogout?: () => void;
}

function AppShellInner({
  children,
  userRole,
  userEmail,
  assignedAccountsCount,
  onLogout,
}: AppShellProps) {
  const contextRole = useUserRole();
  const propRole = Object.values(ROLES).includes(userRole as Role) ? (userRole as Role) : undefined;
  const effectiveRole: Role | undefined = contextRole ?? propRole;
  const { isCollapsed } = useSidebar();

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Navbar
        userRole={userRole}
        userEmail={userEmail}
        assignedAccountsCount={assignedAccountsCount}
        onLogout={onLogout}
      />
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "sticky top-14 block h-[calc(100dvh-3.5rem)] shrink-0 transition-[width] duration-200 ease-in-out",
            isCollapsed ? "w-16" : "w-64"
          )}
        >
          <Sidebar role={effectiveRole} />
        </div>
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
          <div className="page-enter min-w-0">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function AppShell(props: AppShellProps) {
  const existingSidebar = React.useContext(SidebarContext);

  if (!existingSidebar) {
    return (
      <SidebarProvider defaultCollapsed lockedCollapsed>
        <AppShellInner {...props} />
      </SidebarProvider>
    );
  }

  return <AppShellInner {...props} />;
}
