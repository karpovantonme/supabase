# Workers (alpha) — end-to-end deploy walk-through

> Documentation only. This is the canonical **`embed` worker** scenario the
> Studio POC and the CLI are designed against — a real code-first path from
> empty repo to a running worker, no dashboard clicks required. All snippets
> below are illustrative; the real CLI is being built by @mattjo in parallel.
>
> Persona: a YC engineer prototyping an embeddings ingest endpoint. They want
> a small Python service that accepts POST requests with text, computes an
> embedding via an external provider, writes rows to their project's Postgres,
> and returns the row id. It has to run close to Postgres (that's the pitch)
> and cost nothing while idle.

## 0. Prereqs

```bash
brew install supabase/tap/supabase   # or `npm i -g supabase`
supabase link --project-ref <ref>    # link the CLI to the project
supabase secrets set OPENAI_API_KEY  # value the worker will read at runtime
```

Nothing Workers-specific yet — this is the standard Supabase CLI flow.

## 1. Write the app

The convention is `supabase/workers/<name>/`. Everything under that folder
is bundled and deployed together. No new project scaffolding — the CLI is
happy if the folder just exists.

`supabase/workers/embed/main.py`:

```python
import os
import httpx
import psycopg
from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI()
db  = psycopg.connect(os.environ["DATABASE_URL"])

class EmbedRequest(BaseModel):
    text: str

@app.post("/")
def embed(req: EmbedRequest):
    resp = httpx.post(
        "https://api.openai.com/v1/embeddings",
        headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
        json={"model": "text-embedding-3-small", "input": req.text},
        timeout=30,
    )
    vec = resp.json()["data"][0]["embedding"]
    with db.cursor() as cur:
        cur.execute(
            "INSERT INTO documents (content, embedding) VALUES (%s, %s) RETURNING id",
            (req.text, vec),
        )
        row_id = cur.fetchone()[0]
    db.commit()
    return {"id": row_id}
```

`supabase/workers/embed/requirements.txt`:

```
fastapi==0.115.0
httpx==0.27.0
psycopg[binary]==3.2.1
```

`supabase/workers/embed/Procfile` (optional — the CLI infers this if omitted):

```
web: uvicorn main:app --host 0.0.0.0 --port ${PORT:-8080}
```

Two environment variables are injected at runtime:

- `DATABASE_URL` — the project's Postgres connection string, over the local network.
- `OPENAI_API_KEY` — pulled from Secrets because `config.toml` declares it (next step).
- `PORT` — the port the worker must listen on. The default is `8080`.

## 2. Add config

Append to `supabase/config.toml`:

```toml
[workers.embed]
runtime   = "python"
size      = "2x1"
access    = "public"
instances = 1
secrets   = ["OPENAI_API_KEY"]
```

Everything else uses the documented defaults (see `config-toml.md`). Since
the worker lives under `supabase/workers/embed/`, `root` is inferred.

## 3. Deploy

```bash
$ supabase workers deploy embed
Deploying "embed" (python, 2x1, public, 1 instance)…
▸ Uploading source (12 files, 8.4 KB)
▸ Building image (python:3.14-slim + requirements.txt)
▸ Injecting secrets: OPENAI_API_KEY
▸ Scheduling onto microVM in us-west-1
● deploying → active   (0.9s)

  Endpoint: https://workers.supabase.co/v1/embed
  State:    active
  Instances: 1 (1 of 100 project instances used)

Follow with `supabase workers logs embed --follow`.
```

Under the hood the CLI calls the mgmt-api endpoints described in
`mgmt-api-shapes.md` and streams lifecycle events on the response.

## 4. Verify

```bash
$ curl -X POST https://workers.supabase.co/v1/embed \
    -H "Authorization: Bearer $SUPABASE_ANON_KEY" \
    -H "Content-Type: application/json" \
    -d '{"text": "hello workers"}'

{"id": 42}
```

The `Authorization` header is validated at the API Gateway against the
project's Supabase Auth key before the request reaches the worker — that's
the only auth Workers enforces at alpha. Anything beyond that (per-request
identity, custom scopes) is on the worker to implement.

## 5. Observe

The dashboard is read-mostly at alpha. Nothing was created there — the CLI
deploy is the source of truth. But the worker is visible everywhere it needs
to be:

- **`/project/<ref>/workers`** — the list shows `embed` with the runtime,
  state, and endpoint. `1 of 100 project instances used`.
- **`/project/<ref>/workers/embed`** (Overview) — last-24-hours metrics
  (Requests / Errors / Avg duration / Instances), errors-since-last-deploy,
  and the active deployment strip.
- **`/project/<ref>/workers/embed/logs`** — session-grouped log stream with
  the deploy session at the bottom and any requests since. A one-click deep
  link into Logs Explorer for the full history.

After ~20s of idle the worker scales to `suspended`; the next request wakes
it in under a second (`resuming → active`). This is the happy path.

## Unhappy paths

What happens when things go wrong — each of these has a fixture on the
dev-only `/workers/_states` showcase page, and they all appear inline in the
lifecycle diagram (`lifecycle-diagram.md`).

- **Build fails** (missing dependency, syntax error, invalid Dockerfile) —
  the deploy never reaches `active`. The CLI prints the build log tail and
  exits non-zero. The dashboard shows the worker in `errored` state with
  the build-log excerpt on the Overview tab.
- **Runtime crash** — an uncaught exception drops the process. `active →
  errored`. Overview surfaces the error with a **Redeploy** action; a stderr
  line appears in the latest session. No auto-restart at alpha.
- **Unresponsive** — the worker stops responding on `$PORT`. Health check
  fails, `active → errored` with `reason: unresponsive`. Same treatment as
  a crash.
- **Delete during in-flight** — `supabase workers delete embed` transitions
  the worker to `draining → killed` immediately; new requests get a `503`
  from the gateway; in-flight requests are allowed to finish only if they
  complete inside the drain window (short at alpha).
- **Project cap hit** — `supabase workers deploy` a 101st instance is
  rejected before any build starts. The CLI prints the current usage
  (`100 of 100 used`) and points at delete/reduce-instances. The dashboard's
  create dialog surfaces the same message inline (it's a soft rail, not a
  billing wall).

None of these produce silent state changes — every transition writes a
lifecycle event that shows up in logs and in the diagram.
