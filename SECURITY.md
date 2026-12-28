# Security Policy

## Scope

This repository (`skedswift-agent-kit`) contains only public, zero-secret client tooling, agent skills, starter recipes, synthetic fixtures, and documentation. Private server source code, OAuth secrets, billing logic, and customer data are never stored here.

## Reporting a Vulnerability

Do **not** open a public issue containing credentials, tokens, customer handles, private video URLs, or exploitable proof-of-concept payloads against live customer accounts.

Report suspected security issues through:
- **GitHub Security Advisories** on this repository (preferred private channel once published), or
- The official SkedSwift security page: [https://skedswift.com/security](https://skedswift.com/security).

## Zero-Secret & Safety Guarantees

- CLI commands (`doctor`, `fit`, `demo`, `brief`) transmit **zero** `Authorization` or `Cookie` headers.
- `brief --preview` runs 100% locally and never performs network requests.
- `validateBaseUrl` rejects non-HTTPS URLs except literal `http://127.0.0.1` and `http://localhost` for local loopback testing.
- All starter fixtures are synthetic (`demo: true`, `published: false`).
- External sends in `examples/n8n/skedswift-updates-review-router.json` are disabled by default.
- Never paste API keys, OAuth access tokens, card details, or customer media into issues, PRs, or local brief JSON files.
