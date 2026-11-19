import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function InspectionDetailRoutePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/receiving/${id}`);
}
