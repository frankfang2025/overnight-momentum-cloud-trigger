# Overnight Momentum Cloud Trigger

This public repository contains only the generic timing trigger for a private
paper-trading application. It contains no account data, positions, strategy
configuration, API credentials, or authentication tokens.

Two independent GitHub-hosted lanes start several hours ahead of each trading
window and wait in the cloud until 09:30–10:00 plus 14:55/14:59 Asia/Shanghai. The
application server remains responsible for trading-day checks, market-data
freshness, T+1 rules, fills, persistence, and idempotency.
