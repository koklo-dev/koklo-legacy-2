import type { ReactNode } from "react";
import { SyncFailureBanner } from "../../../../../components/sync-failure-banner.tsx";

/** Bandeau d'échec d'écriture au-dessus de chaque écran de spec (TK-144). */
export default async function SpecLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ projectId: string }>;
}): Promise<ReactNode> {
  const { projectId } = await params;
  return (
    <>
      <SyncFailureBanner projectId={projectId} />
      {children}
    </>
  );
}
