"use client";

import * as React from "react";
import Link from "next/link";
import { AppShell } from "@/components/layout/AppShell";
import { useUserRole } from "@/components/layout/RoleContext";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  User,
  Shield,
  KeyRound,
  Sliders,
  Bell,
  Volume2,
  ScanLine,
  Sun,
  Moon,
  Laptop,
  Building2,
  MapPin,
  Plus,
  Search,
  Check,
  AlertCircle,
  RefreshCw,
  Server,
  Activity,
  Database,
  Eye,
  EyeOff,
  ShieldCheck,
  ShieldAlert,
  UserX,
  FileCheck2,
} from "lucide-react";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { hasPermission } from "@/lib/rbac/permissions";
import { PERMISSIONS, ROLES, ROLE_DESCRIPTIONS, type Role } from "@/lib/rbac/roles";
import { SOD_POLICY_CATALOG } from "@/lib/rbac/sod";
import { getResourceLoadError, type ResourceLoadState } from "@/lib/ui/resource-state";
import { Skeleton, TableSkeletonRows } from "@/components/ui/skeleton";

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

interface WarehouseLocationItem {
  id: string;
  code: string;
  name: string;
  zone: string;
  locationType: string;
  barcode: string;
  isActive: boolean;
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
    locationsCount?: number;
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
  const { theme, setTheme } = useTheme();

  // Active Tab
  const [activeTab, setActiveTab] = React.useState("profile");

  // User Profile state
  const [profile, setProfile] = React.useState<UserProfileData | null>(null);
  const [assignedAccounts, setAssignedAccounts] = React.useState<AssignedAccount[]>([]);
  const [assignedLocations, setAssignedLocations] = React.useState<WarehouseLocationItem[]>([]);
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
  const [soundEnabled, setSoundEnabled] = React.useState(true);
  const [autoSubmitScanner, setAutoSubmitScanner] = React.useState(true);
  const [scannerDebounce, setScannerDebounce] = React.useState("100");
  const [tableDensity, setTableDensity] = React.useState<"comfortable" | "compact">("comfortable");
  const [defaultPageSize, setDefaultPageSize] = React.useState("25");
  const [defaultReportRange, setDefaultReportRange] = React.useState("30d");
  const [preferencesSaved, setPreferencesSaved] = React.useState(false);

  // Notification Preferences state
  const [notifIntake, setNotifIntake] = React.useState(true);
  const [notifDiscrepancy, setNotifDiscrepancy] = React.useState(true);
  const [notifApprovals, setNotifApprovals] = React.useState(true);
  const [notifShipping, setNotifShipping] = React.useState(true);
  const [notifSecurity, setNotifSecurity] = React.useState(true);
  const [channelInApp, setChannelInApp] = React.useState(true);
  const [channelEmail, setChannelEmail] = React.useState(false);
  const [notifSaved, setNotifSaved] = React.useState(false);

  // Locations state
  const [locations, setLocations] = React.useState<WarehouseLocationItem[]>([]);
  const [locationSearch, setLocationSearch] = React.useState("");
  const [locationZoneFilter, setLocationZoneFilter] = React.useState("ALL");
  const [loadingLocations, setLoadingLocations] = React.useState(false);
  const [openAddLocation, setOpenAddLocation] = React.useState(false);
  const [creatingLocation, setCreatingLocation] = React.useState(false);
  const [locationCreateError, setLocationCreateError] = React.useState<string | null>(null);
  const [newLocCode, setNewLocCode] = React.useState("");
  const [newLocName, setNewLocName] = React.useState("");
  const [newLocZone, setNewLocZone] = React.useState("RECEIVING");
  const [newLocType, setNewLocType] = React.useState("RECEIVING");
  const [newLocBarcode, setNewLocBarcode] = React.useState("");

  // System Diagnostics state
  const [systemData, setSystemData] = React.useState<SystemSettingsData | null>(null);
  const [loadingSystem, setLoadingSystem] = React.useState(false);

  // Admin Tools state (Super Admin only)
  const [adminMfaEmail, setAdminMfaEmail] = React.useState("");
  const [adminMfaLoading, setAdminMfaLoading] = React.useState(false);
  const [adminMfaMsg, setAdminMfaMsg] = React.useState<{ type: "success" | "error"; text: string } | null>(null);

  const [adminDeactEmail, setAdminDeactEmail] = React.useState("");
  const [adminDeactLoading, setAdminDeactLoading] = React.useState(false);
  const [adminDeactMsg, setAdminDeactMsg] = React.useState<{ type: "success" | "error"; text: string } | null>(null);

  // Check permissions
  const effectiveRole = profile?.role || currentRole;
  const canManageLocations = effectiveRole ? hasPermission(effectiveRole, PERMISSIONS.LOCATION_MANAGE) : false;
  const isSuperAdmin = effectiveRole === ROLES.SUPER_ADMIN;
  const isManagerOrAdmin =
    effectiveRole === ROLES.SUPER_ADMIN ||
    effectiveRole === ROLES.OPERATIONS_MANAGER ||
    effectiveRole === ROLES.VIEWER_AUDITOR;

  // 1. Fetch Profile
  const fetchProfile = React.useCallback(async () => {
    try {
      setProfileState({ status: "loading" });
      const res = await fetch("/api/user/profile");
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "We couldn't load your profile. Please try again.");
      }
      setProfile(data.user);
      setNameInput(data.user.name || "");
      setAssignedAccounts(Array.isArray(data.assignedAccounts) ? data.assignedAccounts : []);
      setAssignedLocations(Array.isArray(data.assignedLocations) ? data.assignedLocations : []);
      setProfileState({ status: "ready" });
    } catch (err: unknown) {
      setProfileState({
        status: "unavailable",
        message: err instanceof Error ? err.message : "We couldn't load your profile.",
      });
    }
  }, []);

  // 2. Fetch Locations
  const fetchLocations = React.useCallback(async () => {
    try {
      setLoadingLocations(true);
      const res = await fetch("/api/locations");
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data.locations)) {
        setLocations(data.locations);
      }
    } catch (err) {
      console.warn("Could not load locations:", err);
    } finally {
      setLoadingLocations(false);
    }
  }, []);

  // 3. Fetch System Settings & Diagnostics
  const fetchSystemData = React.useCallback(async () => {
    try {
      setLoadingSystem(true);
      const res = await fetch("/api/settings/system");
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setSystemData(data);
      }
    } catch (err) {
      console.warn("Could not load system data:", err);
    } finally {
      setLoadingSystem(false);
    }
  }, []);

  // Initial load
  React.useEffect(() => {
    fetchProfile();
    fetchLocations();
    fetchSystemData();

    // Load workstation preferences from localStorage
    try {
      const stored = localStorage.getItem("ebay_workstation_settings");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (typeof parsed.soundEnabled === "boolean") setSoundEnabled(parsed.soundEnabled);
        if (typeof parsed.autoSubmitScanner === "boolean") setAutoSubmitScanner(parsed.autoSubmitScanner);
        if (typeof parsed.scannerDebounce === "string") setScannerDebounce(parsed.scannerDebounce);
        if (parsed.tableDensity === "comfortable" || parsed.tableDensity === "compact") {
          setTableDensity(parsed.tableDensity);
        }
        if (typeof parsed.defaultPageSize === "string") setDefaultPageSize(parsed.defaultPageSize);
        if (typeof parsed.defaultReportRange === "string") setDefaultReportRange(parsed.defaultReportRange);
      }
    } catch {
      // Ignore JSON parse errors
    }
  }, [fetchProfile, fetchLocations, fetchSystemData]);

  // Save profile name
  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) {
      setNameError("Please enter your name.");
      return;
    }
    setSavingName(true);
    setNameError(null);
    setNameSuccess(false);

    try {
      const res = await fetch("/api/user/profile", {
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
      const res = await fetch("/api/user/password", {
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
        throw new Error(data?.error || "We couldn't change your password.");
      }
      setPasswordSuccess(data.message || "Your password has been changed successfully.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: unknown) {
      setPasswordError(err instanceof Error ? err.message : "Password change failed.");
    } finally {
      setUpdatingPassword(false);
    }
  };

  // Web Audio scan test sound
  const playTestScanSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch (err) {
      console.warn("Audio chime test error:", err);
    }
  };

  // Save workstation preferences to localStorage
  const handleSavePreferences = () => {
    try {
      localStorage.setItem(
        "ebay_workstation_settings",
        JSON.stringify({
          soundEnabled,
          autoSubmitScanner,
          scannerDebounce,
          tableDensity,
          defaultPageSize,
          defaultReportRange,
        })
      );
      setPreferencesSaved(true);
      setTimeout(() => setPreferencesSaved(false), 3000);
    } catch (err) {
      console.warn("Could not save to localStorage:", err);
    }
  };

  const handleResetPreferences = () => {
    setSoundEnabled(true);
    setAutoSubmitScanner(true);
    setScannerDebounce("100");
    setTableDensity("comfortable");
    setDefaultPageSize("25");
    setDefaultReportRange("30d");
    try {
      localStorage.removeItem("ebay_workstation_settings");
      setPreferencesSaved(true);
      setTimeout(() => setPreferencesSaved(false), 2000);
    } catch {
      // Ignore
    }
  };

  // Save notification preferences
  const handleSaveNotifications = () => {
    setNotifSaved(true);
    setTimeout(() => setNotifSaved(false), 3000);
  };

  // Add Warehouse Location
  const handleAddLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocationCreateError(null);
    setCreatingLocation(true);

    try {
      const res = await fetch("/api/locations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: newLocCode.trim(),
          name: newLocName.trim(),
          zone: newLocZone,
          locationType: newLocType,
          barcode: newLocBarcode.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "We couldn't save this work area.");
      }

      setOpenAddLocation(false);
      setNewLocCode("");
      setNewLocName("");
      setNewLocBarcode("");
      fetchLocations();
    } catch (err: unknown) {
      setLocationCreateError(err instanceof Error ? err.message : "We couldn't save this work area.");
    } finally {
      setCreatingLocation(false);
    }
  };

  // Admin: Reset user MFA
  const handleAdminResetMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminMfaEmail.trim()) return;
    setAdminMfaLoading(true);
    setAdminMfaMsg(null);

    try {
      const res = await fetch("/api/admin/users/reset-mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: adminMfaEmail.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "We couldn't reset two-step sign-in.");
      setAdminMfaMsg({ type: "success", text: data.message || `Two-step sign-in reset for ${adminMfaEmail}.` });
      setAdminMfaEmail("");
    } catch (err: unknown) {
      setAdminMfaMsg({
        type: "error",
        text: err instanceof Error ? err.message : "We couldn't reset two-step sign-in.",
      });
    } finally {
      setAdminMfaLoading(false);
    }
  };

  // Admin: Deactivate user
  const handleAdminDeactivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminDeactEmail.trim()) return;
    setAdminDeactLoading(true);
    setAdminDeactMsg(null);

    try {
      const res = await fetch("/api/admin/users/deactivate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: adminDeactEmail.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "We couldn't turn off this account.");
      setAdminDeactMsg({ type: "success", text: data.message || `Access turned off for ${adminDeactEmail}.` });
      setAdminDeactEmail("");
    } catch (err: unknown) {
      setAdminDeactMsg({
        type: "error",
        text: err instanceof Error ? err.message : "We couldn't turn off this account.",
      });
    } finally {
      setAdminDeactLoading(false);
    }
  };

  // Filtered locations
  const filteredLocations = locations.filter((loc) => {
    const matchesZone = locationZoneFilter === "ALL" || loc.zone === locationZoneFilter;
    const matchesSearch =
      loc.code.toLowerCase().includes(locationSearch.toLowerCase()) ||
      loc.name.toLowerCase().includes(locationSearch.toLowerCase()) ||
      loc.barcode.toLowerCase().includes(locationSearch.toLowerCase());
    return matchesZone && matchesSearch;
  });

  const loadError = getResourceLoadError(profileState);

  return (
    <AppShell userRole={effectiveRole} userEmail={profile?.email}>
      <div className="mx-auto max-w-7xl space-y-6">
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
            <AlertCircle className="h-5 w-5 shrink-0" />
            <p>{loadError}</p>
          </div>
        )}

        {/* Tab Navigation */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList aria-label="Settings sections" className="grid h-auto w-full grid-cols-2 gap-1 rounded-xl border bg-card p-1.5 sm:grid-cols-3 lg:grid-cols-5">
            <TabsTrigger
              value="profile"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <User className="h-4 w-4" />
              <span>Profile</span>
            </TabsTrigger>
            <TabsTrigger
              value="preferences"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <Sliders className="h-4 w-4" />
              <span>Preferences</span>
            </TabsTrigger>
            <TabsTrigger
              value="notifications"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <Bell className="h-4 w-4" />
              <span>Notifications</span>
            </TabsTrigger>
            <TabsTrigger
              value="locations"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <MapPin className="h-4 w-4" />
              <span>Work areas</span>
            </TabsTrigger>
            <TabsTrigger
              value="system"
              className="min-w-0 justify-center gap-2 whitespace-nowrap px-2 py-2.5 text-xs sm:text-sm"
            >
              <Server className="h-4 w-4" />
              <span>App status</span>
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: Profile & Security */}
          <TabsContent value="profile" className="space-y-5 pt-1">
            <div className="grid gap-5 md:grid-cols-3">
              {/* User Overview Card */}
              <Card className="md:col-span-1">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <User className="h-4 w-4 text-primary" />
                    Your account
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div className="flex items-center gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-base font-bold text-primary-foreground shadow-xs">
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
                        {profile?.role === ROLES.SUPER_ADMIN || profile?.role === ROLES.OPERATIONS_MANAGER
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
                          <Check className="h-4 w-4" />
                          <span>Name saved.</span>
                        </div>
                      )}
                      {nameError && (
                        <div role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive border border-destructive/20">
                          <AlertCircle className="h-4 w-4" />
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
                    <CardFooter className="border-t pt-4">
                      <Button type="submit" size="sm" loading={savingName}>
                        {savingName ? "Saving..." : "Save name"}
                      </Button>
                    </CardFooter>
                  </form>
                </Card>

                {/* Change Password */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-primary" />
                      Change password
                    </CardTitle>
                  </CardHeader>
                  <form onSubmit={handleChangePassword}>
                    <CardContent className="space-y-3.5">
                      {passwordSuccess && (
                        <div role="status" className="flex items-center gap-2 rounded-lg border border-success/20 bg-success/10 p-3 text-xs text-success">
                          <Check className="h-4 w-4" />
                          <span>{passwordSuccess}</span>
                        </div>
                      )}
                      {passwordError && (
                        <div role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive border border-destructive/20">
                          <AlertCircle className="h-4 w-4" />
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
                          <button
                            type="button"
                            onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            aria-label={showCurrentPassword ? "Hide password" : "Show password"}
                          >
                            {showCurrentPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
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
                          <button
                            type="button"
                            onClick={() => setShowNewPassword(!showNewPassword)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            aria-label={showNewPassword ? "Hide password" : "Show password"}
                          >
                            {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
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
                    <CardFooter className="border-t pt-4">
                      <Button type="submit" size="sm" loading={updatingPassword}>
                        {updatingPassword ? "Saving..." : "Save password"}
                      </Button>
                    </CardFooter>
                  </form>
                </Card>

                {/* Two-Factor Authentication Card */}
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-primary" />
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
                            <ShieldCheck className="h-5 w-5" />
                          ) : (
                            <ShieldAlert className="h-5 w-5" />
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

          {/* TAB 2: Workstation & Scanner Preferences */}
          <TabsContent value="preferences" className="space-y-5 pt-1">
            <div className="grid gap-5 md:grid-cols-2">
              {/* Barcode Scanner Setup */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <ScanLine className="h-4 w-4 text-primary" />
                    Barcode scanner
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  {/* Sound on scan toggle */}
                  <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
                    <div className="min-w-0 space-y-1">
                      <label htmlFor="sound-toggle" className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <Volume2 className="h-4 w-4 text-muted-foreground" />
                        Sound when scanning
                      </label>
                      <p className="text-xs text-muted-foreground">
                        Play a short beep after each scan.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={playTestScanSound}
                        className="h-8 shrink-0 gap-1.5 text-xs"
                        title="Test scan sound"
                        aria-label="Test scan sound"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                        Test
                      </Button>
                      <input
                        type="checkbox"
                        checked={soundEnabled}
                        onChange={(e) => setSoundEnabled(e.target.checked)}
                        className="h-4 w-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        id="sound-toggle"
                      />
                    </div>
                  </div>

                  {/* Auto-submit on wedge Enter */}
                  <div className="flex items-center justify-between gap-4 rounded-lg border p-4">
                    <div className="min-w-0 space-y-1">
                      <label htmlFor="auto-submit-toggle" className="text-sm font-medium text-foreground">Submit after scan</label>
                      <p className="text-xs text-muted-foreground">
                        Search or check in an item when the scanner sends Enter.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoSubmitScanner}
                      onChange={(e) => setAutoSubmitScanner(e.target.checked)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      id="auto-submit-toggle"
                    />
                  </div>

                  {/* Scanner Debounce */}
                  <div className="space-y-1.5">
                    <label htmlFor="scanner-wait" className="text-sm font-medium text-foreground">
                      Wait after each scan
                    </label>
                    <Select value={scannerDebounce} onValueChange={setScannerDebounce}>
                      <SelectTrigger id="scanner-wait" className="w-full">
                        <SelectValue placeholder="Choose a wait time" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="50">50 ms · Fast scanners</SelectItem>
                        <SelectItem value="100">100 ms · USB scanners</SelectItem>
                        <SelectItem value="250">250 ms · Bluetooth</SelectItem>
                        <SelectItem value="500">500 ms · Phone camera</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>

              {/* Display & Interface Preferences */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Laptop className="h-4 w-4 text-primary" />
                    Display
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  {/* Theme Mode */}
                  <div className="space-y-2">
                    <label id="theme-label" className="text-sm font-medium text-foreground">Color theme</label>
                    <div role="group" aria-labelledby="theme-label" className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        aria-pressed={theme === "light"}
                        onClick={() => setTheme("light")}
                        className={`flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-lg border p-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                          theme === "light"
                            ? "border-primary bg-primary/10 text-primary ring-1 ring-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <Sun className="h-4 w-4" />
                        <span>Light</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={theme === "dark"}
                        onClick={() => setTheme("dark")}
                        className={`flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-lg border p-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                          theme === "dark"
                            ? "border-primary bg-primary/10 text-primary ring-1 ring-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <Moon className="h-4 w-4" />
                        <span>Dark</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={theme === "system"}
                        onClick={() => setTheme("system")}
                        className={`flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-lg border p-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                          theme === "system"
                            ? "border-primary bg-primary/10 text-primary ring-1 ring-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <Laptop className="h-4 w-4" />
                        <span>System</span>
                      </button>
                    </div>
                  </div>

                  {/* Table Row Density */}
                  <div className="space-y-2">
                    <label id="density-label" className="text-sm font-medium text-foreground">List spacing</label>
                    <div role="group" aria-labelledby="density-label" className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        aria-pressed={tableDensity === "comfortable"}
                        onClick={() => setTableDensity("comfortable")}
                        className={`min-h-11 rounded-lg border p-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                          tableDensity === "comfortable"
                            ? "border-primary bg-primary/10 text-primary ring-1 ring-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <span>Roomy</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={tableDensity === "compact"}
                        onClick={() => setTableDensity("compact")}
                        className={`min-h-11 rounded-lg border p-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                          tableDensity === "compact"
                            ? "border-primary bg-primary/10 text-primary ring-1 ring-primary"
                            : "border-border hover:bg-muted text-muted-foreground"
                        }`}
                      >
                        <span>Compact</span>
                      </button>
                    </div>
                  </div>

                  {/* Items per Page */}
                  <div className="space-y-1.5">
                    <label htmlFor="page-size" className="text-sm font-medium text-foreground">
                      Items per page
                    </label>
                    <Select value={defaultPageSize} onValueChange={setDefaultPageSize}>
                      <SelectTrigger id="page-size" className="w-full">
                        <SelectValue placeholder="Select page size" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="10">10 items</SelectItem>
                        <SelectItem value="25">25 items</SelectItem>
                        <SelectItem value="50">50 items</SelectItem>
                        <SelectItem value="100">100 items</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Default Date Range */}
                  <div className="space-y-1.5">
                    <label htmlFor="report-range" className="text-sm font-medium text-foreground">
                      Report date range
                    </label>
                    <Select value={defaultReportRange} onValueChange={setDefaultReportRange}>
                      <SelectTrigger id="report-range" className="w-full">
                        <SelectValue placeholder="Select report date range" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="7d">Last 7 days</SelectItem>
                        <SelectItem value="30d">Last 30 days</SelectItem>
                        <SelectItem value="month">Current month</SelectItem>
                        <SelectItem value="ytd">Year to date</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Save preferences bar */}
            <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                {preferencesSaved && (
                  <span role="status" className="flex items-center gap-1 text-sm text-success">
                    <Check className="h-4 w-4" />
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
                  <Bell className="h-4 w-4 text-primary" />
                  Notifications
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {notifSaved && (
                  <div role="status" className="flex items-center gap-2 rounded-lg border border-success/20 bg-success/10 p-3 text-xs text-success">
                    <Check className="h-4 w-4" />
                    <span>Notification settings saved.</span>
                  </div>
                )}

                <div className="divide-y">
                  {/* Intake Alert */}
                  <div className="flex items-center justify-between gap-4 py-3 first:pt-0">
                    <div className="min-w-0 space-y-1">
                      <label htmlFor="notification-intake" className="text-sm font-medium text-foreground">Return check-in</label>
                      <p className="text-xs text-muted-foreground">
                        Packages marked delivered.
                      </p>
                    </div>
                    <input
                      id="notification-intake"
                      type="checkbox"
                      checked={notifIntake}
                      onChange={(e) => setNotifIntake(e.target.checked)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
                    <input
                      id="notification-discrepancy"
                      type="checkbox"
                      checked={notifDiscrepancy}
                      onChange={(e) => setNotifDiscrepancy(e.target.checked)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
                    <input
                      id="notification-approvals"
                      type="checkbox"
                      checked={notifApprovals}
                      onChange={(e) => setNotifApprovals(e.target.checked)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
                    <input
                      id="notification-shipping"
                      type="checkbox"
                      checked={notifShipping}
                      onChange={(e) => setNotifShipping(e.target.checked)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
                    <input
                      id="notification-security"
                      type="checkbox"
                      checked={notifSecurity}
                      onChange={(e) => setNotifSecurity(e.target.checked)}
                      className="h-4 w-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    />
                  </div>
                </div>

                {/* Delivery Channels */}
                <div className="space-y-3 border-t pt-4">
                  <p className="text-sm font-medium text-foreground">Where to get updates</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/40">
                      <input
                        type="checkbox"
                        checked={channelInApp}
                        onChange={(e) => setChannelInApp(e.target.checked)}
                        className="h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      />
                      <div>
                        <p className="text-sm font-medium text-foreground">In the app</p>
                        <p className="text-xs text-muted-foreground">Show updates in the top menu.</p>
                      </div>
                    </label>
                    <label className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/40">
                      <input
                        type="checkbox"
                        checked={channelEmail}
                        onChange={(e) => setChannelEmail(e.target.checked)}
                        className="h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      />
                      <div>
                        <p className="text-sm font-medium text-foreground">Daily email</p>
                        <p className="text-xs text-muted-foreground">Morning summary of pending work.</p>
                      </div>
                    </label>
                  </div>
                </div>
              </CardContent>
              <CardFooter className="border-t pt-4">
                <Button size="sm" onClick={handleSaveNotifications}>
                  Save notification settings
                </Button>
              </CardFooter>
            </Card>
          </TabsContent>

          {/* TAB 4: Warehouse Facilities & Locations */}
          <TabsContent value="locations" className="space-y-5 pt-1">
            <Card>
              <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 text-primary" />
                    Work areas
                  </CardTitle>
                </div>
                {canManageLocations && (
                  <Button size="sm" onClick={() => setOpenAddLocation(true)} className="gap-1.5 shrink-0">
                    <Plus className="h-4 w-4" />
                    Add work area
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Search & Filter */}
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      aria-label="Search work areas"
                      placeholder="Search by code, name, or barcode"
                      value={locationSearch}
                      onChange={(e) => setLocationSearch(e.target.value)}
                      className="pl-9 h-9"
                    />
                  </div>
                  <Select value={locationZoneFilter} onValueChange={setLocationZoneFilter}>
                    <SelectTrigger aria-label="Filter work areas" className="h-9 w-full sm:w-56">
                      <SelectValue placeholder="Filter by area" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All work areas</SelectItem>
                      <SelectItem value="RECEIVING">Check-in</SelectItem>
                      <SelectItem value="INSPECTION">Item checks</SelectItem>
                      <SelectItem value="AVAILABLE_STOCK">Available stock</SelectItem>
                      <SelectItem value="REPAIR">Repair</SelectItem>
                      <SelectItem value="VENDOR_RETURNS">Supplier returns</SelectItem>
                      <SelectItem value="SCRAP">Disposal</SelectItem>
                      <SelectItem value="HOLD">Set aside</SelectItem>
                      <SelectItem value="SHIPPING">Shipping</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Table */}
                <div className="rounded-lg border">
                  <Table caption="Work areas">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Code</TableHead>
                        <TableHead>Name</TableHead>
                        <TableHead>Area</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Barcode</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {loadingLocations ? (
                        <TableSkeletonRows columns={6} label="Loading work areas" />
                      ) : filteredLocations.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                            No work areas found.
                          </TableCell>
                        </TableRow>
                      ) : (
                        filteredLocations.map((loc) => (
                          <TableRow key={loc.id}>
                            <TableCell className="font-mono text-xs font-semibold text-foreground">
                              {loc.code}
                            </TableCell>
                            <TableCell className="font-medium">{loc.name}</TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs">
                                {formatDisplayValue(loc.zone)}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {formatDisplayValue(loc.locationType)}
                            </TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">
                              {loc.barcode || `LOC-${loc.code}`}
                            </TableCell>
                            <TableCell>
                              <Badge variant="success" className="text-xs">
                                Active
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>

            {/* Modal: Add Location Dialog */}
            <Dialog open={openAddLocation} onOpenChange={setOpenAddLocation}>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-primary" />
                    Add work area
                  </DialogTitle>
                </DialogHeader>
                <form onSubmit={handleAddLocation} className="space-y-4">
                  {locationCreateError && (
                    <div role="alert" className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                      <AlertCircle className="h-4 w-4" />
                      <span>{locationCreateError}</span>
                    </div>
                  )}

                  <div className="grid gap-1.5">
                    <label htmlFor="location-code" className="text-sm font-medium text-foreground">Code</label>
                    <Input
                      id="location-code"
                      value={newLocCode}
                      onChange={(e) => setNewLocCode(e.target.value.toUpperCase())}
                      placeholder="BIN-A1-02"
                      required
                    />
                  </div>

                  <div className="grid gap-1.5">
                    <label htmlFor="location-name" className="text-sm font-medium text-foreground">Area name</label>
                    <Input
                      id="location-name"
                      value={newLocName}
                      onChange={(e) => setNewLocName(e.target.value)}
                      placeholder="Aisle 1 Storage Bin 02"
                      required
                    />
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <label htmlFor="location-zone" className="text-sm font-medium text-foreground">Area</label>
                      <Select value={newLocZone} onValueChange={setNewLocZone}>
                        <SelectTrigger id="location-zone">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="RECEIVING">Check-in</SelectItem>
                          <SelectItem value="INSPECTION">Item checks</SelectItem>
                          <SelectItem value="AVAILABLE_STOCK">Available stock</SelectItem>
                          <SelectItem value="REPAIR">Repair</SelectItem>
                          <SelectItem value="VENDOR_RETURNS">Supplier returns</SelectItem>
                          <SelectItem value="SCRAP">Disposal</SelectItem>
                          <SelectItem value="HOLD">Set aside</SelectItem>
                          <SelectItem value="SHIPPING">Shipping</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="grid gap-1.5">
                      <label htmlFor="location-type" className="text-sm font-medium text-foreground">Type</label>
                      <Select value={newLocType} onValueChange={setNewLocType}>
                        <SelectTrigger id="location-type">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="RECEIVING">Check-in</SelectItem>
                          <SelectItem value="INSPECTION">Item checks</SelectItem>
                          <SelectItem value="AVAILABLE_STOCK">Available stock</SelectItem>
                          <SelectItem value="REPAIR">Repair</SelectItem>
                          <SelectItem value="VENDOR_RETURNS">Supplier returns</SelectItem>
                          <SelectItem value="SCRAP">Disposal</SelectItem>
                          <SelectItem value="HOLD">Set aside</SelectItem>
                          <SelectItem value="SHIPPING_DISPATCH">Shipping</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid gap-1.5">
                    <label htmlFor="location-barcode" className="text-sm font-medium text-foreground">
                      Barcode (optional)
                    </label>
                    <Input
                      id="location-barcode"
                      value={newLocBarcode}
                      onChange={(e) => setNewLocBarcode(e.target.value.toUpperCase())}
                      placeholder="Auto-generated"
                    />
                  </div>

                  <DialogFooter className="pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setOpenAddLocation(false)}
                      disabled={creatingLocation}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" loading={creatingLocation}>
                      {creatingLocation ? "Saving..." : "Save work area"}
                    </Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </TabsContent>

          {/* TAB 5: System & Compliance */}
          <TabsContent value="system" className="space-y-5 pt-1">
            {/* System Diagnostics */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardContent className="p-4 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">App data</p>
                    <p className="flex items-center gap-1.5 text-sm font-semibold">
                      <span
                        className={`inline-block h-2 w-2 rounded-full ${
                          systemData?.services.database === "healthy"
                            ? "bg-success"
                            : systemData?.services.database === "unhealthy"
                              ? "bg-destructive"
                              : "bg-muted-foreground/40"
                        }`}
                      />
                      {systemData?.services.database === "healthy"
                        ? "Online"
                        : systemData?.services.database === "unhealthy"
                          ? "Unavailable"
                          : "Checking…"}
                    </p>
                  </div>
                  <Database className="h-6 w-6 text-muted-foreground opacity-70" />
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">Sign-in</p>
                    <p className="flex items-center gap-1.5 text-sm font-semibold">
                      <span
                        className={`inline-block h-2 w-2 rounded-full ${
                          systemData?.services.redis === "healthy"
                            ? "bg-success"
                            : systemData?.services.redis === "unhealthy"
                              ? "bg-destructive"
                              : "bg-muted-foreground/40"
                        }`}
                      />
                      {systemData?.services.redis === "healthy"
                        ? "Online"
                        : systemData?.services.redis === "unhealthy"
                          ? "Unavailable"
                          : "Checking…"}
                    </p>
                  </div>
                  <Activity className="h-6 w-6 text-muted-foreground opacity-70" />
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
                  <Server className="h-6 w-6 text-muted-foreground opacity-70" />
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-muted-foreground">Running for</p>
                    <p className="text-sm font-semibold text-foreground">
                      {systemData?.system.uptimeSeconds !== undefined
                        ? `${Math.floor(systemData.system.uptimeSeconds / 60)} min`
                        : "Checking…"}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={fetchSystemData}
                    loading={loadingSystem}
                    aria-label="Refresh status"
                    className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  >
                    {!loadingSystem && <RefreshCw className="h-4 w-4" />}
                  </Button>
                </CardContent>
              </Card>
            </div>

            {/* Operational Summary counts for privileged roles */}
            {isManagerOrAdmin && systemData?.counts && (
              <Card>
                <CardHeader>
                  <CardTitle>Totals</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
                    <div className="rounded-lg border p-3">
                      <p className="type-metric-value text-foreground">
                        {systemData.counts.usersCount ?? "—"}
                      </p>
                      <p className="text-xs text-muted-foreground">Users</p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="type-metric-value text-foreground">
                        {systemData.counts.ebayAccountsCount ?? "—"}
                      </p>
                      <p className="text-xs text-muted-foreground">eBay accounts</p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="type-metric-value text-foreground">
                        {systemData.counts.locationsCount ?? "—"}
                      </p>
                      <p className="text-xs text-muted-foreground">Work areas</p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="type-metric-value text-primary">
                        {systemData.counts.activeRmasCount ?? "—"}
                      </p>
                      <p className="text-xs text-muted-foreground">Open returns</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Approval rules */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCheck2 className="h-4 w-4 text-primary" />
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

            {/* Super Admin Emergency Tools */}
            {isSuperAdmin && (
              <Card className="border-destructive/30 bg-destructive/5">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-destructive">
                    <ShieldAlert className="h-4 w-4" />
                    Administrator tools
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-5">
                  {/* Reset User 2FA */}
                  <form onSubmit={handleAdminResetMfa} className="space-y-3">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-foreground">Reset two-step sign-in</p>
                      <p className="text-xs text-muted-foreground">
                        Signs this person out and lets them set up two-step sign-in again.
                      </p>
                    </div>
                    {adminMfaMsg && (
                      <div
                        role={adminMfaMsg.type === "error" ? "alert" : "status"}
                        className={`rounded-lg p-2.5 text-xs ${
                          adminMfaMsg.type === "success"
                            ? "bg-success/10 text-success border border-success/20"
                            : "bg-destructive/10 text-destructive border border-destructive/20"
                        }`}
                      >
                        {adminMfaMsg.text}
                      </div>
                    )}
                    <div className="flex gap-2 max-w-md">
                      <Input
                        aria-label="User email for sign-in reset"
                        type="email"
                        placeholder="person@example.com"
                        value={adminMfaEmail}
                        onChange={(e) => setAdminMfaEmail(e.target.value)}
                        className="h-10 text-sm"
                        required
                      />
                      <Button
                        type="submit"
                        variant="destructive"
                        size="sm"
                        loading={adminMfaLoading}
                        className="shrink-0"
                      >
                        {adminMfaLoading ? "Resetting…" : "Reset"}
                      </Button>
                    </div>
                  </form>

                  {/* Deactivate User */}
                  <form onSubmit={handleAdminDeactivate} className="border-t pt-4 space-y-3">
                    <div className="space-y-1">
                      <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <UserX className="h-4 w-4 text-destructive" />
                        Turn off sign-in access
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Signs the person out and prevents them from signing in again.
                      </p>
                    </div>
                    {adminDeactMsg && (
                      <div
                        role={adminDeactMsg.type === "error" ? "alert" : "status"}
                        className={`rounded-lg p-2.5 text-xs ${
                          adminDeactMsg.type === "success"
                            ? "bg-success/10 text-success border border-success/20"
                            : "bg-destructive/10 text-destructive border border-destructive/20"
                        }`}
                      >
                        {adminDeactMsg.text}
                      </div>
                    )}
                    <div className="flex gap-2 max-w-md">
                      <Input
                        aria-label="User email to turn off access for"
                        type="email"
                        placeholder="person@example.com"
                        value={adminDeactEmail}
                        onChange={(e) => setAdminDeactEmail(e.target.value)}
                        className="h-10 text-sm"
                        required
                      />
                      <Button
                        type="submit"
                        variant="destructive"
                        size="sm"
                        loading={adminDeactLoading}
                        className="shrink-0"
                      >
                        {adminDeactLoading ? "Turning off…" : "Turn off access"}
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </AppShell>
  );
}
