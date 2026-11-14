import React from "react";
import Link from "next/link";
import { PackageCheck } from "lucide-react";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 text-foreground selection:bg-primary/20 selection:text-foreground">
      <div className="page-enter w-full max-w-md">
        <Link href="/login" className="mb-6 flex items-center justify-center gap-2.5 font-semibold tracking-tight text-foreground">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-tr from-blue-600 via-indigo-600 to-sky-500 text-white shadow-sm ring-1 ring-blue-500/20">
            <PackageCheck aria-hidden="true" className="h-5 w-5" />
          </span>
          <span className="text-base font-semibold tracking-tight">eBay Management</span>
        </Link>
        {children}
      </div>
    </div>
  );
}
