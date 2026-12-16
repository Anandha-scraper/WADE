import { notFound } from "next/navigation";
import { Admin } from "@/features/admin/admin";
import { adminDemoEnabled } from "@/services/config";

export default function Page() {
  if (!adminDemoEnabled) notFound();
  return <Admin />;
}
