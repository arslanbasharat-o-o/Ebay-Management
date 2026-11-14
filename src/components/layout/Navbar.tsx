"use client";

import * as React from "react";
import Link from "next/link";
import { Bell, LogOut, Menu, Search, Shield } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GlobalSearchModal } from "@/components/search/GlobalSearchModal";

interface NavbarProps {
  userRole?: string;
  userEmail?: string;
  assignedAccountsCount?: number;
  onLogout?: () => void | Promise<void>;
  onOpenMenu?: () => void;
}

export function Navbar({
  userRole,
  userEmail,
  assignedAccountsCount,
  onLogout,
  onOpenMenu,
}: NavbarProps) {
  const [searchOpen, setSearchOpen] = React.useState(false);

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleLogout = async () => {
    if (onLogout) {
      await onLogout();
      return;
    }

    try {
      const { authClient } = await import("@/lib/auth/auth-client");
      await authClient.signOut();
    } catch (error) {
      console.warn("Logout error:", error);
    }
    window.location.href = "/login";
  };

  return (
    <header className="sticky top-0 z-40 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="flex h-14 items-center gap-2 px-3 sm:gap-4 sm:px-5">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="shrink-0 md:hidden"
          aria-label="Open navigation"
          onClick={onOpenMenu}
        >
          <Menu className="h-4 w-4" />
        </Button>

        <Link href="/" className="flex shrink-0 items-center gap-2 font-bold tracking-tight">
          <span className="rounded bg-primary px-2 py-1 text-xs font-black text-primary-foreground">TX</span>
          <span className="text-sm sm:text-base">PARTS</span>
        </Link>

        <div className="hidden min-w-0 max-w-xl flex-1 items-center md:flex">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Search records"
            className="flex h-9 w-full items-center justify-between gap-3 rounded-md border border-input bg-muted/35 px-3 text-sm text-muted-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Search aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span className="truncate">Search returns, orders, SKUs, tracking...</span>
            </span>
            <kbd aria-hidden="true" className="hidden shrink-0 rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] sm:inline-flex">
              ⌘ K
            </kbd>
          </button>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label="Search records"
            onClick={() => setSearchOpen(true)}
          >
            <Search className="h-4 w-4" />
          </Button>

          {(userRole || userEmail) && (
            <div className="hidden items-center gap-2 border-r pr-3 xl:flex" data-testid="user-info">
              {userRole && (
                <>
                  <Shield aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
                  <span className="text-xs font-medium text-muted-foreground">
                    {userRole.replace(/_/g, " ")}
                  </span>
                </>
              )}
              {userEmail && (
                <span data-testid="user-email" className="max-w-48 truncate text-xs text-muted-foreground">
                  {userEmail}
                </span>
              )}
              {userRole === "EBAY_ACCOUNT_OPERATOR" && assignedAccountsCount !== undefined && (
                <Badge variant="secondary" className="text-[10px]">
                  {assignedAccountsCount} {assignedAccountsCount === 1 ? "account" : "accounts"}
                </Badge>
              )}
            </div>
          )}

          <Link
            href="/notifications"
            aria-label="Notifications"
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Bell aria-hidden="true" className="h-4 w-4" />
          </Link>

          <GlobalSearchModal open={searchOpen} onOpenChange={setSearchOpen} />
          <ThemeToggle />

          <div className="border-l pl-1 sm:pl-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="logout-button"
              onClick={handleLogout}
              className="h-9 gap-1.5 px-2 text-muted-foreground hover:text-destructive sm:px-3"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Log out</span>
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}
