"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/auth-client";
import { clearStickyState } from "@/lib/ui/use-sticky-state";
import { Lock, Mail, AlertTriangle, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);

  React.useEffect(() => {
    setSessionEnded(new URLSearchParams(window.location.search).get("reason") === "session-ended");
  }, []);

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
              autoComplete="email"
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
          isPending={loading}
          loadingText="Signing in…"
          fullWidth
          className="mt-2 h-11 min-h-[44px] px-4 font-semibold"
        >
          Sign in
        </Button>
      </form>
    </div>
  );
}
