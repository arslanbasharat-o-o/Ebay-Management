import { validateAndTouchSession, getSessionTokenFromCookies } from "@/lib/auth/session-guard";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { DashboardView } from "@/components/dashboard/DashboardView";

export const dynamic = "force-dynamic";

export default async function DashboardRoutePage() {
  const cookieStore = await cookies();
  const sessionToken =
    await getSessionTokenFromCookies(cookieStore);

  if (!sessionToken) {
    redirect("/login");
  }

  const session = await validateAndTouchSession(sessionToken);
  if (!session) {
    redirect("/login?reason=session-ended");
  }

  return (
    <DashboardView
      userRole={session.role}
      userEmail={session.email}
      userName={session.name}
      assignedAccountsCount={session.assignedAccountIds?.length || 0}
      userPermissions={session.permissions}
    />
  );
}
