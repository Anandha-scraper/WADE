import { redirect } from "next/navigation";
import { adminDemoEnabled, demoEnabled, staticExport } from "@/services/config";
import { WorkspaceShell } from "@/components/workspace-shell";
import { AccessPage } from "@/features/landing/landing";

export default function Layout({ children }: { children: React.ReactNode }) {
  if (!demoEnabled) {
    if (staticExport) return <AccessPage />;
    redirect("/sign-in");
  }
  return <WorkspaceShell adminPreview={adminDemoEnabled}>{children}</WorkspaceShell>;
}
