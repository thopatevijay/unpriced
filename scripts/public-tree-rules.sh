# shellcheck shell=bash
# What the public repo may not contain (ADR 0016, amended 2026-12-09). Sourced by make-public-snapshot.sh and
# make-public-history.sh so the snapshot and the filtered history apply the same rules.

# Every tracked path holding a raw CoinGecko response body, plus files kept private.
# shellcheck disable=SC2034
PUBLIC_EXCLUDED=(
  "tests/fixtures/coingecko"              # recorded CoinGecko responses (unit, integration, records, e2e replay)
  "tests/fixtures/ground-truth/coingecko" # recorded CoinGecko responses scored by the accuracy eval (M2-08)
  ".claude/settings.json"                 # local agent settings; holds the owner's absolute home path (BL-01 7543965168)
)
# JSON keys that only appear in CoinGecko response bodies (pools, trades, OHLCV, charts, token prices).
# shellcheck disable=SC2034
PUBLIC_CG_SHAPES='"(ohlcv_list|total_volumes|market_caps|base_token_price_usd|quote_token_price_usd|price_from_in_usd|price_to_in_usd|reserve_in_usd|total_reserve_in_usd|last_trade_timestamp|volume_in_usd|from_token_amount)"[[:space:]]*:'
# A local absolute home path (macOS or Linux) would name the machine's user (BL-01 7543965168).
# shellcheck disable=SC2034
PUBLIC_HOME_PATH='(/Users|/home)/[A-Za-z0-9._-]+/'
