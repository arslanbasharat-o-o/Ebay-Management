"use client";

import * as React from "react";
import { Navbar } from "./Navbar";
import { Sidebar } from "./Sidebar";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

interface AppShellProps {
  children: React.ReactNode;
  userRole?: string;
  userEmail?: string;
  assignedAccountsCount?: number;
  onLogout?: () => void;
}

export function AppShell({
  children,
  userRole,
  userEmail,
  assignedAccountsCount,
  onLogout,
}: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar
        userRole={userRole}
        userEmail={userEmail}
        assignedAccountsCount={assignedAccountsCount}
        onLogout={onLogout}
        onOpenMenu={() => setMobileNavOpen(true)}
      />
      <div className="flex min-h-0 flex-1">
        <div className="hidden shrink-0 md:block">
          <Sidebar />
        </div>
        <main className="min-w-0 flex-1 p-4 sm:p-6">{children}</main>
      </div>
      <Dialog open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <DialogContent className="left-0 top-0 h-dvh w-[min(18rem,calc(100vw-2.5rem))] max-w-none translate-x-0 translate-y-0 gap-0 overflow-y-auto rounded-none border-r p-0 sm:rounded-none">
          <DialogTitle className="sr-only">Primary navigation</DialogTitle>
          <Sidebar onNavigate={() => setMobileNavOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
