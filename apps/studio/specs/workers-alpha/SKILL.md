---
name: supabase-workers
description: Deploy and manage Supabase Workers (managed compute in microVMs next to your Postgres) from an agent. Use when the user wants to deploy, list, inspect logs for, or delete a Worker. Alpha — CLI-driven, no MCP tools.
---

# Supabase Workers (alpha)

Supabase Workers run managed compute in microVMs in the same region as a
project's Postgres. This skill lets an agent operate Workers through the
Supabase CLI. There are **no MCP tools** for Workers at alpha — this SKILL file
is the entire agent surface.

## Hard constraints (do not design around these)

- **Naming**: call it a "Worker" / "Workers".
- **Sizes**: exactly two — `2x1` (2 GB / 1 vCPU) and `4x2` (4 GB / 2 vCPU).
  There is **no resize**. To change size, delete and redeploy.
- **Runtimes**: Node.js 24, Deno 2.9, Bun (latest stable), Python 3.14,
  Dockerfile. **No Rust.**
- **Region**: always US West, always locked (deploys next to the DB).
- **Instances**: 1–10 per deploy (default 1), hard cap of 100 per project.
- **No pricing or metering** at alpha — never quote a dollar rate or cost
  estimate. The instance cap ("N of 100 used") is the only budget signal.
- **Access modes**: `public` (HTTP via the API Gateway; every request needs a
  valid Supabase Auth key) or `private` (no endpoint; only meaningful with a
  Dockerfile; its logs are its product).
- **Not available**: cost estimator, `--from-function` upgrade, deployment
  history, rollback, branching, persistent disk, dependency scanning, built-in
  load balancing, a local `serve` command, secret cloaking.

## Recipes

### Deploy a worker (code-first, via `config.toml`)

Prefer writing config to `supabase/config.toml` and running a bare deploy —
that's the code-first path and it round-trips cleanly if the user commits
the file. Only reach for flags when the user explicitly asks for a one-off.

1. Place code under `supabase/workers/<name>/` (this directory is
   auto-discovered — nothing else to configure for that convention).
2. Append a `[workers.<name>]` block to `supabase/config.toml`:

   ```toml
   [workers.embed]
   runtime   = "python"
   size      = "2x1"
   access    = "public"
   instances = 1
   secrets   = ["OPENAI_API_KEY"]     # names only — values live in Secrets API
   ```

3. Deploy:

   ```bash
   supabase workers deploy embed
   ```

Report back the endpoint (public) or that it has no endpoint (private). Never
promise autoscaling or load balancing.

### Deploy without config (flags only)

Fallback when the user isn't ready to touch `config.toml`:

```bash
supabase workers deploy my-worker --runtime node --size 2x1 --access public --instances 1
```

### List / inspect

```bash
supabase workers list
supabase workers logs my-worker --follow
```

When summarizing logs, keep lifecycle events distinct from request/stdout lines.

### Delete

```bash
supabase workers delete my-worker
```

Warn the user first: deletion is immediate, there is no drain period, and a
public endpoint stops responding right away. Deleting frees its instances.

### Recover from an errored deploy

`errored` is a single state with an optional `reason` (`build`,
`entrypoint`, `dependency`, `crash`, `unresponsive`). There is no
auto-restart at alpha — recovery is always a `redeploy`.

1. Read the last few lines of `supabase workers logs <name>` to find the
   `ERROR` lifecycle line and the `reason`.
2. If `reason=build|entrypoint|dependency`: fix the source and re-run
   `supabase workers deploy <name>`.
3. If `reason=crash|unresponsive`: fix the code, then redeploy the same way.
   Do NOT try to `resume` an errored worker — the state machine treats
   redeploy as the recovery edge.

### Handle the project cap

If a deploy fails with exit code `2` (`cap_exceeded`), the project is at
100 of 100 instances. Options: delete an unused worker
(`supabase workers delete <name>`), or reduce `instances` in a fatter
worker's `[workers.<name>]` block. Do not silently retry.

## Honesty rules

- If asked to resize, explain there is no resize — offer delete + redeploy.
- If asked about cost, explain there is no metering at alpha; report the
  instance count against the cap instead.
- If asked to upgrade an Edge Function into a Worker, explain that flow doesn't
  exist yet.
- If asked to auto-restart a crashed worker, explain there is no auto-restart
  at alpha; the user or agent must `redeploy`.
