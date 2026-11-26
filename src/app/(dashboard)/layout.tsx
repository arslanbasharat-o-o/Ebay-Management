import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionTokenFromCookies, validateAndTouchSession } from "@/lib/auth/session-guard";
import { RoleProvider } from "@/components/layout/RoleContext";
import { SidebarProvider } from "@/components/layout/SidebarContext";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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
    <RoleProvider
      role={session.role}
      roles={session.roles}
      permissions={session.permissions}
      userName={session.name}
      userEmail={session.email}
    >
      <SidebarProvider defaultCollapsed>
        {children}
      </SidebarProvider>
    </RoleProvider>
  );
}
