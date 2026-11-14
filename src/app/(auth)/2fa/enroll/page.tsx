"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/auth-client";
import { Key, Copy, Check, Download, AlertCircle, Loader2, Eye, EyeOff, Lock } from "lucide-react";
import QRCode from "qrcode";

export default function TwoFactorEnrollPage() {
  const router = useRouter();
  const [password, setPassword] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [totpSecret, setTotpSecret] = useState<string>("");
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [verificationCode, setVerificationCode] = useState<string>("");
  const [copiedSecret, setCopiedSecret] = useState<boolean>(false);
  const [copiedBackupCodes, setCopiedBackupCodes] = useState<boolean>(false);
  const [codesSavedConfirmed, setCodesSavedConfirmed] = useState<boolean>(false);
  const [enrollmentStep, setEnrollmentStep] = useState<"PASSWORD" | "SETUP" | "BACKUP_CODES">("PASSWORD");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const handleStartEnrollment = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const res = await authClient.twoFactor.enable({ password, method: "totp" });

      if (res.error) {
        setError(res.error.message || "Check your password and try again.");
        return;
      }

      if (!res.data || res.data.method !== "totp") {
        setError("Couldn't start setup. Try again.");
        return;
      }

      const { totpURI, backupCodes: generatedBackupCodes } = res.data;
      const match = totpURI.match(/secret=([A-Z0-9]+)/i);
      if (match?.[1]) setTotpSecret(match[1]);
      setBackupCodes(generatedBackupCodes || []);
      setPassword("");
      setEnrollmentStep("SETUP");

      const qrUrl = await QRCode.toDataURL(totpURI, {
        width: 240,
        margin: 2,
        color: { dark: "#020617", light: "#ffffff" },
      });
      setQrCodeDataUrl(qrUrl);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Couldn't start setup. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleCopySecret = () => {
    if (totpSecret) {
      navigator.clipboard.writeText(totpSecret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2500);
    }
  };

  const handleCopyBackupCodes = () => {
    if (backupCodes.length > 0) {
      navigator.clipboard.writeText(backupCodes.join("\n"));
      setCopiedBackupCodes(true);
      setTimeout(() => setCopiedBackupCodes(false), 2500);
    }
  };

  const handleDownloadBackupCodes = () => {
    const textContent = `EBAY MANAGEMENT\nSIGN-IN BACKUP CODES\nCreated: ${new Date().toISOString()}\n\n${backupCodes.map((code, idx) => `${idx + 1}. ${code}`).join("\n")}\n\nKeep these codes somewhere safe. Each code works once.`;
    const blob = new Blob([textContent], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ebay-management-backup-codes-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVerifyEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verificationCode.length !== 6) {
      setError("Enter the 6-digit code from your sign-in app.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await authClient.twoFactor.verifyTotp({
        code: verificationCode.trim(),
      });

      if (res.error) {
        setError(
          res.error.message ||
            "That code didn't work. Check your sign-in app's time and try again."
        );
        setLoading(false);
        return;
      }

      setEnrollmentStep("BACKUP_CODES");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Couldn't verify that code. Check it and try again.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleFinishEnrollment = () => {
    if (!codesSavedConfirmed) {
      setError("Save your backup codes before continuing.");
      return;
    }
    router.push("/");
  };

  return (
    <div className="rounded-xl border bg-card p-6 text-card-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8 dark:shadow-none">
      <div className="mb-6 text-center">
        <h1 className="type-auth-title">Set up two-step sign-in</h1>
      </div>

      {error && (
        <div role="alert" className="mb-5 flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {enrollmentStep === "PASSWORD" ? (
        <form onSubmit={handleStartEnrollment} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-foreground" htmlFor="password">
              Password
            </label>
            <div className="relative">
              <Lock aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-lg border border-input bg-background py-2.5 pl-10 pr-10 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 transition-colors"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-3 top-3 rounded-sm text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
          <div className="flex flex-col gap-2 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {loading ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : null}
              <span>{loading ? "Checking password…" : "Continue"}</span>
            </button>
            <button
              type="button"
              onClick={() => router.push("/")}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-input bg-background px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              Skip for now
            </button>
          </div>
        </form>
      ) : enrollmentStep === "SETUP" ? (
        <div className="space-y-6">
          <div className="flex flex-col items-center">
            <span className="mb-2 text-sm font-medium text-foreground">
              1. Scan this code with your sign-in app
            </span>
            <div className="rounded-lg border bg-qr-surface p-3 text-qr-foreground">
              {loading && !qrCodeDataUrl ? (
                <div className="h-48 w-48 flex items-center justify-center">
                  <Loader2 className="h-8 w-8 animate-spin text-qr-foreground" />
                </div>
              ) : qrCodeDataUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={qrCodeDataUrl}
                  alt="Sign-in setup code"
                  width={192}
                  height={192}
                  className="h-48 w-48 object-contain"
                />
              ) : (
                  <p className="flex h-48 w-48 items-center justify-center p-4 text-center text-xs text-qr-foreground">
                  This code isn&apos;t available. Use the setup key below instead.
                </p>
              )}
            </div>
          </div>

          <div className="rounded-lg border bg-muted/50 p-3">
            <div className="flex items-center justify-between mb-1">
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <Key aria-hidden="true" className="h-4 w-4" /> Setup key
              </span>
              <button
                type="button"
                onClick={handleCopySecret}
                className="flex items-center gap-1 rounded-sm text-xs text-primary transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {copiedSecret ? (
                  <Check aria-hidden="true" className="h-4 w-4 text-success" />
                ) : (
                  <Copy aria-hidden="true" className="h-4 w-4" />
                )}
                {copiedSecret ? "Copied" : "Copy key"}
              </button>
            </div>
            <p className="break-all font-mono text-xs text-foreground select-all">
              {totpSecret}
            </p>
          </div>

          <form onSubmit={handleVerifyEnrollment} className="space-y-4">
            <div>
              <label htmlFor="code" className="mb-1.5 block text-sm font-medium text-center">
                2. Enter the 6-digit code from your sign-in app
              </label>
              <input
                id="code"
                name="code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ""))}
                className="w-full rounded-lg border border-input bg-background py-2.5 text-center font-mono text-2xl tracking-[0.4em] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                autoComplete="one-time-code"
                required
              />
            </div>

            <div className="flex flex-col gap-2 pt-2">
              <button
                type="submit"
                disabled={loading || verificationCode.length !== 6}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
              >
                {loading ? (
                  <>
                    <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                    <span>Checking your code…</span>
                  </>
                ) : (
                  <span>Verify code</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => router.push("/")}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-input bg-background px-4 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Skip for now
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-lg border border-success/20 bg-success/10 p-3 text-sm text-success">
            <span className="font-medium">Two-step sign-in is ready.</span> Save these codes somewhere safe. Use each code once if you can&apos;t access your sign-in app.
          </div>

          <div className="rounded-lg border bg-muted/50 p-4">
            <div className="grid grid-cols-2 gap-2 text-center">
              {backupCodes.map((code, idx) => (
                <div
                  key={idx}
                  className="rounded border bg-background px-2 py-1.5 font-mono text-xs text-foreground select-all"
                >
                  {code}
                </div>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleCopyBackupCodes}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-input bg-secondary px-3 py-2 text-xs font-medium text-secondary-foreground transition-colors hover:bg-secondary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {copiedBackupCodes ? (
                <Check aria-hidden="true" className="h-4 w-4 text-success" />
              ) : (
                <Copy aria-hidden="true" className="h-4 w-4" />
              )}
              {copiedBackupCodes ? "Copied" : "Copy codes"}
            </button>
            <button
              type="button"
              onClick={handleDownloadBackupCodes}
              className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-input bg-secondary px-3 py-2 text-xs font-medium text-secondary-foreground transition-colors hover:bg-secondary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Download aria-hidden="true" className="h-4 w-4" />
              <span>Download backup codes</span>
            </button>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 pt-2 text-sm text-secondary-foreground">
            <input
              type="checkbox"
              checked={codesSavedConfirmed}
              onChange={(e) => setCodesSavedConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
            <span>
              I saved these backup codes somewhere safe.
            </span>
          </label>

          <button
            type="button"
            onClick={handleFinishEnrollment}
            disabled={!codesSavedConfirmed}
            className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
          >
            Continue to dashboard
          </button>
        </div>
      )}
    </div>
  );
}
