# M2-GATE scenes 1–2: source links of the problem statement (README, Problem)

Checked 2026-12-07. Each link was checked three ways:
- `curl -sIL -o /dev/null -w '%{http_code}'` (HEAD, following redirects);
- a GET with a browser User-Agent;
- for the two sites that refuse non-browsers, Playwright Chromium, headless and headed.

The quote column says where the quoted text was found on the page.

| Source | URL | curl | Browser | Quote found |
|---|---|---|---|---|
| Koinly feedback, 2026-05-21 | https://feedback.koinly.io/bug-reports-public/p/solana-api-some-trades-with-fee-refunds-other-fees-are-not-merged-memecoins | 200 | 200 | yes, in the curl body: "show a lot of "Missing market price" errors", "manual workaround is not feasible" |
| Koinly feedback, 2025-03-26 | https://feedback.koinly.io/feature-requests/p/koinly-significant-data-inaccuracies-time-spent-fixing-exceeds-tax-prep-benefit | 200 | 200 | yes, in the curl body: "over 30 pages of errors that require manual correction" |
| CoinTracker support | https://support.cointracker.com/hc/en-us/articles/19701527932177 | **403** (Cloudflare `cf-mitigated: challenge`) | 200 in headed Chromium (title "Troubleshoot unsupported assets with a circle symbol – CoinTracker") | yes, in the browser: "assumes $0 in proceeds" |
| Koinly staff, forum | https://discuss.koinly.io/t/solana-token-pricing-questions/21014 | 200 | 200 | yes, in the curl body. The quote in §2 was a paraphrase; it now uses the exact wording |
| HMRC CRYPTO22500 | https://www.gov.uk/hmrc-internal-manuals/cryptoassets-manual/crypto22500 | 200 | 200 | yes, in the curl body: "worthless or of ‘negligible value’ while owned" |
| CoinGecko research (68.67%) | https://www.coingecko.com/research/publications/average-lifespan-of-pumpfun-tokens | **403** (Cloudflare `cf-mitigated: challenge`) | 200 in headed Chromium (title "The Average Lifespan of Pump.fun Memecoins Is Less Than a Day \| CoinGecko") | yes, in the browser: "68.67", "18.67" |

## Redirects

- `https://support.cointracker.io/hc/en-us/articles/19701527932177`, the URL in the research notes, makes one redirect to `support.cointracker.com`. §2 links the `.com` URL.
- `https://gov.uk/hmrc-internal-manuals/…/crypto22500` makes one redirect to `www.gov.uk`. §2 links the `www` URL.

## The two 403s

CoinTracker's help centre and coingecko.com sit behind a Cloudflare bot challenge:
- non-browser clients get `403` with `cf-mitigated: challenge`. That covers curl, curl with a browser User-Agent, and headless Chromium (page title "Just a moment...").
- a real browser gets `200` with the article.

The links work for the people who click them; automated link checks see the 403. The same applies to the receipt drawer's CoinGecko and Solscan links in `tests/e2e/gate-m2.prod.spec.ts`, which records their status rather than failing on a 403.
