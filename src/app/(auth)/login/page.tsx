"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/auth-client";
import { Lock, Mail, AlertTriangle, Loader2 } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setLoading(true);

    try {
      const response = await authClient.signIn.email({
        email: email.trim(),
        password: password,
      });

      if (response.error) {
        setErrorMessage(
          response.error.message || "Invalid credentials. Please verify your email and password."
        );
        setLoading(false);
        return;
      }

      // Check if two factor redirect triggered (TOTP verification challenge)
      if (response.data && "twoFactorRedirect" in response.data && response.data.twoFactorRedirect) {
        router.push("/2fa/verify");
        return;
      }

      // Check if user needs mandatory 2FA enrollment (initial login or after MFA reset)
      const user = response.data && "user" in response.data ? (response.data as any).user : null;
      if (user && !user.twoFactorEnabled) {
        router.push("/2fa/enroll");
        return;
      }

      // Verified session advances to dashboard
      router.push("/");
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "An unexpected error occurred during login.";
      setErrorMessage(message);
      setLoading(false);
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl shadow-2xl p-6 sm:p-8 backdrop-blur-sm">
      <div className="mb-6 text-center">
        <h1 className="text-xl font-bold text-white tracking-tight">Sign in to TX Parts</h1>
        <p className="text-sm text-slate-400 mt-1">
          Use your work email and password.
        </p>
      </div>

      <div className="mb-6 p-3 bg-amber-950/40 border border-amber-800/60 rounded-lg flex items-start space-x-3 text-amber-300 text-xs leading-relaxed">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
        <span>
          Accounts are created by your administrator. Contact them if you need access.
        </span>
      </div>

      {/* Error Alert */}
      {errorMessage && (
        <div className="mb-5 p-3 bg-red-950/50 border border-red-800 rounded-lg text-red-300 text-sm flex items-center space-x-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5"
            htmlFor="email"
          >
            Work email
          </label>
          <div className="relative">
            <Mail className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@txparts.internal"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
            />
          </div>
        </div>

        <div>
          <label
            className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-1.5"
            htmlFor="password"
          >
            Password
          </label>
          <div className="relative">
            <Lock className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full mt-2 bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 disabled:cursor-not-allowed text-white font-medium py-2.5 px-4 rounded-lg transition-colors flex items-center justify-center space-x-2 text-sm shadow-lg shadow-blue-900/30"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-white" />
              <span>Signing in...</span>
            </>
          ) : (
            <span>Sign In</span>
          )}
        </button>
      </form>
    </div>
  );
}
