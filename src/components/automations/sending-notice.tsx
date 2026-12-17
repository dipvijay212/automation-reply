import { AutomationSwitch } from "@/components/automations/automation-switch";
import { getAutomationScope } from "@/services/instagram-media.service";

/** The main switch, so an active automation never looks like it replies while paused. */
export async function SendingNotice() {
  const { switchedOn } = await getAutomationScope();
  return <AutomationSwitch on={switchedOn} />;
}
