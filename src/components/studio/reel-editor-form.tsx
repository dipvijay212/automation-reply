"use client";

import { Bot, ExternalLink, Film, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { KeywordChips } from "@/components/automations/keyword-chips";
import { MessagePreview } from "@/components/automations/message-preview";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  checkAutomation,
  type AutomationLink,
  type AutomationProduct,
} from "@/lib/automations/checks";
import {
  MATCH_MODE_LABELS,
  MATCH_MODES,
  REEL_VIDEO_LIMITS,
} from "@/lib/constants/domain";
import { routes } from "@/lib/constants/routes";
import {
  cancelScheduledReelAction,
  confirmDeleteStagingVideoAction,
  publishReelNowAction,
  retryReelAutomationAction,
  saveScheduledReelAction,
} from "@/lib/studio/actions";
import { callAction } from "@/lib/utils/call-action";
import { formatDateTime } from "@/lib/utils/format";
import { uniqueKeywords } from "@/lib/utils/keywords";
import {
  composeReelCaption,
  formatUtcIsoToIstInput,
  parseHashtagsInput,
} from "@/lib/validations/studio";
import type { ReelPublishLog, ScheduledReel } from "@/services/studio.service";

import {
  AutomationActivationBadge,
  CloudinaryCleanupBadge,
  StudioStatusBadge,
} from "./studio-status-badge";

const DEFAULT_PRIVATE_TEMPLATE =
  "Hi! Here is the link for {{product_name}} ({{price}}): {{affiliate_url}}\n\n{{affiliate_disclosure}}";
const DEFAULT_PUBLIC_TEMPLATE = "Sent the link to your DMs!";

export function ReelEditorForm({
  reel,
  previewUrl,
  logs,
  products,
  links,
  automationsEnabled,
  canPublish,
}: {
  reel: ScheduledReel;
  previewUrl: string | null;
  logs: ReelPublishLog[];
  products: AutomationProduct[];
  links: AutomationLink[];
  automationsEnabled: boolean;
  canPublish: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [publishing, startPublish] = useTransition();
  const [cancelling, startCancel] = useTransition();
  const [retryingAuto, startRetryAuto] = useTransition();
  const [deletingVideo, startDeleteVideo] = useTransition();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmDeleteVideo, setConfirmDeleteVideo] = useState(false);

  const editable = ["draft", "scheduled", "failed"].includes(reel.status);

  const [title, setTitle] = useState(reel.title ?? "");
  const [caption, setCaption] = useState(reel.caption ?? "");
  const [hashtagsText, setHashtagsText] = useState((reel.hashtags ?? []).join(" "));
  const [shareToFeed, setShareToFeed] = useState(reel.share_to_feed);
  const [thumbOffsetSec, setThumbOffsetSec] = useState(
    reel.thumb_offset_ms !== null ? String(Math.round(reel.thumb_offset_ms / 1000)) : "",
  );
  const [scheduledForIst, setScheduledForIst] = useState(
    formatUtcIsoToIstInput(reel.scheduled_for),
  );
  const [productId, setProductId] = useState(reel.product_id ?? "");
  const [affiliateLinkId, setAffiliateLinkId] = useState(reel.affiliate_link_id ?? "");
  const [autoEnableAutomation, setAutoEnableAutomation] = useState(reel.auto_enable_automation);
  const [automationName, setAutomationName] = useState(reel.automation_name ?? "");
  const [keywordsText, setKeywordsText] = useState((reel.trigger_keywords ?? []).join(", "));
  const [matchMode, setMatchMode] = useState<(typeof MATCH_MODES)[number]>(
    (reel.match_mode as (typeof MATCH_MODES)[number]) || "contains_word",
  );
  const [publicReplyEnabled, setPublicReplyEnabled] = useState(
    Boolean(reel.public_reply_template),
  );
  const [publicReplyTemplate, setPublicReplyTemplate] = useState(
    reel.public_reply_template ?? DEFAULT_PUBLIC_TEMPLATE,
  );
  const [privateReplyTemplate, setPrivateReplyTemplate] = useState(
    reel.private_reply_template ?? DEFAULT_PRIVATE_TEMPLATE,
  );
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[] | undefined>>({});

  const parsedHashtags = useMemo(() => parseHashtagsInput(hashtagsText), [hashtagsText]);
  const combinedCaption = useMemo(
    () => composeReelCaption(caption, parsedHashtags),
    [caption, parsedHashtags],
  );
  const parsedKeywords = useMemo(
    () => uniqueKeywords(keywordsText.split(/[\n,]+/)),
    [keywordsText],
  );

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === productId) ?? null,
    [products, productId],
  );
  const productLinks = useMemo(
    () => links.filter((l) => l.product_id === productId),
    [links, productId],
  );
  const selectedLink = useMemo(
    () => productLinks.find((l) => l.id === affiliateLinkId) ?? null,
    [productLinks, affiliateLinkId],
  );

  const automationCheck = useMemo(() => {
    if (!autoEnableAutomation) return null;
    return checkAutomation(
      {
        keywords: parsedKeywords,
        matchMode,
        publicReply: publicReplyEnabled ? publicReplyTemplate : null,
        privateReply: privateReplyTemplate,
      },
      {
        reel: {
          id: reel.id,
          caption,
          permalink: reel.permalink,
          published_at: reel.published_at,
          product_id: productId || null,
          missing_since: null,
          is_comment_enabled: true,
        },
        product: selectedProduct,
        link: selectedLink,
        others: [],
      },
    );
  }, [
    autoEnableAutomation,
    parsedKeywords,
    matchMode,
    publicReplyEnabled,
    publicReplyTemplate,
    privateReplyTemplate,
    reel.id,
    reel.permalink,
    reel.published_at,
    caption,
    productId,
    selectedProduct,
    selectedLink,
  ]);

  const submit = (mode: "draft" | "scheduled") =>
    startTransition(async () => {
      setError(null);
      setFieldErrors({});
      const result = await callAction(() =>
        saveScheduledReelAction(reel.id, {
          title,
          caption,
          hashtags: hashtagsText,
          shareToFeed,
          thumbOffsetMs: thumbOffsetSec !== "" ? Number(thumbOffsetSec) * 1000 : undefined,
          mode,
          scheduledForIst,
          productId,
          affiliateLinkId,
          autoEnableAutomation,
          automationName,
          keywords: keywordsText,
          matchMode,
          publicReplyEnabled,
          publicReplyTemplate,
          privateReplyTemplate,
        }),
      );
      if (!result.ok) {
        setError(result.error);
        setFieldErrors(result.fieldErrors ?? {});
        return;
      }
      toast.success(result.message);
      router.refresh();
    });

  const handlePublishNow = () =>
    startPublish(async () => {
      setConfirmPublish(false);
      const result = await callAction(() => publishReelNowAction(reel.id));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Publishing step completed (status: ${result.data.status}).`);
      router.refresh();
    });

  const handleCancel = () =>
    startCancel(async () => {
      setConfirmCancel(false);
      const result = await callAction(() => cancelScheduledReelAction(reel.id));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });

  const handleRetryAutomation = () =>
    startRetryAuto(async () => {
      const result = await callAction(() => retryReelAutomationAction(reel.id));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });

  const handleDeleteStagingVideo = () =>
    startDeleteVideo(async () => {
      setConfirmDeleteVideo(false);
      const result = await callAction(() => confirmDeleteStagingVideoAction(reel.id));
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="flex flex-col gap-6 lg:col-span-2">
        {error ? <Alert tone="danger" title={error} /> : null}
        {reel.last_error ? (
          <Alert tone="danger" title="Last publishing error">
            {reel.last_error}
          </Alert>
        ) : null}
        {reel.automation_activation_error ? (
          <Alert tone="warning" title="Automation needs manual activation">
            <p>{reel.automation_activation_error}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {reel.status === "published" && reel.auto_enable_automation ? (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={retryingAuto}
                  onClick={handleRetryAutomation}
                >
                  <Bot className="size-4" aria-hidden />
                  Retry automation only
                </Button>
              ) : null}
              {reel.automation_id ? (
                <Link
                  href={routes.admin.automationEdit(reel.automation_id)}
                  className={buttonVariants({ variant: "ghost", size: "sm" })}
                >
                  Open automation
                </Link>
              ) : null}
            </div>
          </Alert>
        ) : null}
        {reel.status === "published" && reel.permalink ? (
          <Alert tone="success" title="Published on Instagram">
            Media ID: <code className="text-xs">{reel.ig_media_id}</code> ·{" "}
            <a href={reel.permalink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
              Open on Instagram <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </Alert>
        ) : null}

        <Card className="flex flex-col gap-4 p-5">
          <h2 className="font-semibold">Reel details</h2>
          <FormField label="Internal title" htmlFor="studio-title" error={fieldErrors.title?.[0]}>
            <Input
              id="studio-title"
              value={title}
              disabled={!editable || pending}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Boat Earbuds ₹999 Deal"
            />
          </FormField>

          <FormField
            label="Caption"
            htmlFor="studio-caption"
            hint={`${combinedCaption.length} / ${REEL_VIDEO_LIMITS.maxCaptionLength} characters including hashtags`}
            error={fieldErrors.caption?.[0]}
          >
            <Textarea
              id="studio-caption"
              rows={5}
              value={caption}
              disabled={!editable || pending}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write your Reel caption…"
            />
          </FormField>

          <FormField
            label="Hashtags"
            htmlFor="studio-hashtags"
            hint={`${parsedHashtags.length} / ${REEL_VIDEO_LIMITS.maxHashtags} tags (separate with spaces or commas)`}
            error={fieldErrors.hashtags?.[0]}
          >
            <Input
              id="studio-hashtags"
              value={hashtagsText}
              disabled={!editable || pending}
              onChange={(e) => setHashtagsText(e.target.value)}
              placeholder="deals india amazonfinds techdeals"
            />
          </FormField>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="Schedule date & time (IST)"
              htmlFor="studio-schedule"
              error={fieldErrors.scheduledForIst?.[0]}
            >
              <Input
                id="studio-schedule"
                type="datetime-local"
                value={scheduledForIst}
                disabled={!editable || pending}
                onChange={(e) => setScheduledForIst(e.target.value)}
              />
            </FormField>

            <FormField label="Cover thumbnail offset (seconds)" htmlFor="studio-thumb">
              <Input
                id="studio-thumb"
                type="number"
                min="0"
                step="1"
                value={thumbOffsetSec}
                disabled={!editable || pending}
                onChange={(e) => setThumbOffsetSec(e.target.value)}
                placeholder="0"
              />
            </FormField>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={shareToFeed}
              disabled={!editable || pending}
              onChange={(e) => setShareToFeed(e.target.checked)}
            />
            Share Reel to main profile feed
          </label>
        </Card>

        <Card className="flex flex-col gap-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Affiliate product &amp; Comment-to-DM automation</h2>
            <AutomationActivationBadge
              requested={reel.auto_enable_automation}
              status={reel.automation_activation_status}
            />
          </div>

          {!automationsEnabled ? (
            <Alert tone="info" title="Global automation switch is currently off">
              Your automation will still be created and linked on publish, and starts replying once
              the global switch is turned on in Settings.
            </Alert>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Product" htmlFor="studio-product" error={fieldErrors.productId?.[0]}>
              <Select
                id="studio-product"
                value={productId}
                disabled={!editable || pending}
                onChange={(e) => {
                  setProductId(e.target.value);
                  setAffiliateLinkId("");
                }}
              >
                <option value="">No product</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.product_code})
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField
              label="Affiliate link (DM approved)"
              htmlFor="studio-link"
              error={fieldErrors.affiliateLinkId?.[0]}
            >
              <Select
                id="studio-link"
                value={affiliateLinkId}
                disabled={!editable || pending || !productId}
                onChange={(e) => setAffiliateLinkId(e.target.value)}
              >
                <option value="">Choose link</option>
                {productLinks.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.retailer} {l.allowed_channels.includes("instagram_dm") ? "· DM OK" : "· Not DM"}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={autoEnableAutomation}
              disabled={!editable || pending}
              onChange={(e) => setAutoEnableAutomation(e.target.checked)}
            />
            <Bot className="size-4 text-muted" aria-hidden />
            Automatically create &amp; activate comment-to-DM automation after publishing
          </label>

          {autoEnableAutomation ? (
            <div className="flex flex-col gap-4 rounded-lg border p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Automation name" htmlFor="studio-auto-name">
                  <Input
                    id="studio-auto-name"
                    value={automationName}
                    disabled={!editable || pending}
                    onChange={(e) => setAutomationName(e.target.value)}
                    placeholder="Defaults to Reel title"
                  />
                </FormField>
                <FormField label="Match mode" htmlFor="studio-match-mode">
                  <Select
                    id="studio-match-mode"
                    value={matchMode}
                    disabled={!editable || pending}
                    onChange={(e) =>
                      setMatchMode(e.target.value as (typeof MATCH_MODES)[number])
                    }
                  >
                    {MATCH_MODES.map((m) => (
                      <option key={m} value={m}>
                        {MATCH_MODE_LABELS[m]}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>

              <FormField
                label="Trigger keywords"
                htmlFor="studio-keywords"
                hint="Separate with commas or new lines (e.g. LINK, DEAL, BUY)"
                error={fieldErrors.keywords?.[0]}
              >
                <Input
                  id="studio-keywords"
                  value={keywordsText}
                  disabled={!editable || pending}
                  onChange={(e) => setKeywordsText(e.target.value)}
                  placeholder="LINK, DEAL"
                />
              </FormField>
              <KeywordChips keywords={parsedKeywords} />

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={publicReplyEnabled}
                  disabled={!editable || pending}
                  onChange={(e) => setPublicReplyEnabled(e.target.checked)}
                />
                Also post a public comment reply (no links allowed)
              </label>

              {publicReplyEnabled ? (
                <FormField
                  label="Public comment reply"
                  htmlFor="studio-public-reply"
                  error={fieldErrors.publicReplyTemplate?.[0]}
                >
                  <Textarea
                    id="studio-public-reply"
                    rows={2}
                    value={publicReplyTemplate}
                    disabled={!editable || pending}
                    onChange={(e) => setPublicReplyTemplate(e.target.value)}
                  />
                </FormField>
              ) : null}

              <FormField
                label="Private DM reply template"
                htmlFor="studio-private-reply"
                hint="Use {{product_name}}, {{price}}, {{affiliate_url}}, and {{affiliate_disclosure}}"
                error={fieldErrors.privateReplyTemplate?.[0]}
              >
                <Textarea
                  id="studio-private-reply"
                  rows={4}
                  value={privateReplyTemplate}
                  disabled={!editable || pending}
                  onChange={(e) => setPrivateReplyTemplate(e.target.value)}
                />
              </FormField>

              {automationCheck?.errors
                .filter((e) => e.field !== "reelId")
                .map((err, idx) => (
                  <p key={`${err.field}-${idx}`} className="text-xs text-danger">
                    {err.message}
                  </p>
                ))}
              {automationCheck?.warnings.map((w) => (
                <p key={w} className="text-xs text-warning">
                  {w}
                </p>
              ))}

              <div className="border-t pt-3">
                <MessagePreview
                  publicReply={publicReplyEnabled ? publicReplyTemplate : null}
                  privateReply={privateReplyTemplate}
                  product={selectedProduct}
                  link={selectedLink}
                />
              </div>
            </div>
          ) : null}
        </Card>

        {editable ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="danger"
              disabled={pending || publishing || cancelling}
              onClick={() => setConfirmCancel(true)}
            >
              <Trash2 className="size-4" aria-hidden />
              Cancel reel
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                loading={pending}
                disabled={publishing || cancelling}
                onClick={() => submit("draft")}
              >
                Save draft
              </Button>
              <Button
                loading={pending}
                disabled={publishing || cancelling}
                onClick={() => submit("scheduled")}
              >
                Schedule Reel
              </Button>
              <Button
                variant="secondary"
                loading={publishing}
                disabled={!canPublish || pending || cancelling || !reel.cloudinary_public_id || Boolean(reel.cloudinary_deleted_at)}
                onClick={() => setConfirmPublish(true)}
              >
                <Send className="size-4" aria-hidden />
                Publish now
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-6">
        <Card className="flex flex-col gap-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Status</h2>
            <StudioStatusBadge status={reel.status} />
          </div>
          {previewUrl ? (
            <video
              controls
              preload="none"
              className="aspect-[9/16] w-full rounded-lg border bg-black object-contain"
              src={previewUrl}
            />
          ) : (
            <div className="flex aspect-[9/16] flex-col items-center justify-center gap-2 rounded-lg border bg-surface-muted p-4 text-center text-muted">
              <Film className="size-8" aria-hidden />
              <p className="text-sm font-medium">
                {reel.cloudinary_deleted_at
                  ? "Temporary video deleted"
                  : "Video unavailable"}
              </p>
              <p className="text-xs">
                Instagram media ID, publishing history, and automation mapping are preserved permanently.
              </p>
            </div>
          )}

          <dl className="grid gap-2 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-muted">Cloudinary</dt>
              <dd>
                <CloudinaryCleanupBadge
                  hasPublicId={Boolean(reel.cloudinary_public_id)}
                  deletedAt={reel.cloudinary_deleted_at}
                  deleteAfter={reel.cloudinary_delete_after}
                />
              </dd>
            </div>
            {reel.cloudinary_bytes ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">File size</dt>
                <dd>{(reel.cloudinary_bytes / (1024 * 1024)).toFixed(1)} MB</dd>
              </div>
            ) : null}
            {reel.video_duration_sec ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Duration</dt>
                <dd>{reel.video_duration_sec}s</dd>
              </div>
            ) : null}
            {reel.video_width && reel.video_height ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Dimensions</dt>
                <dd>
                  {reel.video_width}×{reel.video_height}
                </dd>
              </div>
            ) : null}
            {reel.publication_verified_at ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Verified on IG</dt>
                <dd>{formatDateTime(reel.publication_verified_at)}</dd>
              </div>
            ) : reel.status === "published" ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Verified on IG</dt>
                <dd className="text-warning">Pending verification</dd>
              </div>
            ) : null}
            {reel.cloudinary_delete_after && !reel.cloudinary_deleted_at ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Auto-delete after</dt>
                <dd>{formatDateTime(reel.cloudinary_delete_after)}</dd>
              </div>
            ) : null}
            {reel.cloudinary_deleted_at ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Video deleted</dt>
                <dd>{formatDateTime(reel.cloudinary_deleted_at)}</dd>
              </div>
            ) : null}
            {reel.ig_container_id ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">Container ID</dt>
                <dd className="font-mono">{reel.ig_container_id}</dd>
              </div>
            ) : null}
            {reel.ig_media_id ? (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">IG Media ID</dt>
                <dd className="font-mono">{reel.ig_media_id}</dd>
              </div>
            ) : null}
          </dl>

          {reel.automation_id ? (
            <Link
              href={routes.admin.automation(reel.automation_id)}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <Bot className="size-4" aria-hidden />
              View automation
            </Link>
          ) : null}
          {canPublish &&
          (["creating_container", "processing", "unknown"].includes(reel.status) ||
            (reel.status === "published" && !reel.publication_verified_at)) ? (
            <Button
              variant="secondary"
              size="sm"
              loading={publishing}
              onClick={handlePublishNow}
            >
              <Send className="size-4" aria-hidden />
              {reel.status === "published" ? "Verify publication" : "Check status / Continue"}
            </Button>
          ) : null}
          {["cancelled", "uploading"].includes(reel.status) &&
          reel.cloudinary_public_id &&
          !reel.cloudinary_deleted_at ? (
            <Button
              variant="danger"
              size="sm"
              loading={deletingVideo}
              onClick={() => setConfirmDeleteVideo(true)}
            >
              <Trash2 className="size-4" aria-hidden />
              Delete staging video
            </Button>
          ) : null}
        </Card>

        <Card className="flex flex-col gap-3 p-5">
          <h2 className="font-semibold">Publishing history</h2>
          {logs.length === 0 ? (
            <p className="text-xs text-muted">No publishing events logged yet.</p>
          ) : (
            <ul className="flex flex-col gap-2.5 text-xs">
              {logs.map((log) => (
                <li key={log.id} className="border-b pb-2 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      tone={
                        log.status === "ok"
                          ? "success"
                          : log.status === "error"
                            ? "danger"
                            : log.status === "warning"
                              ? "warning"
                              : "neutral"
                      }
                    >
                      {log.step}
                    </Badge>
                    <span className="text-muted">{formatDateTime(log.created_at)}</span>
                  </div>
                  <p className="mt-1 break-words">{log.message}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {confirmPublish ? (
        <Modal
          open
          onClose={() => setConfirmPublish(false)}
          title="Publish this Reel to Instagram now?"
          description="Save any caption/automation edits first. This immediately starts the Meta Reels publishing flow on your connected account."
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmPublish(false)}>
                Cancel
              </Button>
              <Button loading={publishing} onClick={handlePublishNow}>
                Publish now
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            Once verified published, the temporary Cloudinary video will be scheduled for automatic
            deletion 24 hours later. Your Instagram media ID and automation mapping stay permanently.
          </p>
        </Modal>
      ) : null}

      {confirmCancel ? (
        <Modal
          open
          onClose={() => setConfirmCancel(false)}
          title="Cancel this Reel?"
          description="This marks the Reel as cancelled. The temporary Cloudinary video is kept until you explicitly confirm deletion."
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmCancel(false)}>
                Keep Reel
              </Button>
              <Button variant="danger" loading={cancelling} onClick={handleCancel}>
                Cancel Reel
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            The metadata record stays in your Content Studio history.
          </p>
        </Modal>
      ) : null}

      {confirmDeleteVideo ? (
        <Modal
          open
          onClose={() => setConfirmDeleteVideo(false)}
          title="Confirm Cloudinary video deletion?"
          description="This permanently removes the temporary staging video from Cloudinary. Publishing metadata and history remain intact."
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmDeleteVideo(false)}>
                Keep video
              </Button>
              <Button variant="danger" loading={deletingVideo} onClick={handleDeleteStagingVideo}>
                Delete from Cloudinary
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            Asset: <code className="text-xs">{reel.cloudinary_public_id}</code>
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
