"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import {
  Building2,
  Boxes,
  CircleDollarSign,
  FileBarChart2,
  LayoutDashboard,
  PackageCheck,
  RotateCcw,
  ScrollText,
  Send,
  Settings,
  Split,
  Users2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { hasAnyPermission, hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, type Permission, type Role } from "@/lib/rbac/roles";
import {
  Sidebar as SidebarMotion,
  SidebarBody,
  SidebarLink,
} from "@/components/ui/sidebar";
import { useSidebar } from "./SidebarContext";
import { useUserAuthorization } from "./RoleContext";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";

interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  permission?: Permission;
  anyPermission?: Permission[];
}

const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Work",
    items: [
      { title: "Overview", href: "/", icon: LayoutDashboard },
      { title: "Returns", href: "/rma", icon: RotateCcw, permission: PERMISSIONS.RMA_VIEW },
      { title: "Receive & check", href: "/receiving", icon: PackageCheck, anyPermission: [PERMISSIONS.RECEIVING_VIEW, PERMISSIONS.INSPECTION_VIEW] },
      { title: "Processing", href: "/disposition", icon: Split, permission: PERMISSIONS.DISPOSITION_VIEW },
      { title: "Shipping", href: "/shipping", icon: Send, permission: PERMISSIONS.SHIPPING_VIEW },
      { title: "Inventory", href: "/inventory", icon: Boxes, permission: PERMISSIONS.INVENTORY_VIEW },
      { title: "Supplier returns", href: "/refunds", icon: CircleDollarSign, permission: PERMISSIONS.RMA_VIEW },
    ],
  },
  {
    label: "Accounts & reports",
    items: [
      { title: "eBay accounts", href: "/accounts", icon: Users2, permission: PERMISSIONS.EBAY_ACCOUNT_VIEW },
      { title: "Suppliers", href: "/vendors", icon: Building2, permission: PERMISSIONS.VENDOR_VIEW },
      {
        title: "Reports",
        href: "/reports",
        icon: FileBarChart2,
        anyPermission: [PERMISSIONS.REPORT_VIEW_ALL, PERMISSIONS.REPORT_VIEW_SCOPED],
      },
      {
        title: "Activity logs",
        href: "/logs",
        icon: ScrollText,
        permission: PERMISSIONS.AUDIT_LOG_VIEW,
      },
    ],
  },
  {
    label: "Preferences",
    items: [
      { title: "Settings", href: "/settings", icon: Settings },
    ],
  },
];

interface SidebarProps {
  onNavigate?: () => void;
  role?: Role;
  permissions?: readonly Permission[];
  forceExpanded?: boolean;
}

export function Sidebar({ onNavigate, role, permissions, forceExpanded = false }: SidebarProps) {
  const authorization = useUserAuthorization();
  const pathname = usePathname();
  const {
    isCollapsed: contextCollapsed,
    lockedCollapsed,
    setIsCollapsed,
  } = useSidebar();
  const isCollapsed = forceExpanded ? false : lockedCollapsed || contextCollapsed;
  const [pendingCounts, setPendingCounts] = React.useState<Record<string, number>>({});
  const alertsInFlight = React.useRef(false);

  React.useEffect(() => {
    let active = true;
    const fetchPendingAlerts = async () => {
      if (!active || alertsInFlight.current) return;
      if (typeof document !== "undefined" && document.hidden) return;
      alertsInFlight.current = true;
      try {
        const res = await fetch("/api/sidebar/alerts");
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (active && json?.counts && typeof json.counts === "object") {
          setPendingCounts(json.counts as Record<string, number>);
        }
      } catch {
        // Keep existing indicators on transient network errors
      } finally {
        alertsInFlight.current = false;
      }
    };

    void fetchPendingAlerts();
    const timer = window.setInterval(() => {
      if (!document.hidden) void fetchPendingAlerts();
    }, 60_000);
    const handleRefresh = () => void fetchPendingAlerts();
    const handleVisibility = () => {
      if (!document.hidden) void fetchPendingAlerts();
    };
    window.addEventListener("focus", handleRefresh);
    window.addEventListener("sidebar:alerts-updated", handleRefresh);
    window.addEventListener("notifications:updated", handleRefresh);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", handleRefresh);
      window.removeEventListener("sidebar:alerts-updated", handleRefresh);
      window.removeEventListener("notifications:updated", handleRefresh);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [pathname]);

  const setOpen = React.useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (nextOpen) => {
      setIsCollapsed((previousCollapsed) => {
        const currentOpen = !previousCollapsed;
        const resolvedOpen = typeof nextOpen === "function" ? nextOpen(currentOpen) : nextOpen;
        return !resolvedOpen;
      });
    },
    [setIsCollapsed]
  );

  const canSeeItem = (item: NavItem) => {
    if (item.href === "/") return true;
    if (!role) return false;
    const subject = authorization ?? (role ? { role, permissions } : undefined);
    if (item.permission && (!subject || !hasPermission(subject, item.permission))) return false;
    if (item.anyPermission && (!subject || !hasAnyPermission(subject, item.anyPermission))) return false;
    return true;
  };
  const visibleGroups = navGroups
    .map((group) => ({ ...group, items: group.items.filter(canSeeItem) }))
    .filter((group) => group.items.length > 0);
  const activeItem = visibleGroups
    .flatMap((group) => group.items)
    .find((item) =>
      pathname === item.href ||
      (item.href === "/" && pathname === "/dashboard") ||
      (item.href !== "/" && pathname.startsWith(`${item.href}/`))
    );

  const navigation = (
    <nav aria-label="Primary navigation" className="flex min-h-0 flex-1 flex-col gap-6">
      {visibleGroups.map((group, groupIndex) => (
        <section key={group.label} className="flex flex-col gap-1.5">
          {groupIndex > 0 && isCollapsed && (
            <div className="my-2 mx-1 border-t border-border/70" aria-hidden="true" />
          )}
          <h2
            className={cn(
              "type-caption px-2.5 text-muted-foreground",
              isCollapsed ? "sr-only" : "block"
            )}
          >
            {group.label}
          </h2>
          <nav aria-label={group.label} className="flex flex-col gap-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = item === activeItem;
              const pendingCount = pendingCounts[item.href] ?? 0;
              const link = (
                <SidebarLink
                  link={{
                    label: item.title,
                    href: item.href,
                    badgeCount: pendingCount,
                    icon: (
                      <Icon
                        aria-hidden="true"
                        className={cn("size-4", isActive ? "text-primary" : "text-muted-foreground")}
                      />
                    ),
                  }}
                  active={isActive}
                  onClick={onNavigate}
                  className={cn(
                    isCollapsed
                      ? "mx-auto size-11 min-h-[44px] min-w-[44px] justify-center px-0"
                      : "h-11 min-h-[44px] w-full gap-3 px-3"
                  )}
                />
              );

              if (isCollapsed) {
                return (
                  <Tooltip key={item.href} delayDuration={100}>
                    <TooltipTrigger asChild>{link}</TooltipTrigger>
                    <TooltipContent side="right" sideOffset={12} className="text-xs font-medium">
                      {pendingCount > 0 ? `${item.title} (${pendingCount} pending)` : item.title}
                    </TooltipContent>
                  </Tooltip>
                );
              }

              return <React.Fragment key={item.href}>{link}</React.Fragment>;
            })}
          </nav>
        </section>
      ))}
    </nav>
  );

  return (
    <SidebarMotion
      open={!isCollapsed}
      setOpen={setOpen}
      animate={!forceExpanded}
    >
      <SidebarBody>
        {navigation}
      </SidebarBody>
    </SidebarMotion>
  );
}
