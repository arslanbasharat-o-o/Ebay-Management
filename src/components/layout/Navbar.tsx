"use client";

import * as React from "react";
import Link from "next/link";
import {
  Bell,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  PackageCheck,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Truck,
  Users2,
} from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GlobalSearchModal } from "@/components/search/GlobalSearchModal";
import { StockAlertsPopover } from "@/components/layout/StockAlertsPopover";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { clearStickyState } from "@/lib/ui/use-sticky-state";
import { hasPermission } from "@/lib/rbac/permissions";
import { normalizeUserRoles, PERMISSIONS, ROLE_LABELS, type Permission, type Role } from "@/lib/rbac/roles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface NavbarProps {
  userRole?: string;
  userRoles?: readonly Role[];
  userEmail?: string;
  userName?: string;
  userPermissions?: readonly Permission[];
  assignedAccountsCount?: number;
  onLogout?: () => void | Promise<void>;
}

export function Navbar({
  userRole,
  userRoles,
  userEmail,
  userName,
  userPermissions,
  assignedAccountsCount,
  onLogout,
}: NavbarProps) {
  const effectiveRoles = userRoles?.length
    ? normalizeUserRoles(userRole, userRoles)
    : userRole
      ? normalizeUserRoles(userRole)
      : [];
  const authorization = (userRole || effectiveRoles.length > 0)
    ? { role: (effectiveRoles[0] ?? userRole) as Role, roles: effectiveRoles, permissions: userPermissions }
    : undefined;
  const canViewReturns = !!authorization && hasPermission(authorization, PERMISSIONS.RMA_VIEW);
  const canViewReceiving = !!authorization && hasPermission(authorization, PERMISSIONS.RECEIVING_VIEW);
  const canViewAccounts = !!authorization && hasPermission(authorization, PERMISSIONS.EBAY_ACCOUNT_VIEW);
  const canViewAssignedAccounts = !!authorization &&
    hasPermission(authorization, PERMISSIONS.EBAY_ACCOUNT_VIEW) &&
    !hasPermission(authorization, PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [unreadNotificationCount, setUnreadNotificationCount] = React.useState<number | null>(null);

  React.useEffect(() => {
    let active = true;
    let inFlight = false;
    const refreshUnreadCount = async () => {
      if (!active || inFlight) return;
      if (typeof document !== "undefined" && document.hidden) return;
      inFlight = true;
      try {
        const response = await fetch("/api/notifications?unread=true&limit=1");
        if (!response.ok) {
          if (response.status === 401 && active) {
            window.location.assign("/login?reason=session-ended");
          }
          return;
        }
        const data = await response.json();
        if (active && Number.isFinite(data?.unreadCount)) {
          setUnreadNotificationCount(Math.max(0, data.unreadCount));
        }
      } catch {
        // Keep the unread state unknown when notifications are unavailable.
      } finally {
        inFlight = false;
      }
    };

    void refreshUnreadCount();
    const refreshInterval = window.setInterval(() => {
      if (!document.hidden) void refreshUnreadCount();
    }, 60_000);
    const onVisible = () => {
      if (!document.hidden) void refreshUnreadCount();
    };
    window.addEventListener("focus", refreshUnreadCount);
    window.addEventListener("notifications:updated", refreshUnreadCount);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(refreshInterval);
      window.removeEventListener("focus", refreshUnreadCount);
      window.removeEventListener("notifications:updated", refreshUnreadCount);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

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
    clearStickyState();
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

  const formattedRole = effectiveRoles.length > 0
    ? effectiveRoles.map((role) => ROLE_LABELS[role] ?? formatDisplayValue(role)).join(" · ")
    : userRole
      ? formatDisplayValue(userRole)
      : "User";

  const userInitial = (
    userName ? userName.charAt(0) : userEmail ? userEmail.charAt(0) : userRole ? userRole.charAt(0) : "U"
  ).toUpperCase();

  return (
    <header className="sticky top-0 z-40 w-full border-b bg-background/95 backdrop-blur-sm transition-colors">
      <div className="mx-auto flex h-14 w-full max-w-[1680px] items-center justify-between gap-4 px-3 sm:px-4 lg:px-6">
        <Link
          href="/"
          aria-label="eBay Management overview"
          className="flex h-full shrink-0 items-center gap-3 transition-opacity hover:opacity-90"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <PackageCheck aria-hidden="true" className="h-4 w-4" />
          </span>
          <span className="text-sm font-semibold tracking-tight text-foreground">
            eBay Management
          </span>
        </Link>

        <div className="hidden min-w-0 flex-1 max-w-lg items-center px-2 lg:flex">
          <Button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Search"
            variant="outline"
            className="h-9 w-full justify-between gap-3 px-3 text-sm"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="truncate text-xs">Search</span>
            </span>
            <kbd
              aria-hidden="true"
              className="hidden shrink-0 rounded-md border border-border/80 bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground shadow-xs sm:inline-flex"
            >
              Ctrl / ⌘ K
            </kbd>
          </Button>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-1 sm:gap-2 max-[400px]:gap-0">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground lg:hidden"
            aria-label="Search"
            onClick={() => setSearchOpen(true)}
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </Button>

          <StockAlertsPopover />

          <Link
            href="/notifications"
            aria-label={
              unreadNotificationCount && unreadNotificationCount > 0
                ? `Notifications, ${unreadNotificationCount} unread`
                : "Notifications"
            }
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus:outline-none focus-visible:outline-none"
          >
            <Bell aria-hidden="true" className="h-4 w-4" />
            {unreadNotificationCount !== null && unreadNotificationCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold leading-none text-primary-foreground ring-2 ring-background"
              >
                {unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}
              </span>
            )}
          </Link>

          <GlobalSearchModal open={searchOpen} onOpenChange={setSearchOpen} />
          <ThemeToggle />

          {(userRole || userEmail || userName) ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-9 justify-start gap-2 rounded-lg p-1 pr-2 text-left hover:bg-accent/80"
                  aria-label="User menu"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-xs font-medium text-secondary-foreground">
                    {userInitial}
                  </div>
                  <div className="hidden flex-col items-start leading-tight sm:flex" data-testid="user-info">
                    <span data-testid="user-name" className="max-w-[11rem] truncate text-xs font-semibold text-foreground">
                      {userName || formattedRole}
                    </span>
                    <span className="max-w-[11rem] truncate text-xs text-muted-foreground">
                      {userName ? formattedRole : userEmail}
                    </span>
                  </div>
                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground opacity-60 max-[400px]:hidden" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 p-1.5">
                <DropdownMenuLabel className="font-normal">
                  <div className="flex flex-col space-y-1">
                    <p className="text-xs font-semibold leading-none text-foreground">{userName || formattedRole}</p>
                    {userName && (
                      <p className="text-xs text-muted-foreground">{formattedRole}</p>
                    )}
                    {userEmail && (
                      <p className="truncate text-xs text-muted-foreground">{userEmail}</p>
                    )}
                    {canViewAssignedAccounts && assignedAccountsCount !== undefined && (
                      <div className="pt-1">
                        <Badge variant="secondary" className="text-xs">
                          {assignedAccountsCount}{" "}
                          {assignedAccountsCount === 1 ? "account" : "accounts"}
                        </Badge>
                      </div>
                    )}
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/" className="cursor-pointer">
                    <LayoutDashboard className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <span>Overview</span>
                  </Link>
                </DropdownMenuItem>
                {canViewReturns && (
                  <DropdownMenuItem asChild>
                    <Link href="/rma" className="cursor-pointer">
                      <RotateCcw className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <span>Returns</span>
                    </Link>
                  </DropdownMenuItem>
                )}
                {canViewReceiving && (
                  <DropdownMenuItem asChild>
                    <Link href="/receiving" className="cursor-pointer">
                      <Truck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <span>Receive &amp; check</span>
                    </Link>
                  </DropdownMenuItem>
                )}
                {canViewAccounts && (
                  <DropdownMenuItem asChild>
                    <Link href="/accounts" className="cursor-pointer">
                      <Users2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <span>eBay Accounts</span>
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link href="/2fa/enroll" className="cursor-pointer">
                    <Shield className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <span>Sign-in security</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/settings" className="cursor-pointer">
                    <Settings className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <span>Settings</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={handleLogout}
                  data-testid="logout-button"
                  className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>Sign out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="logout-button"
              onClick={handleLogout}
              className="h-8 gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive sm:px-3"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
