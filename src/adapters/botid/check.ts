import { checkBotId } from "botid/server";

// Vercel BotID (ADR 0009) behind one function, so the route never touches the SDK.
// On Vercel every request is classified for real. Anywhere else (next dev, next start, vitest, CI) BotID
// runs in development mode: human by default, or the verdict named by BOTID_DEV_BYPASS. BotID itself
// ignores the bypass outside development mode, so the env var cannot switch protection off on Vercel.

export type BotVerdict = "human" | "bot";

const BYPASSES = ["HUMAN", "BAD-BOT", "GOOD-BOT"] as const;
type Bypass = (typeof BYPASSES)[number];

/** Development-mode verdict: BOTID_DEV_BYPASS when valid, else HUMAN (BotID's own default, minus its warning). */
function bypassFromEnv(raw: string | undefined): Bypass {
  return (BYPASSES as readonly string[]).includes(raw ?? "") ? (raw as Bypass) : "HUMAN";
}

/** Only a human verdict may start a scan: verified bots (crawlers) have no reason to POST one either. */
export async function checkBot(env: NodeJS.ProcessEnv = process.env): Promise<BotVerdict> {
  const verdict = await checkBotId({
    developmentOptions: { isDevelopment: env.VERCEL !== "1", bypass: bypassFromEnv(env.BOTID_DEV_BYPASS) },
  });
  return verdict.isHuman && !verdict.isBot ? "human" : "bot";
}
