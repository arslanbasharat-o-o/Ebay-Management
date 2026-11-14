"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/auth-client";
import { KeyRound, AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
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
        setError(res.error.message || "That code didn't work. Check it and try again.");
        setLoading(false);
        return;
      }

      // Successful verification upgrades session and routes to operations dashboard
      router.push("/");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Couldn't verify your sign-in. Try again.";
      setError(msg);
      setLoading(false);
    }
  };

  return (
    <div className="rounded-xl border bg-card p-6 text-card-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8 dark:shadow-none">
      <div className="mb-6 text-center">
        <h1 className="type-auth-title">Confirm it&apos;s you</h1>
      </div>

      {error && (
        <div role="alert" className="mb-5 flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            className="mb-2 block text-sm font-medium text-center"
            htmlFor="code"
          >
            {useBackupCode ? "Backup code" : "Sign-in app code"}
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
            className="w-full rounded-lg border border-input bg-background py-3 text-center font-mono text-2xl tracking-[0.4em] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 transition-colors"
            required
          />
        </div>

        <button
          type="submit"
          disabled={loading || (useBackupCode ? code.length < 8 : code.length !== 6)}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
        >
          {loading ? (
            <>
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              <span>Checking code…</span>
            </>
          ) : (
            <span>Continue</span>
          )}
        </button>

        <div className="flex flex-col space-y-2 border-t pt-3 text-center">
          <button
            type="button"
            onClick={() => {
              setUseBackupCode(!useBackupCode);
              setCode("");
              setError(null);
            }}
            className="inline-flex items-center justify-center gap-1 text-sm text-primary transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <KeyRound aria-hidden="true" className="h-4 w-4" />
            {useBackupCode
              ? "Use your sign-in app"
              : "Use a backup code"}
          </button>

          <Link
            href="/login"
            className="inline-flex items-center justify-center gap-1 pt-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            Back to sign in
          </Link>
        </div>
      </form>
    </div>
  );
}
