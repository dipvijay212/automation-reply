"use client";

import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { importEarningsAction } from "@/lib/earnings/actions";
import { IMPORT_TEMPLATE, parseEarningsCsv } from "@/lib/earnings/import";
import { callAction } from "@/lib/utils/call-action";
import { MAX_IMPORT_ROWS, MAX_IMPORT_SIZE } from "@/lib/validations/earnings";

const SHOWN_ERRORS = 8;

type Checked = { text: string; count: number; errors: string[] };

async function check(file: File): Promise<Checked> {
  if (file.size > MAX_IMPORT_SIZE) {
    return { text: "", count: 0, errors: ["The file is too large. Split it into smaller ones."] };
  }
  const text = await file.text();
  const { rows, errors } = parseEarningsCsv(text);
  return { text, count: rows.length, errors };
}

export function ImportEarningsButton() {
  const id = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [pending, startTransition] = useTransition();

  const choose = async (file: File | undefined) => {
    setChecked(null);
    if (!file) return;
    try {
      setChecked(await check(file));
    } catch {
      setChecked({ text: "", count: 0, errors: ["The file can't be read."] });
    }
  };
  const submit = (text: string) =>
    startTransition(async () => {
      const result = await callAction(() => importEarningsAction(text));
      if (!result.ok) {
        toast.error(result.error, { duration: 10_000 });
        return;
      }
      toast.success(result.message);
      setOpen(false);
      router.refresh();
    });

  const usable = checked !== null && checked.errors.length === 0;
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setChecked(null);
          setOpen(true);
        }}
      >
        <Upload className="size-4" aria-hidden />
        Import CSV
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Import commissions"
        description="Copy the rows of a program's report into the template and save it as CSV."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              onClick={() => checked && submit(checked.text)}
              loading={pending}
              disabled={!usable}
            >
              {usable
                ? `Import ${checked.count} ${checked.count === 1 ? "row" : "rows"}`
                : "Import"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 text-sm">
          <a
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(IMPORT_TEMPLATE)}`}
            download="dealkhoj-earnings.csv"
            className="self-start font-medium text-brand hover:underline"
          >
            Download the template
          </a>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted">
            <dt className="font-mono text-foreground">date</dt>
            <dd>2026-12-05, or day first: 05/12/2026</dd>
            <dt className="font-mono text-foreground">program</dt>
            <dd>The name as in DealKhoj, for example EarnKaro</dd>
            <dt className="font-mono text-foreground">status</dt>
            <dd>estimated, pending, confirmed or paid</dd>
            <dt className="font-mono text-foreground">amount</dt>
            <dd>Rupees. Negative if it was taken back</dd>
            <dt className="font-mono text-foreground">reference</dt>
            <dd>
              The report&apos;s own ID. A row with a known reference updates that entry instead of
              adding another
            </dd>
            <dt className="font-mono text-foreground">note</dt>
            <dd>Optional</dd>
          </dl>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={id} className="font-medium">
              CSV file, up to {MAX_IMPORT_ROWS} rows
            </label>
            <input
              id={id}
              type="file"
              accept=".csv,text/csv"
              disabled={pending}
              onChange={(event) => void choose(event.target.files?.[0])}
              className="text-sm file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-border-strong file:bg-surface file:px-3 file:py-2 file:text-sm file:font-medium"
            />
          </div>
          {checked && checked.errors.length > 0 ? (
            <Alert tone="danger" title="Nothing can be imported yet">
              <ul>
                {checked.errors.slice(0, SHOWN_ERRORS).map((error) => (
                  <li key={error}>{error}</li>
                ))}
                {checked.errors.length > SHOWN_ERRORS ? (
                  <li>And {checked.errors.length - SHOWN_ERRORS} more.</li>
                ) : null}
              </ul>
            </Alert>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
