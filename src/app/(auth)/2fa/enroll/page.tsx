"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/auth-client";
import { Key, Copy, Check, Download, AlertCircle, ShieldAlert, Loader2 } from "lucide-react";
import QRCode from "qrcode";

export default function TwoFactorEnrollPage() {
  const router = useRouter();
  const [password, setPassword] = useState<string>("");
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
        setError("Could not start authenticator setup. Try again.");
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
      setError(err instanceof Error ? err.message : "Could not start authenticator setup.");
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
    const textContent = `TX PARTS\nSIGN-IN BACKUP CODES\nCreated: ${new Date().toISOString()}\n\n${backupCodes.map((code, idx) => `${idx + 1}. ${code}`).join("\n")}\n\nKeep these codes somewhere safe. Each code works once.`;
    const blob = new Blob([textContent], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `txparts-backup-codes-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVerifyEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verificationCode.length !== 6) {
      setError("Please enter the complete 6-digit verification code from your authenticator app.");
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
            "Invalid verification code. Please ensure your device clock is synchronized."
        );
        setLoading(false);
        return;
      }

      setEnrollmentStep("BACKUP_CODES");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to verify enrollment code.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleFinishEnrollment = () => {
    if (!codesSavedConfirmed) {
      setError("You must acknowledge that you have safely stored your backup codes before proceeding.");
      return;
    }
    router.push("/");
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl shadow-2xl p-6 sm:p-8 backdrop-blur-sm max-w-lg w-full">
      <div className="text-center mb-6">
        <div className="inline-flex items-center justify-center h-12 w-12 rounded-full bg-blue-900/50 text-blue-400 mb-3 border border-blue-700/50">
          <ShieldAlert className="h-6 w-6 text-blue-400" />
        </div>
        <h1 className="text-xl font-bold text-white tracking-tight">Set up two-factor authentication</h1>
        <p className="text-xs text-slate-400 mt-1">
          Two-factor authentication is required for every account.
        </p>
      </div>

      {error && (
        <div className="mb-5 p-3 bg-red-950/50 border border-red-800 rounded-lg text-red-300 text-xs flex items-center space-x-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {enrollmentStep === "PASSWORD" ? (
        <form onSubmit={handleStartEnrollment} className="space-y-4">
          <p className="text-sm text-slate-300">
            Confirm your password, then scan a QR code with your authenticator app.
          </p>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
          </div>
          <button
            type="submit"
            disabled={loading || !password}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-800"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            <span>{loading ? "Checking password..." : "Continue"}</span>
          </button>
        </form>
      ) : enrollmentStep === "SETUP" ? (
        <div className="space-y-6">
          <div className="flex flex-col items-center">
            <span className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
              1. Scan the QR code
            </span>
            <div className="bg-white p-3 rounded-lg shadow-inner">
              {loading && !qrCodeDataUrl ? (
                <div className="h-48 w-48 flex items-center justify-center">
                  <Loader2 className="h-8 w-8 animate-spin text-slate-800" />
                </div>
              ) : qrCodeDataUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={qrCodeDataUrl}
                  alt="Authenticator setup QR code"
                  className="h-48 w-48 object-contain"
                />
              ) : (
                <p className="h-48 w-48 p-4 flex items-center justify-center text-center text-xs text-slate-700">
                  QR code unavailable. Enter the setup key below.
                </p>
              )}
            </div>
            <p className="text-[11px] text-slate-400 mt-2 text-center max-w-xs">
              Open Google Authenticator, 1Password, or Microsoft Authenticator and scan this code.
            </p>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-lg p-3">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-slate-400 flex items-center gap-1.5">
                <Key className="h-3.5 w-3.5 text-slate-400" /> Setup key
              </span>
              <button
                type="button"
                onClick={handleCopySecret}
                className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1"
              >
                {copiedSecret ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedSecret ? "Copied" : "Copy key"}
              </button>
            </div>
            <p className="font-mono text-xs text-slate-200 tracking-wider break-all select-all">
              {totpSecret}
            </p>
          </div>

          <form onSubmit={handleVerifyEnrollment} className="space-y-4">
            <div>
              <label htmlFor="code" className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5 text-center">
                2. Enter the 6-digit code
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
                placeholder="123456"
                className="w-full text-center font-mono text-2xl tracking-[0.4em] py-2.5 bg-slate-950 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                autoComplete="one-time-code"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loading || verificationCode.length !== 6}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:cursor-not-allowed text-white font-medium py-2.5 px-4 rounded-lg text-sm transition-colors flex items-center justify-center space-x-2 shadow-lg shadow-blue-900/30"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-white" />
                  <span>Checking code...</span>
                </>
              ) : (
                <span>Verify code</span>
              )}
            </button>
          </form>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 rounded-lg text-emerald-300 text-xs">
            <strong>Two-factor authentication is on.</strong> Save these backup codes. Each code works once if you lose access to your authenticator.
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-lg p-4">
            <div className="grid grid-cols-2 gap-2 text-center">
              {backupCodes.map((code, idx) => (
                <div
                  key={idx}
                  className="font-mono text-xs bg-slate-900 text-slate-200 py-1.5 px-2 rounded border border-slate-800 select-all"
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
              className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium py-2 px-3 rounded-lg border border-slate-700 flex items-center justify-center gap-1.5 transition-colors"
            >
              {copiedBackupCodes ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedBackupCodes ? "Copied" : "Copy codes"}
            </button>
            <button
              type="button"
              onClick={handleDownloadBackupCodes}
              className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium py-2 px-3 rounded-lg border border-slate-700 flex items-center justify-center gap-1.5 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download codes</span>
            </button>
          </div>

          <label className="flex items-start space-x-2.5 text-xs text-slate-300 cursor-pointer pt-2">
            <input
              type="checkbox"
              checked={codesSavedConfirmed}
              onChange={(e) => setCodesSavedConfirmed(e.target.checked)}
              className="h-4 w-4 mt-0.5 rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-blue-500"
            />
            <span>
              I saved these backup codes somewhere safe.
            </span>
          </label>

          <button
            type="button"
            onClick={handleFinishEnrollment}
            disabled={!codesSavedConfirmed}
            className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-medium py-2.5 px-4 rounded-lg text-sm transition-colors shadow-lg shadow-emerald-900/30"
          >
            Continue to dashboard
          </button>
        </div>
      )}
    </div>
  );
}
