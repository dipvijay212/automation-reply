# Services

Server-only business logic, one file per domain (`products.service.ts`,
`automations.service.ts`, ...). Each service:

- imports `server-only`;
- is called from Server Components, Server Actions, Route Handlers or jobs,
  never from Client Components;
- calls `requireAdmin()` (or verifies a webhook/cron signature) before
  touching private data;
- returns plain data or `ActionResult<T>`; it does not render UI.
