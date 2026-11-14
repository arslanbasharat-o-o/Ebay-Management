"use client";

import React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { AppShell } from "@/components/layout/AppShell";
import { authClient } from "@/lib/auth/auth-client";
import type { ResourceLoadState } from "@/lib/ui/resource-state";
import { Button } from "@/components/ui/button";
import { DashboardOverviewSkeleton } from "@/components/ui/skeleton";
import {
  AlertCircle,
  Plus,
  Play,
  Layers,
} from "lucide-react";
import { useRouter } from "next/navigation";
import type { ManagementDashboardMetrics, WorkQueuesData } from "@/lib/dashboard/service";
import { hasPermission } from "@/lib/rbac/permissions";
import { DISPOSITION_PROPOSER_ROLES, PERMISSIONS, type Role } from "@/lib/rbac/roles";

const DashboardOverview = dynamic(
  () => import("@/components/dashboard/DashboardOverview").then((module) => module.DashboardOverview),
  { loading: () => <DashboardOverviewSkeleton /> }
);

interface DashboardViewProps {
  userRole: string;
  userEmail: string;
  assignedAccountsCount: number;
}

export function DashboardView({
  userRole,
  userEmail,
  assignedAccountsCount,
}: DashboardViewProps) {
  const router = useRouter();
  const [metrics, setMetrics] = React.useState<ManagementDashboardMetrics | null>(null);
  const [queues, setQueues] = React.useState<WorkQueuesData | null>(null);
  const [loadState, setLoadState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [refreshing, setRefreshing] = React.useState(false);
  const [refreshError, setRefreshError] = React.useState(false);
  const hasLoadedData = React.useRef(false);
  const requestInFlight = React.useRef(false);
  const loading = loadState.status === "loading";
  const dataUnavailable = loadState.status === "unavailable" || loadState.status === "restricted";
  const role = userRole as Role;
  const canViewDispositionMetrics = hasPermission(role, PERMISSIONS.DISPOSITION_VIEW);
  const canViewShippingMetrics = hasPermission(role, PERMISSIONS.SHIPPING_VIEW);
  const canViewInspectionQueue = hasPermission(role, PERMISSIONS.INSPECTION_VIEW);
  const canCreateRma = hasPermission(role, PERMISSIONS.RMA_CREATE);
  const canStartInspection = hasPermission(role, PERMISSIONS.INSPECTION_EXECUTE);
  const canProposeDisposition = DISPOSITION_PROPOSER_ROLES.includes(role);

  const fetchDashboardData = React.useCallback(async () => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    if (hasLoadedData.current) {
      setRefreshing(true);
    } else {
      setLoadState({ status: "loading" });
    }

    try {
      const res = await fetch("/api/dashboard");
      if (!res.ok) throw new Error("Couldn't load the overview.");

      const json = await res.json();
      setMetrics(json.metrics || null);
      setQueues(json.queues || null);
      hasLoadedData.current = true;
      setRefreshError(false);
      setLoadState({ status: "ready" });
    } catch (error) {
      console.error("Dashboard fetch error:", error);
      if (hasLoadedData.current) {
        setRefreshError(true);
      } else {
        setMetrics(null);
        setQueues(null);
        setLoadState({ status: "unavailable" });
      }
    } finally {
      requestInFlight.current = false;
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  const handleLogout = async () => {
    try {
      await authClient.signOut();
    } catch (e) {
      console.warn("Logout error:", e);
    }
    router.push("/login");
  };

  return (
    <AppShell
      userRole={userRole}
      userEmail={userEmail}
      assignedAccountsCount={assignedAccountsCount}
      onLogout={handleLogout}
    >
      <div className="dashboard-page mx-auto w-full max-w-[1680px] space-y-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="type-page-title">Overview</h1>
          <div className="flex flex-wrap items-center gap-2">
            {canCreateRma && (
              <Button asChild size="sm" className="h-9 gap-2 rounded-lg px-3 text-xs sm:text-sm">
                <Link href="/rma/new"><Plus aria-hidden="true" className="h-4 w-4" /><span>Create return</span></Link>
              </Button>
            )}
            {canStartInspection && (
              <Button asChild variant="outline" size="sm" className="h-9 gap-2 rounded-lg px-3 text-xs sm:text-sm">
                <Link href="/inspection"><Play aria-hidden="true" className="h-4 w-4" /><span>Check items</span></Link>
              </Button>
            )}
            {canProposeDisposition && (
              <Button asChild variant="outline" size="sm" className="h-9 gap-2 rounded-lg px-3 text-xs sm:text-sm">
                <Link href="/disposition"><Layers aria-hidden="true" className="h-4 w-4" /><span>Choose next steps</span></Link>
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={fetchDashboardData}
              loading={loading || refreshing}
              className="h-9 gap-2 rounded-lg px-3 text-xs sm:text-sm"
            >
              Refresh
            </Button>
          </div>
        </div>

        {dataUnavailable && (
          <div role="alert" className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>Couldn&apos;t load the overview. Refresh to try again.</span>
          </div>
        )}

        {refreshError && (
          <div role="alert" className="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-foreground">
            <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-warning" />
            <span>Couldn&apos;t refresh the overview. Showing the last loaded data.</span>
          </div>
        )}

        <DashboardOverview
          metrics={metrics}
          queues={queues}
          loading={loading}
          dataUnavailable={dataUnavailable}
          canViewDispositionMetrics={canViewDispositionMetrics}
          canViewShippingMetrics={canViewShippingMetrics}
          canViewInspectionQueue={canViewInspectionQueue}
          canCreateRma={canCreateRma}
        />
      </div>
    </AppShell>
  );
}
