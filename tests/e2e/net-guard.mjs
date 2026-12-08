// M4-06: preloaded into the e2e app (`NODE_OPTIONS=--import`), never part of the product. Every DNS lookup of a host
// that is not this machine is appended to E2E_NET_LOG; a real vendor host (CoinGecko, Helius, Solana) is also refused,
// so a request that escaped the replay server fails loudly and the run reports it ("real vendor hosts: N").
import dns from "node:dns";
import { appendFileSync } from "node:fs";

const LOG = process.env.E2E_NET_LOG;
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|::1|0\.0\.0\.0)$/i;
const VENDOR = /(^|\.)(coingecko\.com|helius-rpc\.com|helius\.xyz|helius\.dev|solana\.com)$/i;

function check(hostname) {
  const host = String(hostname ?? "");
  if (LOCAL.test(host)) return null;
  const vendor = VENDOR.test(host);
  if (LOG) appendFileSync(LOG, `${JSON.stringify({ at: new Date().toISOString(), host, vendor, pid: process.pid })}\n`);
  if (!vendor) return null;
  const err = new Error(`net-guard: ${host} is a real vendor host; the keyless e2e must use the replay server`);
  err.code = "ENOTFOUND";
  return err;
}

const lookup = dns.lookup;
dns.lookup = function guardedLookup(hostname, options, callback) {
  const err = check(hostname);
  if (err) {
    const cb = typeof options === "function" ? options : callback;
    process.nextTick(() => cb(err));
    return {};
  }
  return lookup.call(this, hostname, options, callback);
};

const promiseLookup = dns.promises.lookup;
dns.promises.lookup = function guardedPromiseLookup(hostname, options) {
  const err = check(hostname);
  return err ? Promise.reject(err) : promiseLookup.call(this, hostname, options);
};
