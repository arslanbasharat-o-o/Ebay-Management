import React from "react";
import { ShieldCheck } from "lucide-react";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center items-center p-4 selection:bg-blue-600 selection:text-white">
      {/* Background radial glow */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-blue-950/20 via-slate-950 to-slate-950 -z-10" />

      <div className="mb-6 flex flex-col items-center space-y-2 text-center">
        <div className="flex items-center space-x-2 text-blue-500 font-bold tracking-wider text-xl uppercase">
          <ShieldCheck className="h-8 w-8 text-blue-500" />
          <span>TX Parts</span>
        </div>
        <p className="text-xs text-slate-400 font-medium">
          Returns and warehouse operations
        </p>
      </div>

      {/* Page Card Container */}
      <div className="w-full max-w-md">{children}</div>

      <div className="mt-8 text-center text-xs text-slate-400 max-w-sm">
        <p className="font-semibold text-slate-400">AUTHORIZED USERS ONLY</p>
        <p className="mt-1">
          Sign-in and account activity is logged.
        </p>
      </div>
    </div>
  );
}
