import { Badge } from "@/components/ui/badge";
import { AUTOMATION_TRIGGER_LABELS } from "@/lib/constants/domain";
import type { AutomationTrigger } from "@/types/domain";

export function TriggerBadge({ trigger }: { trigger: AutomationTrigger }) {
  return <Badge tone="neutral">{AUTOMATION_TRIGGER_LABELS[trigger]}</Badge>;
}
