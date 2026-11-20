import React from "react";
import Link from "next/link";
import { PageTransition } from "@/components/ui/page-transition";
import { PackageCheck } from "lucide-react";
import { FloatingPathsBackground } from "@/components/ui/floating-paths";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <FloatingPathsBackground
      position={1}
      className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 text-foreground selection:bg-primary/20 selection:text-foreground"
    >
      <PageTransition className="relative z-10 w-full max-w-md">
        <Link href="/login" className="mb-6 flex items-center justify-center gap-2.5 font-semibold tracking-tight text-foreground">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm ring-1 ring-primary/20">
            <PackageCheck aria-hidden="true" className="h-5 w-5" />
          </span>
          <span className="text-base font-semibold tracking-tight">eBay Management</span>
        </Link>
        {children}
      </PageTransition>
    </FloatingPathsBackground>
  );
}
