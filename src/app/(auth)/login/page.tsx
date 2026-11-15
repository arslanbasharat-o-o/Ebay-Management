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
    <div className="rounded-xl border bg-card p-6 text-card-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8 dark:shadow-none">
      <div className="mb-6 text-center">
        <h1 className="type-auth-title">Sign in</h1>
      </div>

      {/* Error Alert */}
      {errorMessage && (
        <div role="alert" className="mb-5 flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}
      {sessionEnded && !errorMessage && (
        <div role="status" className="mb-5 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm text-muted-foreground">
          Your session has ended. Sign in again to continue.
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            className="mb-1.5 block text-sm font-medium text-foreground"
            htmlFor="email"
          >
            Work email
          </label>
          <div className="relative">
            <Mail aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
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
              className="w-full rounded-lg border border-input bg-background py-2.5 pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 transition-colors"
            />
          </div>
        </div>

        <div>
          <label
            className="mb-1.5 block text-sm font-medium text-foreground"
            htmlFor="password"
          >
            Password
          </label>
          <div className="relative">
            <Lock aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-input bg-background py-2.5 pl-10 pr-10 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 transition-colors"
            />
            <Button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              variant="icon"
              size="icon"
              className="absolute right-1.5 top-1.5 size-8 rounded-md text-muted-foreground hover:text-foreground"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>

        <Button
          type="submit"
          isPending={loading}
          loadingText="Signing in…"
          fullWidth
          className="mt-2 h-11 px-4"
        >
          Sign in
        </Button>
      </form>
    </div>
  );
}
