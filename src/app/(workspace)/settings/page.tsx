import { AccountSettings } from "@/features/settings/settings";
import { adminDemoEnabled } from "@/services/config";

export default function Page() {
  return <AccountSettings adminPreview={adminDemoEnabled} />;
}
