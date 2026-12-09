# Local stack. PORT_OFFSET shifts every port so parallel worktrees can run side by side:
#   make up                  -> app on :3000, Postgres on :5432
#   PORT_OFFSET=300 make up  -> app on :3300, Postgres on :5732
PORT_OFFSET ?= 0
APP_PORT := $(shell echo $$((3000 + $(PORT_OFFSET))))
# PG_PORT from the environment or the command line wins; otherwise it follows PORT_OFFSET (BL-01 7544370545:
# a plain `:=` silently ignored `PG_PORT=6232 make db-up`).
ifeq ($(origin PG_PORT),undefined)
PG_PORT := $(shell echo $$((5432 + $(PORT_OFFSET))))
endif
export PG_PORT

# Offset 0 is the ONE shared Postgres on :5432. Compose names a project after the directory, so `make db-up`
# in a worktree used to start a second container on :5432 (BL-01 7482702072). Every checkout at offset 0 now
# joins the main checkout's project, `unpriced`; other offsets keep their own per-worktree project.
ifeq ($(PORT_OFFSET),0)
export COMPOSE_PROJECT_NAME := unpriced
endif

DEV_PID := .next-dev.pid

.PHONY: up down check db-up

## Start Postgres (waits until healthy), then the Next.js dev server in the foreground.
up: db-up
	@echo "app: http://localhost:$(APP_PORT)  postgres: localhost:$(PG_PORT)"
	@sh -c 'echo $$$$ > $(DEV_PID); exec pnpm exec next dev --port $(APP_PORT)'

db-up:
	docker compose up -d --wait postgres

## Stop the dev server and Postgres (the data volume is kept; `docker compose down -v` drops it).
down:
	@if [ -f $(DEV_PID) ]; then kill "$$(cat $(DEV_PID))" 2>/dev/null || true; rm -f $(DEV_PID); fi
	@pids=$$(lsof -ti tcp:$(APP_PORT) -sTCP:LISTEN 2>/dev/null); \
	  if [ -n "$$pids" ]; then kill $$pids 2>/dev/null || true; fi
	docker compose down

## Lint, typecheck and unit tests (the same chain CI runs).
check:
	pnpm check
