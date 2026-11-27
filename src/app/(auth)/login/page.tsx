"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/auth-client";
import { clearStickyState } from "@/lib/ui/use-sticky-state";
import { Lock, Mail, AlertTriangle, Eye, EyeOff, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);

  React.useEffect(() => {
    setSessionEnded(new URLSearchParams(window.location.search).get("reason") === "session-ended");
  }, []);

  React.useEffect(() => {
    let active = true;
    const tryConditionalPasskey = async () => {
      if (
        typeof window === "undefined" ||
        typeof PublicKeyCredential === "undefined" ||
        typeof PublicKeyCredential.isConditionalMediationAvailable !== "function" ||
        typeof authClient.signIn?.passkey !== "function"
      ) {
        return;
      }
      try {
        const supported = await PublicKeyCredential.isConditionalMediationAvailable();
        if (!supported || !active) return;
        const response = await authClient.signIn.passkey({ autoFill: true });
        if (!active || response?.error || !response?.data) return;
        clearStickyState();
        router.push("/");
      } catch {
        // Silent passkey conditional UI aborts when user navigates or signs in with password.
      }
    };
    void tryConditionalPasskey();
    return () => {
      active = false;
    };
  }, [router]);

  const handlePasskeySignIn = async () => {
    setErrorMessage(null);
    if (typeof window === "undefined" || typeof PublicKeyCredential === "undefined") {
      setErrorMessage("Passkeys are not supported in this browser.");
      return;
    }

    setPasskeyLoading(true);
    try {
      const response = await authClient.signIn.passkey();
      if (response?.error) {
        const message = response.error.message || "Couldn't sign in with a passkey. Try again.";
        if (!/cancel|abort|notallowederror/i.test(message)) {
          setErrorMessage(message);
        }
        setPasskeyLoading(false);
        return;
      }

      clearStickyState();
      router.push("/");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Couldn't sign in with a passkey.";
      if (!/cancel|abort|notallowederror/i.test(message)) {
        setErrorMessage(message);
      }
      setPasskeyLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setLoading(true);

    try {
      const response = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password: password,
      });

      if (response.error) {
        setErrorMessage(
          response.error.message || "Couldn't sign you in. Check your email and password, then try again."
        );
        setLoading(false);
        return;
      }

      clearStickyState();

      // Check if two factor redirect triggered (TOTP verification challenge)
      if (response.data && "twoFactorRedirect" in response.data && response.data.twoFactorRedirect) {
        router.push("/2fa/verify");
        return;
      }

      // Verified session advances to dashboard
      router.push("/");
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Sign-in failed. Try again.";
      setErrorMessage(message);
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-6 text-card-foreground shadow-soft sm:p-8 dark:border-white/10 dark:shadow-none">
      <div className="mb-6 text-center">
        <h1 className="type-auth-title">Sign in</h1>
      </div>

      {/* Error Alert */}
      {errorMessage && (
        <div role="alert" className="mb-6 flex items-center gap-2.5 rounded-xl border border-destructive/20 bg-destructive/10 p-3.5 text-base font-medium text-destructive">
          <AlertTriangle aria-hidden="true" className="h-5 w-5 shrink-0 self-center" />
          <span className="line-prose">{errorMessage}</span>
        </div>
      )}
      {sessionEnded && !errorMessage && (
        <div role="status" className="mb-6 rounded-xl border border-primary/20 bg-primary/5 p-3.5 text-base font-medium text-foreground">
          Your session has ended. Sign in again to continue.
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label
            className="mb-1.5 block text-base font-semibold text-foreground"
            htmlFor="email"
          >
            Work email
          </label>
          <div className="relative">
            <Mail aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground pointer-events-none" />
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email webauthn"
              autoCapitalize="none"
              autoCorrect="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11 min-h-[44px] w-full rounded-lg border border-input bg-card py-2.5 pl-11 pr-4 text-base text-foreground shadow-2xs placeholder:text-muted-foreground/70 hover:border-foreground/40 focus:outline-none focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 transition-all dark:border-input dark:bg-card dark:hover:border-foreground/40"
            />
          </div>
        </div>

        <div>
          <label
            className="mb-1.5 block text-base font-semibold text-foreground"
            htmlFor="password"
          >
            Password
          </label>
          <div className="relative">
            <Lock aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground pointer-events-none" />
            <input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 min-h-[44px] w-full rounded-lg border border-input bg-card py-2.5 pl-11 pr-12 text-base text-foreground shadow-2xs placeholder:text-muted-foreground/70 hover:border-foreground/40 focus:outline-none focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 transition-all dark:border-input dark:bg-card dark:hover:border-foreground/40"
            />
            <Button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              variant="ghost"
              size="icon"
              className="absolute right-1 top-1/2 -translate-y-1/2 size-10 min-w-[40px] min-h-[40px] rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {showPassword ? (
                <EyeOff className="h-5 w-5 self-center" aria-hidden="true" />
              ) : (
                <Eye className="h-5 w-5 self-center" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>

        <Button
          type="submit"
          disabled={loading || passkeyLoading}
          isPending={loading}
          loadingText="Signing in…"
          fullWidth
          className="mt-2 h-11 min-h-[44px] px-4 font-semibold"
        >
          Sign in
        </Button>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-border/60" />
          <span className="mx-3 shrink text-xs text-muted-foreground">or</span>
          <div className="flex-grow border-t border-border/60" />
        </div>

        <Button
          type="button"
          variant="outline"
          disabled={loading || passkeyLoading}
          isPending={passkeyLoading}
          loadingText="Waiting for passkey…"
          onClick={handlePasskeySignIn}
          fullWidth
          className="h-11 min-h-[44px] px-4 font-medium"
        >
          <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
          Sign in with passkey
        </Button>
      </form>
    </div>
  );
}
