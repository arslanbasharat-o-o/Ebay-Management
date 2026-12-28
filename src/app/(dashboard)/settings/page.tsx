"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { AppShell } from "@/components/layout/AppShell";
import { useHasFullAccessRole, useUserPermission, useUserRole } from "@/components/layout/RoleContext";
import { PasskeyManagement } from "@/components/settings/PasskeyManagement";
import { ReportAccess } from "@/components/settings/ReportAccess";
import { UserManagement } from "@/components/settings/UserManagement";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardFooter,
} from "@/components/ui/card";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/components/ui/tabs";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  User,
  Shield,
  KeyRound,
  Sliders,
  Bell,
  Sun,
  Moon,
  Laptop,
  Users,
  Check,
  AlertCircle,
  Server,
  Activity,
  Database,
  Eye,
  EyeOff,
  ShieldCheck,
  ShieldAlert,
  FileCheck2,
  Image as ImageIcon,
  ScrollText,
  Truck,
} from "lucide-react";
import { LogsViewer } from "@/components/logs/LogsViewer";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { PERMISSIONS, ROLE_DESCRIPTIONS, type Role } from "@/lib/rbac/roles";
import { SOD_POLICY_CATALOG } from "@/lib/rbac/sod";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useStickyState } from "@/lib/ui/use-sticky-state";

interface UserProfileData {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: string;
  twoFactorEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

interface AssignedAccount {
  id: string;
  accountName: string;
  accountCode: string;
  sellerUsername: string;
}

interface SystemSettingsData {
  services: {
    database: "healthy" | "unhealthy";
    redis: "healthy" | "unhealthy";
  };
  system: {
    version: string;
    environment: string;
    uptimeSeconds: number;
    timestamp: string;
    security: {
      idleTimeoutMinutes: number;
      absoluteLifetimeHours: number;
    };
    sodPolicies: Array<{
      id: string;
      name: string;
      rule: string;
      enforced: boolean;
    }>;
  };
  counts: {
    usersCount?: number;
    ebayAccountsCount?: number;
    activeRmasCount?: number;
  };
}

function formatEnvironmentLabel(environment: string): string {
  switch (environment.toLowerCase()) {
    case "production":
      return "Live";
    case "development":
    case "test":
    case "staging":
      return "Test";
    default:
      return formatDisplayValue(environment);
  }
}

export default function SettingsPage() {
  const currentRole = useUserRole();
  const hasFullAccess = useHasFullAccessRole();
  const { theme, setTheme } = useTheme();

  // Active Tab
  const [activeTab, setActiveTab] = useStickyState("settings.tab", "profile");

  // User Profile state
  const [profile, setProfile] = React.useState<UserProfileData | null>(null);
  const [assignedAccounts, setAssignedAccounts] = React.useState<AssignedAccount[]>([]);
  const [profileState, setProfileState] = React.useState<ResourceLoadState>({ status: "loading" });
  const [nameInput, setNameInput] = React.useState("");
  const [savingName, setSavingName] = React.useState(false);
  const [nameSuccess, setNameSuccess] = React.useState(false);
  const [nameError, setNameError] = React.useState<string | null>(null);

  // Password state
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [showCurrentPassword, setShowCurrentPassword] = React.useState(false);
  const [showNewPassword, setShowNewPassword] = React.useState(false);
  const [updatingPassword, setUpdatingPassword] = React.useState(false);
  const [passwordSuccess, setPasswordSuccess] = React.useState<string | null>(null);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);

  // Workstation Preferences state (loaded from / persisted to localStorage)
  const [tableDensity, setTableDensity] = React.useState<"comfortable" | "compact">("comfortable");
  const [defaultPageSize, setDefaultPageSize] = React.useState("25");
  const [defaultReportRange, setDefaultReportRange] = React.useState("30d");
  const [labelFormat, setLabelFormat] = React.useState<"thermal-4x6" | "standard-8.5x11">("thermal-4x6");
  const [previewZoomMode, setPreviewZoomMode] = React.useState<"fit" | "original">("fit");
  const [highQualityPhotos, setHighQualityPhotos] = React.useState(true);
  const [preferencesSaved, setPreferencesSaved] = React.useState(false);

  // Notification Preferences state
  const [notifIntake, setNotifIntake] = React.useState(true);
  const [notifDiscrepancy, setNotifDiscrepancy] = React.useState(true);
  const [notifApprovals, setNotifApprovals] = React.useState(true);
  const [notifShipping, setNotifShipping] = React.useState(true);
  const [notifSecurity, setNotifSecurity] = React.useState(true);
  const [channelInApp, setChannelInApp] = React.useState(true);
  const [notifSaved, setNotifSaved] = React.useState(false);
  const [notifSaving, setNotifSaving] = React.useState(false);
  const [notifError, setNotifError] = React.useState<string | null>(null);

  // System Diagnostics state
  const [systemData, setSystemData] = React.useState<SystemSettingsData | null>(null);

  // 17TRACK Integration state
  const [seventeenTrackStatus, set17TrackStatus] = React.useState<{
    configured: boolean;
    source: string;
    updatedAt?: string;
    quota?: { quotaTotal: number; quotaUsed: number; quotaRemain: number; maxTrackDaily: number } | null;
  } | null>(null);
  const [seventeenTrackApiKey, set17TrackApiKey] = React.useState("");
  const [saving17Track, setSaving17Track] = React.useState(false);
  const [seventeenTrackMessage, set17TrackMessage] = React.useState<string | null>(null);

  // Check permissions
  const effectiveRole = profile?.role || currentRole;
  const canManageUsers = useUserPermission(PERMISSIONS.USER_MANAGE);
  const canViewSystem = useUserPermission(PERMISSIONS.USER_VIEW);
  const canViewOperations = canViewSystem || canManageUsers;
  const canViewLogs = useUserPermission(PERMISSIONS.AUDIT_LOG_VIEW);
  const canViewAllAccounts = useUserPermission(PERMISSIONS.RMA_VIEW_ALL_ACCOUNTS);
  const canViewAllReports = useUserPermission(PERMISSIONS.REPORT_VIEW_ALL);
  const canViewScopedReports = useUserPermission(PERMISSIONS.REPORT_VIEW_SCOPED);
  const settingsTabCount = 3 + Number(canViewOperations) + Number(canManageUsers) + Number(canViewLogs);
  const settingsTabColumns = {
    3: "lg:grid-cols-3",
    4: "lg:grid-cols-4",
    5: "lg:grid-cols-5",
    6: "lg:grid-cols-6",
  }[settingsTabCount as 3 | 4 | 5 | 6];

  // A remembered tab can outlive a permission change; fall back to Profile.
  React.useEffect(() => {
    const allowed = ["profile", "preferences", "notifications"];
    if (canViewOperations) allowed.push("system");
    if (canManageUsers) allowed.push("users");
    if (canViewLogs) allowed.push("logs");
    if (!allowed.includes(activeTab)) setActiveTab("profile");
  }, [activeTab, canViewOperations, canManageUsers, canViewLogs, setActiveTab]);

  // 1. Fetch Profile
  const fetchProfile = React.useCallback(async () => {
    try {
      setProfileState({ status: "loading" });
      const res = await workflowFetch("/api/user/profile");
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Couldn't load your profile. Try again.");
      }
      setProfile(data.user);
      setNameInput(data.user.name || "");
      setAssignedAccounts(Array.isArray(data.assignedAccounts) ? data.assignedAccounts : []);
      setProfileState({ status: "ready" });
    } catch (err: unknown) {
      setProfileState({
        status: "unavailable",
        message: err instanceof Error ? err.message : "Couldn't load your profile.",
      });
    }
  }, []);

  // 2. Fetch System Settings & Diagnostics
  const fetchSystemData = React.useCallback(async () => {
    try {
      const res = await workflowFetch("/api/settings/system");
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setSystemData(data);
      }
    } catch (err) {
      console.warn("Could not load system data:", err);
    }
  }, []);

  // Initial load
  React.useEffect(() => {
    fetchProfile();
    if (canViewOperations) fetchSystemData();

    // Load workstation preferences from localStorage
    try {
      const stored = localStorage.getItem("ebay_workstation_settings");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.tableDensity === "comfortable" || parsed.tableDensity === "compact") {
          setTableDensity(parsed.tableDensity);
        }
        if (typeof parsed.defaultPageSize === "string") setDefaultPageSize(parsed.defaultPageSize);
        if (typeof parsed.defaultReportRange === "string") setDefaultReportRange(parsed.defaultReportRange);
        if (parsed.labelFormat === "standard-8.5x11" || parsed.labelFormat === "thermal-4x6") {
          setLabelFormat(parsed.labelFormat);
        }
        if (parsed.previewZoomMode === "fit" || parsed.previewZoomMode === "original") {
          setPreviewZoomMode(parsed.previewZoomMode);
        }
        if (typeof parsed.highQualityPhotos === "boolean") {
          setHighQualityPhotos(parsed.highQualityPhotos);
        }
      }
    } catch {
      // Ignore JSON parse errors
    }
  }, [fetchProfile, fetchSystemData, canViewOperations, canManageUsers]);

  React.useEffect(() => {
    let active = true;
    void workflowFetch("/api/notification-preferences")
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error || "Couldn't load notification settings.");
        if (!active) return;
        const preferences = data?.preferences;
        if (!preferences) return;
        setNotifIntake(preferences.intake !== false);
        setNotifDiscrepancy(preferences.discrepancy !== false);
        setNotifApprovals(preferences.approvals !== false);
        setNotifShipping(preferences.shipping !== false);
        setNotifSecurity(preferences.security !== false);
        setChannelInApp(preferences.inAppEnabled !== false);
      })
      .catch((error) => {
        if (active) setNotifError(error instanceof Error ? error.message : "Couldn't load notification settings.");
      });
    return () => { active = false; };
  }, []);

  const fetch17TrackStatus = React.useCallback(async () => {
    try {
      const res = await workflowFetch("/api/settings/integrations/17track");
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Couldn't load 17TRACK settings.");
      set17TrackStatus(data);
    } catch (error) {
      set17TrackMessage(error instanceof Error ? error.message : "Couldn't load 17TRACK settings.");
    }
  }, []);

  React.useEffect(() => {
    if (canManageUsers) {
      void fetch17TrackStatus();
    }
  }, [canManageUsers, fetch17TrackStatus]);

  const handleSave17Track = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seventeenTrackApiKey.trim()) return;
    setSaving17Track(true);
    set17TrackMessage(null);
    try {
      const res = await workflowFetch("/api/settings/integrations/17track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: seventeenTrackApiKey.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Failed to save API key");
      set17TrackApiKey("");
      set17TrackMessage("17TRACK API key verified and saved.");
      await fetch17TrackStatus();
      setTimeout(() => set17TrackMessage(null), 3500);
    } catch (err: any) {
      set17TrackMessage(err.message || "Failed to save API key");
    } finally {
      setSaving17Track(false);
    }
  };

  const handleRemove17Track = async () => {
    setSaving17Track(true);
    try {
      const res = await workflowFetch("/api/settings/integrations/17track", { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Couldn't remove the 17TRACK API key.");
      set17TrackMessage("17TRACK API key removed.");
      await fetch17TrackStatus();
    } catch (error) {
      set17TrackMessage(error instanceof Error ? error.message : "Couldn't remove the 17TRACK API key.");
    } finally {
      setSaving17Track(false);
    }
  };

  // Save profile name
  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) {
      setNameError("Enter your name.");
      return;
    }
    setSavingName(true);
    setNameError(null);
    setNameSuccess(false);

    try {
      const res = await workflowFetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameInput.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Failed to update profile name.");
      }
      setProfile((prev) => (prev ? { ...prev, name: nameInput.trim() } : null));
      setNameSuccess(true);
      setTimeout(() => setNameSuccess(false), 3000);
    } catch (err: unknown) {
      setNameError(err instanceof Error ? err.message : "Failed to update name.");
    } finally {
      setSavingName(false);
    }
  };

  // Change password
  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (!currentPassword) {
      setPasswordError("Enter your current password.");
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords do not match.");
      return;
    }

    setUpdatingPassword(true);
    try {
      const res = await workflowFetch("/api/user/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmPassword,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Couldn't change your password.");
      }
      setPasswordSuccess(data.message || "Password changed.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: unknown) {
      setPasswordError(err instanceof Error ? err.message : "Password change failed.");
    } finally {
      setUpdatingPassword(false);
    }
  };

  // Save workstation preferences to localStorage
  const handleSavePreferences = () => {
    try {
      localStorage.setItem(
        "ebay_workstation_settings",
        JSON.stringify({
          tableDensity,
          defaultPageSize,
          defaultReportRange,
          labelFormat,
          previewZoomMode,
          highQualityPhotos,
        })
      );
      setPreferencesSaved(true);
      setTimeout(() => setPreferencesSaved(false), 3000);
    } catch (err) {
      console.warn("Could not save to localStorage:", err);
    }
  };

  const handleResetPreferences = () => {
    setTableDensity("comfortable");
    setDefaultPageSize("25");
    setDefaultReportRange("30d");
    setLabelFormat("thermal-4x6");
    setPreviewZoomMode("fit");
    setHighQualityPhotos(true);
    try {
      localStorage.removeItem("ebay_workstation_settings");
      setPreferencesSaved(true);
      setTimeout(() => setPreferencesSaved(false), 2000);
    } catch {
      // Ignore
    }
  };

  // Save notification preferences
  const handleSaveNotifications = async () => {
    setNotifSaved(false);
    setNotifError(null);
    setNotifSaving(true);
    try {
      const response = await workflowFetch("/api/notification-preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intake: notifIntake,
          discrepancy: notifDiscrepancy,
          approvals: notifApprovals,
          shipping: notifShipping,
          security: notifSecurity,
          inAppEnabled: channelInApp,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Couldn't save notification settings.");
      setNotifSaved(true);
      window.dispatchEvent(new Event("notifications:updated"));
      setTimeout(() => setNotifSaved(false), 3000);
    } catch (error) {
      setNotifError(error instanceof Error ? error.message : "Couldn't save notification settings.");
    } finally {
      setNotifSaving(false);
    }
  };

  const loadError = getResourceLoadError(profileState);

  return (
    <AppShell userRole={effectiveRole} userEmail={profile?.email} userName={profile?.name}>
      <div className="mx-auto max-w-[1680px] space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 border-b pb-5 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="type-page-title">Settings</h1>
          {profile && (
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="text-xs">
                {formatDisplayValue(profile.role)}
              </Badge>
              <Badge variant={profile.status.toUpperCase() === "ACTIVE" ? "success" : "outline"} className="text-xs">
                {formatDisplayValue(profile.status)}
              </Badge>
            </div>
          )}
        </div>

        {loadError && (
          <div role="alert" className="flex items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/10 p-4 text-sm text-destructive">
            <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <p>{loadError}</p>
          </div>
        )}

        {/* Tab Navigation */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList aria-label="Settings sections" className={`grid h-auto w-full grid-cols-2 gap-1 rounded-xl border bg-card p-1.5 sm:grid-cols-3 ${settingsTabColumns}`}>
            <TabsTrigger
              value="profile"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <User className="h-4 w-4" aria-hidden="true" />
              <span>Profile</span>
            </TabsTrigger>
            <TabsTrigger
              value="preferences"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <Sliders className="h-4 w-4" aria-hidden="true" />
              <span>Preferences</span>
            </TabsTrigger>
            <TabsTrigger
              value="notifications"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              <span>Notifications</span>
            </TabsTrigger>
            {canViewOperations && <TabsTrigger
              value="system"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <Server className="h-4 w-4" aria-hidden="true" />
              <span>App status</span>
            </TabsTrigger>}
            {canManageUsers && (
              <TabsTrigger
                value="users"
                className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>Users</span>
              </TabsTrigger>
            )}
            {canViewLogs && (
              <TabsTrigger
                value="logs"
                className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
              >
                <ScrollText className="h-4 w-4" aria-hidden="true" />
                <span>Logs</span>
              </TabsTrigger>
            )}
          </TabsList>

          {/* TAB 1: Profile & Security */}
          <TabsContent value="profile" className="space-y-5 pt-1">
            <div className="grid gap-5 md:grid-cols-3">
              {/* User Overview Card */}
              <Card className="md:col-span-1">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <User className="h-4 w-4 text-primary" aria-hidden="true" />
                    Your account
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div className="flex items-center gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-base font-semibold text-primary-foreground shadow-xs">
                      {(profile?.name?.[0] || profile?.email?.[0] || "U").toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      {profileState.status === "loading" ? (
                        <div className="space-y-2 py-1" role="status" aria-label="Loading profile">
                          <Skeleton className="h-3.5 w-28" />
                          <Skeleton className="h-3 w-36" />
                        </div>
                      ) : (
                        <>
                          <p className="truncate font-semibold text-foreground">{profile?.name || "Name unavailable"}</p>
                          <p className="truncate text-xs text-muted-foreground">{profile?.email || "Email unavailable"}</p>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="border-t pt-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-muted-foreground">Two-step sign-in:</span>
                      <span
                        className={`font-medium ${
                          profile?.twoFactorEnabled
                            ? "text-success"
                            : "text-warning"
                        }`}
                      >
                        {profile?.twoFactorEnabled ? "On" : "Off"}
                      </span>
                    </div>
                  </div>

                  {/* Role Description */}
                  {profile?.role && ROLE_DESCRIPTIONS[profile.role] && (
                    <div className="rounded-lg bg-muted/50 p-2.5 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">Role access: </span>
                      {ROLE_DESCRIPTIONS[profile.role]}
                    </div>
                  )}

                  {/* Scoped accounts */}
                  <div className="border-t pt-3 space-y-2">
                    <p className="text-sm font-medium text-foreground">eBay accounts</p>
                    {assignedAccounts.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {assignedAccounts.map((acc) => (
                          <Badge key={acc.id} variant="secondary" className="text-xs">
                            {acc.accountName} ({acc.accountCode})
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {canViewAllAccounts
                          ? "Access to all eBay accounts."
                          : "No eBay accounts assigned."}
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Edit Details & Security */}
              <div className="md:col-span-2 space-y-6">
                {/* Edit Profile Name */}
                <Card>
                  <CardHeader>
                    <CardTitle>Your name</CardTitle>
                  </CardHeader>
                  <form onSubmit={handleSaveName}>
                    <CardContent className="space-y-4">
                      {nameSuccess && (
                        <div role="status" className="flex items-center gap-2 rounded-lg border border-success/20 bg-success/10 p-3 text-xs text-success">
                          <Check className="h-4 w-4" aria-hidden="true" />
                          <span>Name saved.</span>
                        </div>
                      )}
                      {nameError && (
                        <div role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive border border-destructive/20">
                          <AlertCircle className="h-4 w-4" aria-hidden="true" />
                          <span>{nameError}</span>
                        </div>
                      )}
                      <div className="grid gap-2">
                        <label htmlFor="display-name" className="text-sm font-medium text-foreground">
                          Name
                        </label>
                        <Input
                          id="display-name"
                          value={nameInput}
                          onChange={(e) => setNameInput(e.target.value)}
                          placeholder="Your full name"
                          className="max-w-md"
                        />
                      </div>
                      <div className="grid gap-2">
                        <label htmlFor="email-disabled" className="text-sm font-medium text-foreground">
                          Email address
                        </label>
                        <Input
                          id="email-disabled"
                          value={profile?.email || ""}
                          disabled
                          className="max-w-md bg-muted/50 cursor-not-allowed opacity-75"
                        />
                        <p className="text-xs text-muted-foreground">
                          Contact an administrator to change your email.
                        </p>
                      </div>
                    </CardContent>
                    <CardFooter className="border-t border-border/60 px-4 py-3.5 sm:px-5 sm:py-4">
                      <Button type="submit" size="sm" isPending={savingName} loadingText="Saving…">
                        Save name
                      </Button>
                    </CardFooter>
                  </form>
                </Card>

                <PasskeyManagement />

                {(canViewAllReports || canViewScopedReports) && <ReportAccess />}

                {/* Change Password */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
                      Change password
                    </CardTitle>
                  </CardHeader>
                  <form onSubmit={handleChangePassword}>
                    <CardContent className="space-y-3.5">
                      {passwordSuccess && (
                        <div role="status" className="flex items-center gap-2 rounded-lg border border-success/20 bg-success/10 p-3 text-xs text-success">
                          <Check className="h-4 w-4" aria-hidden="true" />
                          <span>{passwordSuccess}</span>
                        </div>
                      )}
                      {passwordError && (
                        <div role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive border border-destructive/20">
                          <AlertCircle className="h-4 w-4" aria-hidden="true" />
                          <span>{passwordError}</span>
                        </div>
                      )}

                      <div className="grid gap-1.5 max-w-md">
                        <label htmlFor="current-pw" className="text-sm font-medium text-foreground">
                          Current password
                        </label>
                        <div className="relative">
                          <Input
                            id="current-pw"
                            type={showCurrentPassword ? "text" : "password"}
                            value={currentPassword}
                            onChange={(e) => setCurrentPassword(e.target.value)}
                            placeholder="Enter current password"
                            className="pr-9"
                          />
                          <Button
                            type="button"
                            onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                            variant="icon"
                            size="icon"
                            className="absolute right-1 top-1/2 size-8 -translate-y-1/2 rounded-md text-muted-foreground hover:text-foreground"
                            aria-label={showCurrentPassword ? "Hide password" : "Show password"}
                          >
                            {showCurrentPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                          </Button>
                        </div>
                      </div>

                      <div className="grid gap-1.5 max-w-md">
                        <label htmlFor="new-pw" className="text-sm font-medium text-foreground">
                          New password
                        </label>
                        <div className="relative">
                          <Input
                            id="new-pw"
                            type={showNewPassword ? "text" : "password"}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="Minimum 8 characters"
                            className="pr-9"
                          />
                          <Button
                            type="button"
                            onClick={() => setShowNewPassword(!showNewPassword)}
                            variant="icon"
                            size="icon"
                            className="absolute right-1 top-1/2 size-8 -translate-y-1/2 rounded-md text-muted-foreground hover:text-foreground"
                            aria-label={showNewPassword ? "Hide password" : "Show password"}
                          >
                            {showNewPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                          </Button>
                        </div>
                      </div>

                      <div className="grid gap-1.5 max-w-md">
                        <label htmlFor="confirm-pw" className="text-sm font-medium text-foreground">
                          Confirm new password
                        </label>
                        <Input
                          id="confirm-pw"
                          type={showNewPassword ? "text" : "password"}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Enter new password again"
                        />
                      </div>
                    </CardContent>
                    <CardFooter className="border-t border-border/60 px-4 py-3.5 sm:px-5 sm:py-4">
                      <Button type="submit" size="sm" isPending={updatingPassword} loadingText="Saving…">
                        Save password
                      </Button>
                    </CardFooter>
                  </form>
                </Card>

                {/* Two-Factor Authentication Card */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
                      Two-step sign-in
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex flex-col gap-4 rounded-lg border bg-muted/20 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-3">
                        <div
                          className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                            profile?.twoFactorEnabled
                              ? "bg-success/10 text-success"
                              : "bg-warning/10 text-warning"
                          }`}
                        >
                          {profile?.twoFactorEnabled ? (
                            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                          ) : (
                            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                          )}
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-foreground">
                            {profile?.twoFactorEnabled
                              ? "Two-step sign-in is on"
                              : "Two-step sign-in is off"}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {profile?.twoFactorEnabled
                              ? "Enter a 6-digit code from your app when you sign in."
                              : "Use an app such as Google Authenticator, 1Password, or Authy."}
                          </p>
                        </div>
                      </div>
                      <Button asChild variant={profile?.twoFactorEnabled ? "outline" : "default"} size="sm">
                        <Link href="/2fa/enroll" aria-label={profile?.twoFactorEnabled ? "Manage two-step sign-in" : "Set up two-step sign-in"}>
                          {profile?.twoFactorEnabled ? "Manage" : "Set up"}
                        </Link>
                      </Button>
                    </div>

                    <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
                      <span>
                        <span className="font-medium text-foreground">Sign out after</span>{" "}
                        {systemData?.system.security.idleTimeoutMinutes ?? 30} min without activity
                      </span>
                      <span>
                        <span className="font-medium text-foreground">Sign in again after</span>{" "}
                        {systemData?.system.security.absoluteLifetimeHours ?? 12} hours
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: Workstation Preferences */}
          <TabsContent value="preferences" className="space-y-5 pt-1">
            <div className="grid gap-5 md:grid-cols-2">
              {/* Display & Interface Preferences */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Laptop className="h-4 w-4 text-primary" aria-hidden="true" />
                    Display
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  {/* Theme Mode */}
                  <div className="space-y-2">
                    <label id="theme-label" className="text-sm font-medium text-foreground">Color theme</label>
                    <div role="group" aria-labelledby="theme-label" className="grid grid-cols-3 gap-2">
                      <Button
                        type="button"
                        aria-pressed={theme === "light"}
                        onClick={() => setTheme("light")}
                        variant="outline"
                        className={`min-h-16 h-auto w-full flex-col gap-1.5 rounded-lg p-3 text-sm font-medium ${
                          theme === "light"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <Sun className="h-4 w-4" aria-hidden="true" />
                        <span>Light</span>
                      </Button>
                      <Button
                        type="button"
                        aria-pressed={theme === "dark"}
                        onClick={() => setTheme("dark")}
                        variant="outline"
                        className={`min-h-16 h-auto w-full flex-col gap-1.5 rounded-lg p-3 text-sm font-medium ${
                          theme === "dark"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <Moon className="h-4 w-4" aria-hidden="true" />
                        <span>Dark</span>
                      </Button>
                      <Button
                        type="button"
                        aria-pressed={theme === "system"}
                        onClick={() => setTheme("system")}
                        variant="outline"
                        className={`min-h-16 h-auto w-full flex-col gap-1.5 rounded-lg p-3 text-sm font-medium ${
                          theme === "system"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <Laptop className="h-4 w-4" aria-hidden="true" />
                        <span>System</span>
                      </Button>
                    </div>
                  </div>

                  {/* Table Row Density */}
                  <div className="space-y-2">
                    <label id="density-label" className="text-sm font-medium text-foreground">List spacing</label>
                    <div role="group" aria-labelledby="density-label" className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        aria-pressed={tableDensity === "comfortable"}
                        onClick={() => setTableDensity("comfortable")}
                        variant="outline"
                        className={`min-h-11 h-auto w-full rounded-lg border p-2.5 text-sm font-medium ${
                          tableDensity === "comfortable"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <span>Roomy</span>
                      </Button>
                      <Button
                        type="button"
                        aria-pressed={tableDensity === "compact"}
                        onClick={() => setTableDensity("compact")}
                        variant="outline"
                        className={`min-h-11 h-auto w-full rounded-lg border p-2.5 text-sm font-medium ${
                          tableDensity === "compact"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <span>Compact</span>
                      </Button>
                    </div>
                  </div>

                  {/* Items per Page */}
                  <div className="space-y-1.5">
                    <label htmlFor="page-size" className="text-sm font-medium text-foreground">
                      Items per page
                    </label>
                    <SearchableSelect
                      id="page-size"
                      aria-label="Items per page"
                      value={defaultPageSize}
                      onChange={setDefaultPageSize}
                      placeholder="Select page size"
                      searchPlaceholder="Search page sizes..."
                      options={[
                        { value: "10", label: "10 items" },
                        { value: "25", label: "25 items" },
                        { value: "50", label: "50 items" },
                        { value: "100", label: "100 items" },
                      ]}
                    />
                  </div>

                  {/* Default Date Range */}
                  <div className="space-y-1.5">
                    <label htmlFor="report-range" className="text-sm font-medium text-foreground">
                      Report date range
                    </label>
                    <SearchableSelect
                      id="report-range"
                      aria-label="Report date range"
                      value={defaultReportRange}
                      onChange={setDefaultReportRange}
                      placeholder="Select report date range"
                      searchPlaceholder="Search date ranges..."
                      options={[
                        { value: "7d", label: "Last 7 days" },
                        { value: "30d", label: "Last 30 days" },
                        { value: "month", label: "Current month" },
                        { value: "ytd", label: "Year to date" },
                      ]}
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Labels and Photos */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <ImageIcon className="h-4 w-4 text-primary" aria-hidden="true" />
                    Labels and photos
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="label-format" className="text-sm font-medium text-foreground">
                      Shipping label format
                    </label>
                    <SearchableSelect
                      id="label-format"
                      aria-label="Shipping label format"
                      value={labelFormat}
                      onChange={(v) => setLabelFormat(v as any)}
                      placeholder="Select label format"
                      options={[
                        { value: "thermal-4x6", label: "4×6 Thermal label" },
                        { value: "standard-8.5x11", label: "8.5×11 Standard sheet" },
                      ]}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="preview-zoom" className="text-sm font-medium text-foreground">
                      Default preview sizing
                    </label>
                    <SearchableSelect
                      id="preview-zoom"
                      aria-label="Default preview sizing"
                      value={previewZoomMode}
                      onChange={(v) => setPreviewZoomMode(v as any)}
                      placeholder="Select default zoom"
                      options={[
                        { value: "fit", label: "Fit to window" },
                        { value: "original", label: "100% Actual size" },
                      ]}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
                    <label htmlFor="hq-photos-toggle" className="text-sm font-medium text-foreground">
                      High-resolution photos
                    </label>
                    <Checkbox
                      id="hq-photos-toggle"
                      checked={highQualityPhotos}
                      onChange={(e) => setHighQualityPhotos(e.target.checked)}
                    />
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Save preferences bar */}
            <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                {preferencesSaved && (
                  <span role="status" className="flex items-center gap-1 text-sm text-success">
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Saved
                  </span>
                )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button variant="outline" size="sm" onClick={handleResetPreferences}>
                  Reset to defaults
                </Button>
                <Button size="sm" onClick={handleSavePreferences}>
                  Save preferences
                </Button>
              </div>
            </div>
          </TabsContent>

          {/* TAB 3: Notifications */}
          <TabsContent value="notifications" className="space-y-5 pt-1">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
                  Notifications
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {notifSaved && (
                  <div role="status" className="flex items-center gap-2 rounded-lg border border-success/20 bg-success/10 p-3 text-xs text-success">
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>Notification settings saved.</span>
                  </div>
                )}
                {notifError && <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs text-destructive">{notifError}</p>}

                <div className="divide-y">
                  {/* Intake Alert */}
                  <div className="flex items-center justify-between gap-4 py-3 first:pt-0">
                    <div className="min-w-0 space-y-1">
                      <label htmlFor="notification-intake" className="text-sm font-medium text-foreground">Return check-in</label>
                      <p className="text-xs text-muted-foreground">
                        Packages marked delivered.
                      </p>
                    </div>
                    <Checkbox
                      id="notification-intake"
                      checked={notifIntake}
                      onChange={(e) => setNotifIntake(e.target.checked)}
                    />
                  </div>

                  {/* Discrepancy Alert */}
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0 space-y-1">
                      <label htmlFor="notification-discrepancy" className="text-sm font-medium text-foreground">Missing or incorrect items</label>
                      <p className="text-xs text-muted-foreground">
                        Count mismatches or unexpected items.
                      </p>
                    </div>
                    <Checkbox
                      id="notification-discrepancy"
                      checked={notifDiscrepancy}
                      onChange={(e) => setNotifDiscrepancy(e.target.checked)}
                    />
                  </div>

                  {/* Disposition Approvals */}
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0 space-y-1">
                      <label htmlFor="notification-approvals" className="text-sm font-medium text-foreground">Approvals and disposal</label>
                      <p className="text-xs text-muted-foreground">
                        Returns waiting for manager approval.
                      </p>
                    </div>
                    <Checkbox
                      id="notification-approvals"
                      checked={notifApprovals}
                      onChange={(e) => setNotifApprovals(e.target.checked)}
                    />
                  </div>

                  {/* Shipping */}
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0 space-y-1">
                      <label htmlFor="notification-shipping" className="text-sm font-medium text-foreground">Shipments</label>
                      <p className="text-xs text-muted-foreground">
                        Supplier returns and replacements ready to ship.
                      </p>
                    </div>
                    <Checkbox
                      id="notification-shipping"
                      checked={notifShipping}
                      onChange={(e) => setNotifShipping(e.target.checked)}
                    />
                  </div>

                  {/* Security */}
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div className="min-w-0 space-y-1">
                      <label htmlFor="notification-security" className="text-sm font-medium text-foreground">Sign-in and security</label>
                      <p className="text-xs text-muted-foreground">
                        Password or two-step sign-in changes, and new sign-ins.
                      </p>
                    </div>
                    <Checkbox
                      id="notification-security"
                      checked={notifSecurity}
                      onChange={(e) => setNotifSecurity(e.target.checked)}
                    />
                  </div>
                </div>

                {/* Delivery Channels */}
                <div className="space-y-3 border-t pt-4">
                  <p className="text-sm font-medium text-foreground">Where to get updates</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/40">
                      <Checkbox
                        checked={channelInApp}
                        onChange={(e) => setChannelInApp(e.target.checked)}
                      />
                      <div>
                        <p className="text-sm font-medium text-foreground">In the app</p>
                        <p className="text-xs text-muted-foreground">Show updates in the top menu.</p>
                      </div>
                    </label>
                    <div className="rounded-lg border border-dashed p-3">
                      <div>
                        <p className="text-sm font-medium text-muted-foreground">Email</p>
                        <p className="text-xs text-muted-foreground">Email delivery is not configured.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
              <CardFooter className="border-t border-border/60 px-4 py-3.5 sm:px-5 sm:py-4">
                <Button size="sm" onClick={handleSaveNotifications} isPending={notifSaving} loadingText="Saving…" isSuccess={notifSaved} successText="Saved">
                  Save notification settings
                </Button>
              </CardFooter>
            </Card>
          </TabsContent>

          {/* TAB 5: System & Compliance */}
          {canViewOperations && <TabsContent value="system" className="space-y-5 pt-1">
            {/* System Diagnostics */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardContent className="p-4 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">App data</p>
                    <p className={cn(
                      "text-sm font-semibold",
                      systemData?.services.database === "healthy"
                        ? "text-success"
                        : systemData?.services.database === "unhealthy"
                          ? "text-destructive"
                          : "text-muted-foreground"
                    )}>
                      {systemData?.services.database === "healthy"
                        ? "Online"
                        : systemData?.services.database === "unhealthy"
                          ? "Unavailable"
                          : "Checking…"}
                    </p>
                  </div>
                  <Database className="h-6 w-6 text-muted-foreground opacity-70" aria-hidden="true" />
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">Sign-in</p>
                    <p className={cn(
                      "text-sm font-semibold",
                      systemData?.services.redis === "healthy"
                        ? "text-success"
                        : systemData?.services.redis === "unhealthy"
                          ? "text-destructive"
                          : "text-muted-foreground"
                    )}>
                      {systemData?.services.redis === "healthy"
                        ? "Online"
                        : systemData?.services.redis === "unhealthy"
                          ? "Unavailable"
                          : "Checking…"}
                    </p>
                  </div>
                  <Activity className="h-6 w-6 text-muted-foreground opacity-70" aria-hidden="true" />
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">App version</p>
                    <p className="text-sm font-semibold text-foreground">
                      {systemData
                        ? `v${systemData.system.version} · ${formatEnvironmentLabel(systemData.system.environment)}`
                        : "Checking…"}
                    </p>
                  </div>
                  <Server className="h-6 w-6 text-muted-foreground opacity-70" aria-hidden="true" />
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">Running for</p>
                    <p className="text-sm font-semibold text-foreground">
                      {systemData?.system.uptimeSeconds !== undefined
                        ? `${Math.floor(systemData.system.uptimeSeconds / 60)} min`
                        : "Checking…"}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Operational Summary counts for privileged roles */}
            {canViewOperations && systemData?.counts && (
              <Card>
                <CardHeader>
                  <CardTitle>Totals</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 gap-4 text-center sm:grid-cols-3">
                    <div className="rounded-lg border p-3">
                      <span className="text-xs text-muted-foreground block">Users</span>
                      <p className="type-metric-value text-foreground">
                        {systemData.counts.usersCount ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <span className="text-xs text-muted-foreground block">eBay accounts</span>
                      <p className="type-metric-value text-foreground">
                        {systemData.counts.ebayAccountsCount ?? "—"}
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <span className="text-xs text-muted-foreground block">Open returns</span>
                      <p className="type-metric-value text-primary">
                        {systemData.counts.activeRmasCount ?? "—"}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {canManageUsers && (
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <CardTitle className="flex items-center gap-2">
                      <Truck className="h-4 w-4 text-primary" aria-hidden="true" />
                      17TRACK carrier tracking integration
                    </CardTitle>
                    <Badge variant={seventeenTrackStatus?.configured ? "success" : "outline"}>
                      {seventeenTrackStatus?.configured ? "Configured" : "Not configured"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">17TRACK API Key</span>
                      {seventeenTrackStatus?.quota && (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {seventeenTrackStatus.quota.quotaRemain} / {seventeenTrackStatus.quota.quotaTotal} quota remaining
                        </span>
                      )}
                    </div>
                    <Badge variant={seventeenTrackStatus?.configured ? "success" : "outline"}>
                      {seventeenTrackStatus?.configured
                        ? seventeenTrackStatus.source === "environment"
                          ? "Active (Environment)"
                          : "Active (Database)"
                        : "Not configured"}
                    </Badge>
                  </div>

                  <form onSubmit={handleSave17Track} className="flex flex-wrap items-center gap-2 pt-1">
                      <Input
                        type="password"
                        aria-label="17TRACK API key"
                        autoComplete="off"
                        maxLength={512}
                        placeholder={seventeenTrackStatus?.configured ? "•••••••••••••••• (API key saved)" : "Enter 17TRACK API key"}
                        value={seventeenTrackApiKey}
                        onChange={(e) => set17TrackApiKey(e.target.value)}
                        className="max-w-md h-9 text-xs font-mono"
                      />
                      <Button type="submit" size="sm" disabled={saving17Track || !seventeenTrackApiKey.trim()} className="h-9 text-xs">
                        {saving17Track ? "Saving…" : "Save API key"}
                      </Button>
                      {seventeenTrackStatus?.configured && seventeenTrackStatus.source === "database" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleRemove17Track}
                          disabled={saving17Track}
                          className="h-9 text-xs text-destructive hover:bg-destructive/10"
                        >
                          Remove
                        </Button>
                      )}
                    </form>
                    {seventeenTrackMessage && (
                      <p className="text-xs font-medium text-primary">{seventeenTrackMessage}</p>
                    )}
                </CardContent>
              </Card>
            )}

            {/* Approval rules */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCheck2 className="h-4 w-4 text-primary" aria-hidden="true" />
                  Approval rules
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="divide-y rounded-lg border">
                  {(systemData?.system.sodPolicies ?? SOD_POLICY_CATALOG).map((policy) => (
                    <div key={policy.id} className="flex items-center justify-between p-3.5">
                      <div className="space-y-0.5">
                        <p className="text-sm font-semibold text-foreground">{policy.name}</p>
                        <p className="text-xs text-muted-foreground">{policy.rule}</p>
                      </div>
                      <Badge variant={policy.enforced ? "success" : "outline"} className="shrink-0 text-xs">
                        {policy.enforced ? "Active" : "Inactive"}
                      </Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

          </TabsContent>}

          {canManageUsers && (
            <TabsContent value="users" className="space-y-5 pt-1">
              <UserManagement currentUserId={profile?.id} canManageAccess={canManageUsers && hasFullAccess} />
            </TabsContent>
          )}

          {canViewLogs && (
            <TabsContent value="logs" className="space-y-5 pt-1">
              <LogsViewer embedded />
            </TabsContent>
          )}
        </Tabs>
      </div>
    </AppShell>
  );
}
