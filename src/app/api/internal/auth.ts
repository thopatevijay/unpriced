import { createHash, timingSafeEqual } from "node:crypto";

// Guard for /api/internal/*: `Authorization: Bearer $CRON_SECRET`. With no secret configured (Preview)
// every request is refused.

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function isAuthorized(header: string | null, secret: string | undefined = process.env.CRON_SECRET): boolean {
  if (!secret || !header) return false;
  // Compare fixed-length digests so neither the length nor the content leaks through timing.
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

export function unauthorized(): Response {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}
