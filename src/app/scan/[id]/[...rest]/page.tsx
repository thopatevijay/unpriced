import { notFound } from "next/navigation";

// An unknown path under a scan (a typo, or a page not built yet) renders the not-found page HERE, per request,
// so its scripts carry the CSP nonce src/proxy.ts sets on /scan/** (M4-01). Without this route Next.js would
// serve the prerendered /_not-found HTML, whose scripts have no nonce and are blocked. Real pages
// (/scan/[id]/dead, /export, …) are more specific and always win over this catch-all.
export default function UnknownScanPath(): never {
  notFound();
}
