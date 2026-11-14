"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  RotateCcw,
  Truck,
  ClipboardCheck,
  Split,
  Send,
  Building2,
  Users2,
  FileBarChart2,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { hasAnyPermission, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Permission, type Role } from "@/lib/rbac/roles";
import { useSidebar } from "./SidebarContext";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: Permission;
  anyPermission?: Permission[];
}

const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Operations",
    items: [
      { title: "Overview", href: "/", icon: LayoutDashboard },
      { title: "Returns", href: "/rma", icon: RotateCcw, permission: PERMISSIONS.RMA_VIEW },
      { title: "Receiving", href: "/receiving", icon: Truck, permission: PERMISSIONS.RECEIVING_VIEW },
      { title: "Inspection", href: "/inspection", icon: ClipboardCheck, permission: PERMISSIONS.INSPECTION_VIEW },
      { title: "Disposition", href: "/disposition", icon: Split, permission: PERMISSIONS.DISPOSITION_VIEW },
      { title: "Shipping", href: "/shipping", icon: Send, permission: PERMISSIONS.SHIPPING_VIEW },
    ],
  },
  {
    label: "Accounts & reports",
    items: [
      { title: "eBay accounts", href: "/accounts", icon: Users2, permission: PERMISSIONS.EBAY_ACCOUNT_VIEW },
      { title: "Vendors", href: "/vendors", icon: Building2, permission: PERMISSIONS.VENDOR_VIEW },
      {
        title: "Reports",
        href: "/reports",
        icon: FileBarChart2,
        anyPermission: [PERMISSIONS.REPORT_VIEW_ALL, PERMISSIONS.REPORT_VIEW_SCOPED],
      },
    ],
  },
];

interface SidebarProps {
  onNavigate?: () => void;
  role?: Role;
  forceExpanded?: boolean;
}

export function Sidebar({ onNavigate, role, forceExpanded = false }: SidebarProps) {
  const pathname = usePathname();
  const { isCollapsed: contextCollapsed, lockedCollapsed, toggleSidebar } = useSidebar();
  const isCollapsed = lockedCollapsed || (forceExpanded ? false : contextCollapsed);

  const canSeeItem = (item: NavItem) => {
    if (item.href === "/") return true;
    if (!role) return false;
    if (item.permission && !hasPermission(role, item.permission)) return false;
    if (item.anyPermission && !hasAnyPermission(role, item.anyPermission)) return false;
    return true;
  };
  const visibleGroups = navGroups
    .map((group) => ({ ...group, items: group.items.filter(canSeeItem) }))
    .filter((group) => group.items.length > 0);

  return (
    <aside
      aria-label="Primary navigation"
      className={cn(
        "flex h-full min-h-0 shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r bg-background transition-[width,padding] duration-200 ease-in-out",
        isCollapsed ? "w-16 gap-3 p-2" : "w-64 gap-6 p-4"
      )}
    >
      {visibleGroups.map((group, groupIndex) => (
        <section key={group.label} className="space-y-1.5">
          {groupIndex > 0 && isCollapsed && (
            <div className="my-2 border-t border-border/70 mx-1" aria-hidden="true" />
          )}
          <h2
            className={cn(
              "px-2.5 text-xs font-medium text-muted-foreground",
              isCollapsed ? "sr-only" : "block"
            )}
          >
            {group.label}
          </h2>
          <nav aria-label={group.label} className="flex flex-col gap-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));

              const linkNode = (
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex items-center rounded-md text-sm font-normal transition-[color,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                    isCollapsed
                      ? "h-9 w-9 mx-auto justify-center"
                      : "h-9 w-full gap-2.5 border-l-2 border-transparent px-2.5",
                    isActive
                      ? isCollapsed
                        ? "bg-accent font-medium text-accent-foreground ring-1 ring-primary/30"
                        : "border-primary bg-accent font-medium text-accent-foreground"
                      : "text-secondary-foreground hover:bg-muted"
                  )}
                >
                  <Icon
                    aria-hidden="true"
                    className={cn(
                      "shrink-0",
                      isCollapsed ? "h-4 w-4" : "h-4 w-4",
                      isActive ? "text-primary" : "text-muted-foreground"
                    )}
                  />
                  {!isCollapsed && <span className="truncate">{item.title}</span>}
                  {isCollapsed && <span className="sr-only">{item.title}</span>}
                </Link>
              );

              if (isCollapsed) {
                return (
                  <Tooltip key={item.href} delayDuration={100}>
                    <TooltipTrigger asChild>
                      {linkNode}
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={12} className="font-medium text-xs">
                      {item.title}
                    </TooltipContent>
                  </Tooltip>
                );
              }

              return <React.Fragment key={item.href}>{linkNode}</React.Fragment>;
            })}
          </nav>
        </section>
      ))}

      {!forceExpanded && !lockedCollapsed && (
        <div className="mt-auto border-t border-border/70 pt-2">
          {isCollapsed ? (
            <Tooltip delayDuration={100}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => {
                    toggleSidebar();
                    e.currentTarget.blur();
                  }}
                  className="flex h-9 w-9 mx-auto items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground transition-colors focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0"
                  aria-label="Expand sidebar (⌘B)"
                  data-testid="sidebar-toggle-bottom"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={12} className="flex items-center gap-1.5 font-medium text-xs">
                <span>Expand sidebar</span>
                <kbd className="rounded border border-muted-foreground/30 bg-muted px-1 text-[10px] font-mono">⌘B</kbd>
              </TooltipContent>
            </Tooltip>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                toggleSidebar();
                e.currentTarget.blur();
              }}
              className="flex h-9 w-full items-center justify-between gap-2 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0"
              aria-label="Collapse sidebar (⌘B)"
              data-testid="sidebar-toggle-bottom"
            >
              <span className="flex items-center gap-2">
                <PanelLeftClose className="h-4 w-4 shrink-0" />
                <span>Collapse sidebar</span>
              </span>
              <kbd className="hidden sm:inline-block rounded border border-muted-foreground/20 bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                ⌘B
              </kbd>
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
