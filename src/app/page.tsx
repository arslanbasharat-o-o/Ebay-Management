import type { Metadata } from "next";
import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { DashboardView } from "@/components/dashboard/DashboardView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Operations overview",
};

export default async function DashboardPage() {
  const cookieStore = await cookies();
  const sessionToken =
    await getSessionTokenFromCookies(cookieStore);

  // Unauthenticated requests are immediately redirected to /login
  if (!sessionToken) {
    redirect("/login");
  }

  // Validate session against Redis cache and PostgreSQL durable store
  const session = await validateAndTouchSession(sessionToken);
  if (!session) {
    redirect("/login?reason=session-ended");
  }

  return (
    <DashboardView
      userRole={session.role}
      userRoles={session.roles}
      userEmail={session.email}
      userName={session.name}
      assignedAccountsCount={session.assignedAccountIds.length}
      userPermissions={session.permissions}
    />
  );
}
