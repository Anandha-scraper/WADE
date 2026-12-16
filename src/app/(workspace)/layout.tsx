import { redirect } from "next/navigation";
import { adminDemoEnabled, demoEnabled } from "@/services/config";
import { WorkspaceShell } from "@/components/workspace-shell";

export default function Layout({ children }: { children: React.ReactNode }) {
  if (!demoEnabled) redirect("/sign-in");
  return <WorkspaceShell adminPreview={adminDemoEnabled}>{children}</WorkspaceShell>;
}
