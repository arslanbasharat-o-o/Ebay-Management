"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/auth-client";
import { ShieldCheck, KeyRound, AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import Link from "next/link";

export default function TwoFactorVerifyPage() {
  const router = useRouter();
  const [code, setCode] = useState<string>("");
  const [useBackupCode, setUseBackupCode] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      let res;
      if (useBackupCode) {
        res = await authClient.twoFactor.verifyBackupCode({
          code: code.trim(),
        });
      } else {
        res = await authClient.twoFactor.verifyTotp({
          code: code.trim(),
        });
      }

      if (res.error) {
        setError(res.error.message || "Invalid authentication code. Please try again.");
        setLoading(false);
        return;
      }

      // Successful verification upgrades session and routes to operations dashboard
      router.push("/");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Authentication failed.";
      setError(msg);
      setLoading(false);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl shadow-2xl p-6 sm:p-8 backdrop-blur-sm">
      <div className="text-center mb-6">
        <div className="inline-flex items-center justify-center h-12 w-12 rounded-full bg-blue-900/50 text-blue-400 mb-3 border border-blue-700/50">
          <ShieldCheck className="h-6 w-6 text-blue-400" />
        </div>
        <h1 className="text-xl font-bold text-white tracking-tight">Verify sign-in</h1>
        <p className="text-xs text-slate-400 mt-1">
          {useBackupCode
            ? "Enter one of your backup codes."
            : "Enter the 6-digit code from your authenticator app."}
        </p>
      </div>

      {error && (
        <div className="mb-5 p-3 bg-red-950/50 border border-red-800 rounded-lg text-red-300 text-xs flex items-center space-x-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2 text-center"
            htmlFor="code"
          >
            {useBackupCode ? "Backup code" : "Authenticator code"}
          </label>
          <input
            id="code"
            name="code"
            type="text"
            autoFocus
            autoComplete="one-time-code"
            inputMode={useBackupCode ? "text" : "numeric"}
            pattern={useBackupCode ? undefined : "[0-9]*"}
            maxLength={useBackupCode ? 12 : 6}
            value={code}
            onChange={(e) =>
              setCode(useBackupCode ? e.target.value : e.target.value.replace(/\D/g, ""))
            }
            placeholder={useBackupCode ? "ABCD1234EF" : "123456"}
            className="w-full text-center font-mono text-2xl tracking-[0.4em] py-3 bg-slate-950 border border-slate-700 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
            required
          />
        </div>

        <button
          type="submit"
          disabled={loading || (useBackupCode ? code.length < 8 : code.length !== 6)}
          className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-medium py-2.5 px-4 rounded-lg text-sm transition-colors flex items-center justify-center space-x-2 shadow-lg shadow-blue-900/30"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-white" />
              <span>Verifying Code...</span>
            </>
          ) : (
            <span>Verify code</span>
          )}
        </button>

        <div className="pt-3 border-t border-slate-800 flex flex-col space-y-2 text-center">
          <button
            type="button"
            onClick={() => {
              setUseBackupCode(!useBackupCode);
              setCode("");
              setError(null);
            }}
            className="text-xs text-blue-400 hover:text-blue-300 inline-flex items-center justify-center gap-1 transition-colors"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {useBackupCode
              ? "Use authenticator app"
              : "Use a backup code"}
          </button>

          <Link
            href="/login"
            className="text-xs text-slate-400 hover:text-slate-300 inline-flex items-center justify-center gap-1 transition-colors pt-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Sign In
          </Link>
        </div>
      </form>
    </div>
  );
}
