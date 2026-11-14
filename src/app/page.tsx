import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { validateAndTouchSession } from "@/lib/auth/session-guard";
import { DashboardView } from "@/components/dashboard/DashboardView";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const cookieStore = await cookies();
  const sessionToken =
    cookieStore.get("txparts_session")?.value ||
    cookieStore.get("better-auth.session_token")?.value;

  // Unauthenticated requests are immediately redirected to /login
  if (!sessionToken) {
    redirect("/login");
  }

  // Validate session against Redis cache and PostgreSQL durable store
  const session = await validateAndTouchSession(sessionToken);
  if (!session) {
    redirect("/login");
  }

  return (
    <DashboardView
      userRole={session.role}
      userEmail={session.email}
      assignedAccountsCount={session.assignedAccountIds.length}
    />
  );
}
