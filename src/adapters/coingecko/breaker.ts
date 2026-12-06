// Circuit breaker for CoinGecko (architecture §6, ADR 0006). It opens after `threshold` consecutive
// 5xx or 429 responses; while open, a call fails at once with CircuitOpen and makes no network attempt.
// Once `cooldownMs` has passed, one trial call is let through and the window re-arms: a success closes
// the breaker, a 5xx/429 keeps it open, anything else leaves it to the next trial after another cooldown.
// The state is per process (one Workflow step's function instance); the scan that sees CircuitOpen is
// parked as waiting_for_data and resumes at its checkpoint.
import { CircuitOpen } from "@/core/market/port";

export const DEFAULT_BREAKER_THRESHOLD = 5;
export const DEFAULT_BREAKER_COOLDOWN_MS = 30_000;

export interface BreakerOptions {
  threshold?: number;
  cooldownMs?: number;
  now?: () => number;
}

export interface Breaker {
  /** Throws CircuitOpen while open; lets one trial through per cooldown. */
  check(): void;
  /** A 5xx or 429 response. */
  failure(): void;
  /** A response that is neither 5xx nor 429. */
  success(): void;
  isOpen(): boolean;
}

export function createBreaker(options: BreakerOptions = {}): Breaker {
  const threshold = options.threshold ?? DEFAULT_BREAKER_THRESHOLD;
  const cooldownMs = options.cooldownMs ?? DEFAULT_BREAKER_COOLDOWN_MS;
  const now = options.now ?? Date.now;
  let failures = 0;
  let openUntil: number | null = null;

  return {
    check() {
      if (openUntil === null) return;
      if (now() < openUntil) throw new CircuitOpen(new Date(openUntil));
      openUntil = now() + cooldownMs; // this call is the trial; others wait for the next window
    },
    failure() {
      failures += 1;
      if (failures >= threshold) openUntil = now() + cooldownMs;
    },
    success() {
      failures = 0;
      openUntil = null;
    },
    isOpen: () => openUntil !== null,
  };
}

/** The process-wide breaker every CoinGecko adapter instance shares by default. */
export const coingeckoBreaker: Breaker = createBreaker();
