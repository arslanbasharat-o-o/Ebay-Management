import type { Metadata } from "next";
import { AppShell } from "@/components/layout/AppShell";
import { LogsViewer } from "@/components/logs/LogsViewer";

export const metadata: Metadata = {
  title: "Activity logs | eBay Management",
  description: "View authoritative system audit and user activity logs.",
};

export default function LogsPage() {
  return (
    <AppShell>
      <div className="mx-auto w-full max-w-[1680px]">
        <LogsViewer />
      </div>
    </AppShell>
  );
}
