import {
  templateValues,
  type AutomationLink,
  type AutomationProduct,
} from "@/lib/automations/checks";
import { MAX_DM_BYTES, byteLength, renderTemplate } from "@/lib/automations/template";
import { cn } from "@/lib/utils/cn";

/** The messages as plain text, with the chosen product and link filled in. */
export function MessagePreview({
  publicReply,
  privateReply,
  product,
  link,
}: {
  publicReply: string | null;
  privateReply: string;
  product: AutomationProduct | null;
  link: AutomationLink | null;
}) {
  const values = templateValues(product, link);
  const message = renderTemplate(privateReply, values);
  const size = byteLength(message);
  const bubble =
    "max-w-full rounded-2xl bg-surface-muted px-4 py-2.5 text-sm break-words whitespace-pre-wrap";
  return (
    <div className="flex flex-col gap-4" aria-label="Message preview">
      {publicReply === null ? null : (
        <div className="flex flex-col items-start gap-1">
          <p className="text-xs font-medium text-muted">Public comment reply</p>
          <p className={bubble}>{renderTemplate(publicReply, values) || "…"}</p>
        </div>
      )}
      <div className="flex flex-col items-start gap-1">
        <p className="text-xs font-medium text-muted">Private reply</p>
        <p className={bubble}>{message || "…"}</p>
        <p
          className={cn("text-xs tabular-nums", size > MAX_DM_BYTES ? "text-danger" : "text-muted")}
        >
          {size} of {MAX_DM_BYTES} bytes. ₹, emoji and Hindi letters count more than once.
        </p>
      </div>
      <p className="text-xs text-muted">
        Instagram adds a link to the commented post. Buttons and images aren&apos;t documented for
        this first message, so it&apos;s plain text.
      </p>
    </div>
  );
}
