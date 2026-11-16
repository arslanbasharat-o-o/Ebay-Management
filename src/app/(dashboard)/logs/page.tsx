import type { Metadata } from "next";
import { LogsViewer } from "@/components/logs/LogsViewer";

export const metadata: Metadata = {
  title: "Activity logs | eBay Management",
  description: "View authoritative system audit and user activity logs.",
};

export default function LogsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="type-page-title">Activity logs</h1>
      </div>

      <LogsViewer />
    </div>
  );
}
