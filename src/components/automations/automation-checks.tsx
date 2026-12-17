import { Alert } from "@/components/ui/alert";
import type { AutomationCheck } from "@/lib/automations/checks";

/** What stops an automation from being active, and what the admin should know. */
export function AutomationChecks({ check }: { check: AutomationCheck }) {
  return (
    <>
      {check.errors.length > 0 ? (
        <Alert tone="danger" title="Not ready to be active">
          <ul className="list-disc pl-4">
            {check.errors.map(({ field, message }) => (
              <li key={`${field}:${message}`}>{message}</li>
            ))}
          </ul>
        </Alert>
      ) : (
        <Alert tone="success" title="Ready to be active" />
      )}
      {check.warnings.map((warning) => (
        <Alert key={warning} tone="warning" title={warning} />
      ))}
    </>
  );
}
