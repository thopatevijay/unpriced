import pino, { type DestinationStream, type Logger } from "pino";
import { REDACT_PATHS, REDACTED, scrubString, scrubValue } from "./redact";

export type { Logger };

// Structured JSON logs (engineering standards §11). One line per event; a scan's lines share `scanId`
// so a Sentry event carrying the same scanId leads straight to them. Never log a raw response body,
// a Koinly row or a key: the redaction below is the backstop, not a licence.
export interface LoggerOptions {
  level?: string;
  /** Test hook: write to this stream instead of stdout. */
  destination?: DestinationStream;
}

/** A valid pino level from `raw` (case-insensitive), else `info`: a bad LOG_LEVEL must not crash a route. */
export function resolveLevel(raw: string | undefined): string {
  const level = raw?.trim().toLowerCase();
  return level && (level === "silent" || level in pino.levels.values) ? level : "info";
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const config: pino.LoggerOptions = {
    level: resolveLevel(options.level ?? process.env.LOG_LEVEL),
    base: { service: "unpriced", env: process.env.VERCEL_ENV ?? process.env.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: [...REDACT_PATHS], censor: REDACTED },
    formatters: {
      level: (label) => ({ level: label }),
      // Covers what fixed paths cannot: key queries in any `url` (or other string) and sensitive keys
      // at any depth.
      log: (object) => scrubValue(object),
    },
    hooks: {
      // The message string itself can quote a URL.
      logMethod(args, method) {
        method.apply(this, args.map((a) => (typeof a === "string" ? scrubString(a) : a)) as Parameters<typeof method>);
      },
    },
  };
  return options.destination ? pino(config, options.destination) : pino(config);
}

/** The process-wide logger. Derive per-scan loggers with {@link scanLogger}. */
export const logger: Logger = createLogger();

/** A child logger whose every line carries the scan id and the Workflow step name. */
export function scanLogger(scanId: string, step: string, parent: Logger = logger): Logger {
  return parent.child({ scanId, step });
}
