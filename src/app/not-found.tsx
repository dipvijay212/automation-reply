import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { routes } from "@/lib/constants/routes";

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
      <p className="text-sm font-medium text-brand">404</p>
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="max-w-sm text-sm text-muted">
        The page you are looking for does not exist or may have moved.
      </p>
      <Link href={routes.home} className={buttonVariants()}>
        Go home
      </Link>
    </main>
  );
}
