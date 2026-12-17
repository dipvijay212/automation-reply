import { z } from "zod";

import { templateProblem } from "@/lib/automations/template";
import { MATCH_MODES, REPLY_LIMITS } from "@/lib/constants/domain";
import { uniqueKeywords } from "@/lib/utils/keywords";

const template = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters`)
    .superRefine((value, ctx) => {
      const message = templateProblem(value);
      if (message) ctx.addIssue({ code: "custom", message });
    });

/**
 * What every automation needs, also a paused one. Whether it may be active is
 * decided by checkAutomation(), which needs the product, link and reel.
 */
export const automationFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Give the automation a name")
      .max(120, "Keep the name under 120 characters"),
    reelId: z.uuid("Choose a reel"),
    productId: z.uuid("Choose a product"),
    affiliateLinkId: z.uuid("Choose an affiliate link"),
    /** Separated by commas or new lines. */
    keywords: z
      .string()
      .max(5000)
      .transform((value) => uniqueKeywords(value.split(/[,\n]/)))
      .pipe(
        z
          .array(
            z.string().max(REPLY_LIMITS.keywordLength, {
              error: `Keywords can have at most ${REPLY_LIMITS.keywordLength} characters`,
            }),
          )
          .min(1, "Add at least one keyword with a letter or number")
          .max(REPLY_LIMITS.keywords, `Use at most ${REPLY_LIMITS.keywords} keywords`),
      ),
    matchMode: z.enum(MATCH_MODES),
    publicReplyEnabled: z.boolean(),
    publicReplyTemplate: template(REPLY_LIMITS.publicReply),
    privateReplyTemplate: template(REPLY_LIMITS.privateReply).pipe(
      z.string().min(1, "Write the private reply"),
    ),
    isActive: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.publicReplyEnabled && values.publicReplyTemplate === "") {
      ctx.addIssue({
        code: "custom",
        path: ["publicReplyTemplate"],
        message: "Write the public reply, or switch it off",
      });
    }
    if (values.matchMode === "contains" && values.keywords.some((k) => [...k].length < 2)) {
      ctx.addIssue({
        code: "custom",
        path: ["keywords"],
        message: "One character would match almost every comment. Use longer keywords",
      });
    }
  });
export type AutomationFormState = z.input<typeof automationFormSchema>;
export type AutomationFormValues = z.output<typeof automationFormSchema>;

export const AUTOMATION_STATUS_LABELS = {
  active: "Active",
  paused: "Paused",
  archived: "Archived",
} as const;
export type AutomationStatus = keyof typeof AUTOMATION_STATUS_LABELS;
export const AUTOMATION_PAGE_SIZE = 25;

const first = (value: unknown) => {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === "string" && single.trim() === "" ? undefined : single;
};
export const automationListParamsSchema = z.object({
  q: z.preprocess(first, z.string().trim().max(100).optional()).catch(undefined),
  status: z.preprocess(first, z.enum(["active", "paused", "archived"]).optional()).catch(undefined),
  reel: z.preprocess(first, z.uuid().optional()).catch(undefined),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(100_000)).catch(1),
});
export type AutomationListParams = z.output<typeof automationListParamsSchema>;
