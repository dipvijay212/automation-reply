import { Badge } from "@/components/ui/badge";
import { uniqueKeywords } from "@/lib/utils/keywords";

/** Read-only display of an automation's trigger keywords. */
export function KeywordChips({ keywords }: { keywords: readonly string[] }) {
  const list = uniqueKeywords(keywords);
  if (list.length === 0) return <span className="text-sm text-muted">No keywords</span>;

  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Trigger keywords">
      {list.map((keyword) => (
        <li key={keyword}>
          <Badge tone="brand" className="uppercase">
            {keyword}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
