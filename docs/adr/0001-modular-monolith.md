# ADR 0001: Modular monolith with a pure core

Status: accepted (2026-12-05, kickoff Approval 2)

## Context
One solo builder, one runtime (TypeScript). The only async need is long scans, and those are handled by durable steps, not by separate services.

## Decision
A single Next.js 16 app. Domain modules live in `src/core/<module>` and import no framework, SDK or I/O. Vendors sit behind adapters in `src/adapters`. An ESLint import-boundary rule enforces this.

## Alternatives rejected
A separate worker service (different deploy, no different scaling profile yet); pnpm workspace packages (monorepo overhead for one person).

## Consequences
Cost to reverse: Low: modules can be extracted into packages later. The boundary rule keeps that cheap.
