"use client";

import { Gauge } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getPublishingQuotaAction } from "@/lib/studio/actions";
import { callAction } from "@/lib/utils/call-action";

export function StudioQuotaButton({ disabled }: { disabled?: boolean }) {
  const [pending, startTransition] = useTransition();
  const [quota, setQuota] = useState<{ usage: number; total: number } | null>(null);

  const check = () =>
    startTransition(async () => {
      const result = await callAction(() => getPublishingQuotaAction());
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setQuota({ usage: result.data.quotaUsage, total: result.data.quotaTotal });
      toast.success(`Publishing quota: ${result.data.quotaUsage} / ${result.data.quotaTotal} used (24h).`);
    });

  return (
    <div className="flex items-center gap-2">
      {quota ? (
        <Badge tone={quota.usage >= quota.total ? "danger" : "success"}>
          {quota.usage}/{quota.total} (24h)
        </Badge>
      ) : null}
      <Button variant="secondary" size="sm" onClick={check} loading={pending} disabled={disabled}>
        <Gauge className="size-4" aria-hidden />
        Check quota
      </Button>
    </div>
  );
}
