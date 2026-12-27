"use client";

import { CalendarPlus, Pause, Play, Settings2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import {
  autoScheduleDraftsAction,
  saveStudioSettingsAction,
  setStudioEnabledAction,
} from "@/lib/studio/actions";
import { toIstDateKey } from "@/lib/studio/scheduler";
import { callAction } from "@/lib/utils/call-action";
import type { StudioSettings } from "@/services/studio.service";

export function StudioControls({
  settings,
  draftCount,
}: {
  settings: StudioSettings;
  draftCount: number;
}) {
  const router = useRouter();
  const [toggling, startToggle] = useTransition();
  const [scheduling, startSchedule] = useTransition();
  const [saving, startSave] = useTransition();

  const [showAutoSchedule, setShowAutoSchedule] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [startDateIst, setStartDateIst] = useState(() => toIstDateKey(new Date()));

  const [slotsText, setSlotsText] = useState(settings.dailySlots.join(", "));
  const [maxDaily, setMaxDaily] = useState(String(settings.maxDailyReels));
  const [retentionHours, setRetentionHours] = useState(String(settings.retentionHours));
  const [missedHours, setMissedHours] = useState(String(settings.missedWindowHours));
  const [maxRetries, setMaxRetries] = useState(String(settings.maxRetries));

  const toggleEnabled = () =>
    startToggle(async () => {
      const result = await callAction(() => setStudioEnabledAction(!settings.enabled));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });

  const handleAutoSchedule = () =>
    startSchedule(async () => {
      const result = await callAction(() => autoScheduleDraftsAction({ startDateIst }));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      setShowAutoSchedule(false);
      router.refresh();
    });

  const handleSaveSettings = () =>
    startSave(async () => {
      const result = await callAction(() =>
        saveStudioSettingsAction({
          enabled: settings.enabled,
          dailySlots: slotsText,
          maxDailyReels: Number(maxDaily),
          retentionHours: Number(retentionHours),
          missedWindowHours: Number(missedHours),
          maxRetries: Number(maxRetries),
        }),
      );
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      setShowSettings(false);
      router.refresh();
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={settings.enabled ? "success" : "warning"}>
        {settings.enabled ? "Publisher active" : "Publisher paused"}
      </Badge>
      <Button
        variant="secondary"
        size="sm"
        loading={toggling}
        onClick={toggleEnabled}
      >
        {settings.enabled ? (
          <>
            <Pause className="size-4" aria-hidden />
            Pause all
          </>
        ) : (
          <>
            <Play className="size-4" aria-hidden />
            Resume
          </>
        )}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        disabled={draftCount === 0}
        onClick={() => setShowAutoSchedule(true)}
      >
        <CalendarPlus className="size-4" aria-hidden />
        Auto-schedule ({draftCount})
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setShowSettings(true)}>
        <Settings2 className="size-4" aria-hidden />
        Settings
      </Button>

      {showAutoSchedule ? (
        <Modal
          open
          onClose={() => setShowAutoSchedule(false)}
          title="Auto-schedule ready drafts"
          description={`Assigns up to ${draftCount} ready draft Reel${draftCount === 1 ? "" : "s"} into the next open IST slots (${settings.dailySlots.join(", ")}, max ${settings.maxDailyReels}/day).`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setShowAutoSchedule(false)}>
                Cancel
              </Button>
              <Button loading={scheduling} onClick={handleAutoSchedule}>
                Schedule {draftCount} draft{draftCount === 1 ? "" : "s"}
              </Button>
            </>
          }
        >
          <FormField
            label="Start date (Asia/Kolkata)"
            htmlFor="auto-schedule-start"
            hint="Already-occupied slots and past times are automatically skipped."
          >
            <Input
              id="auto-schedule-start"
              type="date"
              value={startDateIst}
              onChange={(e) => setStartDateIst(e.target.value)}
            />
          </FormField>
        </Modal>
      ) : null}

      {showSettings ? (
        <Modal
          open
          onClose={() => setShowSettings(false)}
          title="Content Studio settings"
          description="Defaults for automatic bulk scheduling, retention cleanup, and retry limits."
          footer={
            <>
              <Button variant="secondary" onClick={() => setShowSettings(false)}>
                Cancel
              </Button>
              <Button loading={saving} onClick={handleSaveSettings}>
                Save settings
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <FormField
              label="Daily publishing slots (IST, 24h)"
              htmlFor="studio-cfg-slots"
              hint="Comma-separated times, e.g. 10:00, 14:00, 19:00"
            >
              <Input
                id="studio-cfg-slots"
                value={slotsText}
                onChange={(e) => setSlotsText(e.target.value)}
              />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Max daily Reels" htmlFor="studio-cfg-max-daily">
                <Input
                  id="studio-cfg-max-daily"
                  type="number"
                  min={1}
                  max={25}
                  value={maxDaily}
                  onChange={(e) => setMaxDaily(e.target.value)}
                />
              </FormField>
              <FormField
                label="Video retention (hours)"
                htmlFor="studio-cfg-retention"
                hint="Minimum 24 hours post-publish"
              >
                <Input
                  id="studio-cfg-retention"
                  type="number"
                  min={24}
                  max={720}
                  value={retentionHours}
                  onChange={(e) => setRetentionHours(e.target.value)}
                />
              </FormField>
              <FormField label="Missed window (hours)" htmlFor="studio-cfg-missed">
                <Input
                  id="studio-cfg-missed"
                  type="number"
                  min={1}
                  max={168}
                  value={missedHours}
                  onChange={(e) => setMissedHours(e.target.value)}
                />
              </FormField>
              <FormField label="Max retry attempts" htmlFor="studio-cfg-retries">
                <Input
                  id="studio-cfg-retries"
                  type="number"
                  min={1}
                  max={10}
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(e.target.value)}
                />
              </FormField>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
