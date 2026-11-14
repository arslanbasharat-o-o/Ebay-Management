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
} from "lucide-react";
import { cn } from "@/lib/utils";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Operations",
    items: [
      { title: "Overview", href: "/", icon: LayoutDashboard },
      { title: "Returns", href: "/rma", icon: RotateCcw },
      { title: "Receiving", href: "/receiving", icon: Truck },
      { title: "Inspection", href: "/inspection", icon: ClipboardCheck },
      { title: "Disposition", href: "/disposition", icon: Split },
      { title: "Shipping", href: "/shipping", icon: Send },
    ],
  },
  {
    label: "Directories & reports",
    items: [
      { title: "eBay accounts", href: "/accounts", icon: Users2 },
      { title: "Vendors", href: "/vendors", icon: Building2 },
      { title: "Reports", href: "/reports", icon: FileBarChart2 },
    ],
  },
];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <aside aria-label="Primary navigation" className="flex min-h-[calc(100vh-3.5rem)] w-60 flex-col gap-5 border-r bg-muted/20 p-3">
      {navGroups.map((group) => (
        <section key={group.label}>
          <h2 className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {group.label}
          </h2>
          <nav aria-label={group.label} className="flex flex-col gap-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex min-h-10 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span>{item.title}</span>
                </Link>
              );
            })}
          </nav>
        </section>
      ))}
    </aside>
  );
}
