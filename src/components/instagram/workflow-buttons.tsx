"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  checkInstagramAction,
  runInstagramStepAction,
  sendTestReplyAction,
  startInstagramLoginAction,
  type InstagramStep,
} from "@/lib/instagram/actions";
import { callAction } from "@/lib/utils/call-action";
import type { ActionResult } from "@/types/action";

/** Runs one step, refreshes the page, and keeps a failure on screen. */
function useStep() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<ActionResult>) =>
    startTransition(async () => {
      setError(null);
      const result = await callAction(action);
      if (result.ok) toast.success(result.message);
      else setError(result.error);
      router.refresh();
    });
  return { pending, error, run };
}

function WithError({ error, children }: { error: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2">
      {children}
      {error ? <Alert tone="danger" title={error} /> : null}
    </div>
  );
}

export function ConnectButton({ label }: { label: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <WithError error={error}>
      <Button
        size="sm"
        loading={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          const result = await callAction(startInstagramLoginAction);
          if (result.ok) {
            window.location.assign(result.data.url);
            return;
          }
          setError(result.error);
          setPending(false);
        }}
      >
        {label}
      </Button>
    </WithError>
  );
}

export function StepButton({
  step,
  label,
  disabled,
}: {
  step: InstagramStep;
  label: string;
  disabled?: boolean;
}) {
  const { pending, error, run } = useStep();
  return (
    <WithError error={error}>
      <Button
        variant="secondary"
        size="sm"
        loading={pending}
        disabled={disabled}
        onClick={() => run(() => runInstagramStepAction(step))}
      >
        {label}
      </Button>
    </WithError>
  );
}

export function CheckConnectionButton() {
  const { pending, error, run } = useStep();
  return (
    <WithError error={error}>
      <Button
        variant="secondary"
        size="sm"
        loading={pending}
        onClick={() => run(checkInstagramAction)}
      >
        Check connection
      </Button>
    </WithError>
  );
}

export function DisconnectButton({ username }: { username: string }) {
  const { pending, error, run } = useStep();
  const [confirming, setConfirming] = useState(false);
  return (
    <WithError error={error}>
      <Button variant="danger" size="sm" loading={pending} onClick={() => setConfirming(true)}>
        Disconnect
      </Button>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          run(() => runInstagramStepAction("disconnect"));
        }}
        tone="danger"
        title={`Disconnect @${username}?`}
        description="This deletes the access token, cancels waiting replies and switches automations off. Reels and message logs stay. To withdraw access at Meta too, remove the app in Instagram's settings."
        confirmLabel="Disconnect"
      />
    </WithError>
  );
}

export function RefreshButton({ label }: { label: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="secondary"
      size="sm"
      loading={pending}
      onClick={() => startTransition(() => router.refresh())}
    >
      {label}
    </Button>
  );
}

export function TestReplyButton({
  eventId,
  username,
}: {
  eventId: string;
  username: string | null;
}) {
  const { pending, error, run } = useStep();
  const [confirming, setConfirming] = useState(false);
  return (
    <WithError error={error}>
      <Button size="sm" loading={pending} onClick={() => setConfirming(true)}>
        Send test reply
      </Button>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          run(() => sendTestReplyAction(eventId));
        }}
        title={`Send a real message to ${username ? `@${username}` : "this person"}?`}
        description="They get one private message from your account saying it's a test. It has no link. Meta allows a single private reply per comment."
        confirmLabel="Send test reply"
      />
    </WithError>
  );
}
