# Workers (alpha) — `config.toml`

> Documentation only. Nothing in the Studio code depends on this file — it
> captures the CLI-side config shape the dashboard POC is designed around, so
> the CLI, mgmt-api, and dashboard can converge. Values mirror
> `apps/studio/lib/constants/workers.ts`.

The Supabase CLI reads a `[workers]` and one or more `[workers.<name>]` sections
from the project's `supabase/config.toml`, alongside the existing
`[functions.<slug>]` blocks so users on Edge Functions recognize the shape.

## Example

```toml
# supabase/config.toml — Workers section

[workers]
# Convention: workers under supabase/workers/<name>/ are auto-discovered.
# Override where the CLI looks with `directory`. This is the ONE
# sensible-default: a worker in supabase/workers/embed/ is deployable with
# no [workers.embed] block at all — the CLI infers everything else.
# directory = "./supabase/workers"

[workers.embed]
runtime    = "python"          # node | deno | bun | python | dockerfile
size       = "2x1"             # 2x1 (2GB/1vCPU) | 4x2 (4GB/2vCPU) — no resize
instances  = 2                 # 1..10 per deploy; project cap 100
access     = "public"          # public | private
# root      = "./services/embed"     # optional, only if not under directory/<name>
# entrypoint = "python main.py"      # optional, inferred from runtime otherwise
secrets    = ["OPENAI_API_KEY"]      # names only — values live in the Secrets API
# region is deliberately omitted — locked to us-west-1 at alpha.
```

## Field reference

| Key            | Required? | Default                        | Notes |
| -------------- | --------- | ------------------------------ | ----- |
| `runtime`      | no        | detected from `root` contents  | `node` (`package.json`), `deno` (`deno.json`), `bun` (`bun.lock`), `python` (`pyproject.toml`, `requirements.txt`), `dockerfile` (`Dockerfile`). |
| `size`         | no        | `2x1`                          | No resize — to change, delete and redeploy. |
| `instances`    | no        | `1`                             | Project cap 100 total; deploy is rejected if it would push over. |
| `access`       | no        | `public`                        | Private is only meaningful with a Dockerfile. |
| `root`         | no        | `directory/<name>`             | Only set when the code lives outside `directory`. |
| `entrypoint`   | no        | runtime-inferred                | See below. |
| `secrets`      | no        | `[]`                            | Names only. Values are injected at deploy time from the project's Secrets API. |
| `region`       | —         | `us-west-1` (locked)           | Not settable at alpha. Adding it later is additive. |

Entrypoint inference follows the same map as `WorkerSettingsTab.tsx`:

| Runtime    | Default entrypoint     |
| ---------- | ---------------------- |
| `node`     | `node index.js`        |
| `deno`     | `deno run --allow-net main.ts` |
| `bun`      | `bun run index.ts`     |
| `python`   | `python main.py`       |
| `dockerfile` | Dockerfile `CMD`     |

## Directory discovery

With `directory = "./supabase/workers"` (the default), the CLI treats every
subdirectory as a worker whose slug is the folder name. A `[workers.<name>]`
block overrides the inferred values for that worker; the two coexist.

Layout that Just Works:

```
supabase/
├── config.toml            # [workers] can be entirely omitted
└── workers/
    ├── embed/
    │   ├── main.py
    │   └── requirements.txt
    └── digest/
        ├── index.ts
        └── package.json
```

`supabase workers deploy` from anywhere inside the project deploys both.
`supabase workers deploy embed` deploys just that one.

## Resolution precedence

For any given worker, values resolve in this order (highest wins):

1. CLI flag (`--runtime`, `--size`, `--access`, `--instances`)
2. `[workers.<name>]` in `config.toml`
3. Auto-detection from `root` contents (runtime only)
4. Interactive prompt if still missing
5. Documented default from the table above

The CLI offers to write interactive answers back to `config.toml` on first
run — the round-trip is a separate UX call (see `cli-spec.md`), noted as
follow-up work.

## What is deliberately NOT in the config

- **Region** — locked to `us-west-1` at alpha, so allowing it in config would
  invite bug reports about a knob that does nothing.
- **CPU / wall-time limits** — no metering at alpha; sizes are the only
  resource knob.
- **Load balancing** — not available at alpha (each request reaches one
  instance).
- **Persistent disk / volumes** — instances are stateless.
- **Deploy history / rollback** — no history at alpha; delete + redeploy is
  the only versioning.

## Secrets

`secrets` lists variable *names* the worker needs. At deploy time the CLI
pulls their values from the project's Secrets API and injects them as
environment variables — so the same `config.toml` can be checked in without
leaking any values. Missing secrets fail the deploy with an actionable error
(name of the missing secret, link to the Secrets page). Users manage values
in the existing Supabase Secrets API — Workers does not introduce its own
secrets store at alpha.
