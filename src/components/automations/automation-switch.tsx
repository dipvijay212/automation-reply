"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Switch } from "@/components/ui/switch";
import { setAutomationsSwitchAction } from "@/lib/messages/actions";
import { callAction } from "@/lib/utils/call-action";

/** Pauses at once, without asking. Only switching on needs a confirmation. */
export function AutomationSwitch({ on }: { on: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const change = (next: boolean) =>
    startTransition(async () => {
      const result = await callAction(() => setAutomationsSwitchAction(next));
      setConfirming(false);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error, { duration: 10_000 });
      router.refresh();
    });
  return (
    <div className="rounded-lg border p-4">
      <Switch
        checked={on}
        disabled={pending}
        onCheckedChange={(next) => (next ? setConfirming(true) : change(false))}
        label={on ? "Automated replies are on" : "Automated replies are paused"}
        description={
          on
            ? "Switching off pauses all automations and cancels replies that weren't sent yet."
            : "Nothing is sent, whatever the automations below say. Comments are stored, but not answered later."
        }
      />
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => change(true)}
        loading={pending}
        title="Switch automated replies on?"
        description="From now on, every new comment that matches an active automation gets a real private message from your account."
        confirmLabel="Switch on"
      />
    </div>
  );
}
