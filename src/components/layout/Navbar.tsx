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
  Shield,
  Truck,
  Users2,
} from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GlobalSearchModal } from "@/components/search/GlobalSearchModal";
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
  userEmail?: string;
  assignedAccountsCount?: number;
  onLogout?: () => void | Promise<void>;
}

export function Navbar({
  userRole,
  userEmail,
  assignedAccountsCount,
  onLogout,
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

  const formattedRole = userRole
    ? userRole
        .replace(/_/g, " ")
        .toLowerCase()
        .replace(/^\w/, (letter) => letter.toUpperCase())
    : "User";

  const userInitial = (
    userEmail ? userEmail.charAt(0) : userRole ? userRole.charAt(0) : "U"
  ).toUpperCase();

  return (
    <header className="sticky top-0 z-40 w-full border-b bg-background/95 backdrop-blur-sm transition-colors">
      <div className="flex h-14 items-center">
        <Link
          href="/"
          aria-label="eBay Management overview"
          className="flex h-full w-16 shrink-0 items-center justify-center border-r border-border transition-opacity hover:opacity-90"
        >
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm ring-1 ring-primary/20">
            <PackageCheck aria-hidden="true" className="h-4 w-4" />
          </span>
        </Link>

        <div className="min-w-0 flex-1 px-3 sm:px-6 lg:px-8">
          <div className="mx-auto grid w-full max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-1 sm:gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,480px)_minmax(0,1fr)]">
            <div className="min-w-0 truncate">
              <span className="hidden truncate text-sm font-semibold tracking-tight text-foreground min-[420px]:inline">
                eBay Management
              </span>
            </div>

            {/* Center: Search Bar */}
            <div className="hidden min-w-0 items-center px-4 lg:flex">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Search records"
                className="flex h-9 w-full max-w-lg items-center justify-between gap-3 rounded-lg border border-input/60 bg-muted/40 px-3 text-sm text-muted-foreground transition-all hover:bg-muted/80 hover:border-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="truncate text-xs">Search returns, RMAs, or SKUs…</span>
                </span>
                <kbd
                  aria-hidden="true"
                  className="hidden shrink-0 rounded-md border border-border/80 bg-background px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground shadow-xs sm:inline-flex"
                >
                  Ctrl / ⌘ K
                </kbd>
              </button>
            </div>

            {/* Right Side: Quick Actions & Profile Dropdown */}
            <div className="flex shrink-0 items-center justify-end gap-1 sm:gap-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground lg:hidden"
                aria-label="Search records"
                onClick={() => setSearchOpen(true)}
              >
                <Search className="h-4 w-4" />
              </Button>

              <Link
                href="/notifications"
                aria-label="Notifications"
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Bell aria-hidden="true" className="h-4 w-4" />
                <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-blue-500 ring-2 ring-background" />
              </Link>

              <GlobalSearchModal open={searchOpen} onOpenChange={setSearchOpen} />
              <ThemeToggle />

              {/* User Profile Dropdown Menu */}
              {(userRole || userEmail) ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="flex items-center gap-2 rounded-lg p-1 pr-2 text-left transition-colors hover:bg-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label="User menu"
                    >
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground shadow-xs">
                        {userInitial}
                      </div>
                      <div
                        className="hidden flex-col items-start leading-tight sm:flex"
                        data-testid="user-info"
                      >
                        <span className="text-xs font-semibold text-foreground">
                          {formattedRole}
                        </span>
                        {userEmail && (
                          <span
                            data-testid="user-email"
                            className="max-w-[10rem] truncate text-[11px] text-muted-foreground"
                          >
                            {userEmail}
                          </span>
                        )}
                      </div>
                      <ChevronDown className="h-3.5 w-3.5 text-muted-foreground opacity-60" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56 p-1.5">
                    <DropdownMenuLabel className="font-normal">
                      <div className="flex flex-col space-y-1">
                        <p className="text-xs font-semibold leading-none text-foreground">
                          {formattedRole}
                        </p>
                        {userEmail && (
                          <p className="truncate text-[11px] leading-none text-muted-foreground">
                            {userEmail}
                          </p>
                        )}
                        {userRole === "EBAY_ACCOUNT_OPERATOR" &&
                          assignedAccountsCount !== undefined && (
                            <div className="pt-1">
                              <Badge variant="secondary" className="text-[10px]">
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
                        <LayoutDashboard className="h-4 w-4 text-muted-foreground" />
                        <span>Overview</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/rma" className="cursor-pointer">
                        <RotateCcw className="h-4 w-4 text-muted-foreground" />
                        <span>Returns</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/receiving" className="cursor-pointer">
                        <Truck className="h-4 w-4 text-muted-foreground" />
                        <span>Receiving</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/accounts" className="cursor-pointer">
                        <Users2 className="h-4 w-4 text-muted-foreground" />
                        <span>eBay Accounts</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/2fa/enroll" className="cursor-pointer">
                        <Shield className="h-4 w-4 text-muted-foreground" />
                        <span>Security & 2FA</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={handleLogout}
                      data-testid="logout-button"
                      className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive"
                    >
                      <LogOut className="h-4 w-4" />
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
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </Button>
              )}

            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
