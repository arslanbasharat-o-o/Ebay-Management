"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Navbar } from "./Navbar";
import { CriticalAlertDrop } from "./CriticalAlertDrop";
import { Sidebar } from "./Sidebar";
import { useUserAuthorization, RoleProvider } from "./RoleContext";
import { SidebarContext, SidebarProvider } from "./SidebarContext";
import { ROLES, type Role } from "@/lib/rbac/roles";
import type { Permission } from "@/lib/rbac/roles";
import { PageTransition } from "@/components/ui/page-transition";

interface AppShellProps {
  children: React.ReactNode;
  userRole?: string;
  userRoles?: readonly Role[];
  userEmail?: string;
  userName?: string;
  userPermissions?: readonly Permission[];
  assignedAccountsCount?: number;
  onLogout?: () => void;
}

let lastPageView: { path: string; at: number } | null = null;

function AppShellInner({
  children,
  userRole,
  userRoles,
  userEmail,
  userName,
  userPermissions,
  assignedAccountsCount,
  onLogout,
}: AppShellProps) {
  const auth = useUserAuthorization();
  const pathname = usePathname();
  const lastLoggedPath = React.useRef<string | null>(null);
  const contextRole = auth?.role;
  const propRole = Object.values(ROLES).includes(userRole as Role) ? (userRole as Role) : undefined;
  const effectiveRole: Role | undefined = contextRole ?? propRole;
  const effectiveRoles = auth?.roles ?? userRoles ?? (effectiveRole ? [effectiveRole] : undefined);
  const effectiveEmail = userEmail ?? auth?.userEmail;
  const effectiveName = userName ?? auth?.userName;
  const effectivePermissions = userPermissions ?? auth?.permissions;

  React.useEffect(() => {
    if (!pathname || lastLoggedPath.current === pathname) return;
    const now = Date.now();
    if (lastPageView?.path === pathname && now - lastPageView.at < 1500) {
      lastLoggedPath.current = pathname;
      return;
    }
    lastLoggedPath.current = pathname;
    lastPageView = { path: pathname, at: now };
    void fetch("/api/activity/page-view", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pathname }),
    }).catch(() => {});
  }, [pathname]);

  return (
    <div className="operations-shell flex min-h-screen flex-col bg-background">
      <Navbar
        userRole={effectiveRole ?? userRole}
        userRoles={effectiveRoles}
        userEmail={effectiveEmail}
        userName={effectiveName}
        userPermissions={effectivePermissions}
        assignedAccountsCount={assignedAccountsCount}
        onLogout={onLogout}
      />
      <CriticalAlertDrop />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar role={effectiveRole} permissions={effectivePermissions} />
        <main className="min-w-0 flex-1 px-3 py-3.5 sm:px-5 sm:py-5 lg:px-6 lg:py-6">
          <PageTransition className="min-w-0">{children}</PageTransition>
        </main>
      </div>
    </div>
  );
}

export function AppShell(props: AppShellProps) {
  const existingSidebar = React.useContext(SidebarContext);
  const existingAuth = useUserAuthorization();

  let content = <AppShellInner {...props} />;

  if (!existingSidebar) {
    content = <SidebarProvider defaultCollapsed>{content}</SidebarProvider>;
  }

  if (!existingAuth && props.userRole && Object.values(ROLES).includes(props.userRole as Role)) {
    content = (
      <RoleProvider
        role={props.userRole as Role}
        roles={props.userRoles}
        permissions={props.userPermissions}
        userName={props.userName}
        userEmail={props.userEmail}
      >
        {content}
      </RoleProvider>
    );
  }

  return content;
}
