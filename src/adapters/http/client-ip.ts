import { createHash } from "node:crypto";

/** The client IP as Vercel reports it (first `x-forwarded-for` hop), hashed: raw IPs are never stored or logged. */
export function ipHash(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(ip).digest("hex");
}
