# Workers (alpha) — lifecycle + surface swim-lanes

> Documentation only. These Mermaid diagrams live here so they diff cleanly
> against the code and get rendered inline on the dev-only
> `/project/[ref]/workers/_states` showcase page for design review.
> Export as PNG from the showcase page for hand-off to Claude Design when
> keynote-grade visuals are needed.

## Anchor: state machine

The one-source-of-truth for what a worker can be doing at any moment. Every
transition below produces a lifecycle event (visible in logs, tagged with
optional `reason` for `errored`). Nothing changes silently.

```mermaid
stateDiagram-v2
    [*] --> deploying
    deploying --> active     : build ok
    deploying --> errored    : build fail / entrypoint / deps

    active --> draining      : idle timeout | delete | suspend
    active --> errored       : crash | unresponsive

    draining --> suspended   : idle drained
    draining --> killed      : delete drained

    suspended --> resuming   : incoming request | resume
    suspended --> killed     : delete

    resuming --> active      : boot ok
    resuming --> errored     : boot fail

    errored --> resuming     : redeploy
    errored --> killed       : delete

    killed --> [*]
```

Notes:

- `suspended` is healthy-and-cheap, not an error. The colour it gets in the
  UI must never read as broken.
- `errored` is a single state with an optional `reason` (`crash`, `unresponsive`,
  `build`, `entrypoint`, `dependency`) — keeping the state count small avoids
  the "what's the difference between `crashed` and `errored`?" ambiguity.
- `killed` is terminal. The worker's slug/URL is released and can be
  reclaimed by a new deploy of the same name.
- No auto-restart at alpha. `errored` requires `redeploy` to recover.

## Happy path (Developer → CLI → Mgmt API → microVM → Dashboard)

The default `embed` scenario end-to-end. Each surface only sees what it
needs to see.

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant CLI
    participant API as Mgmt API
    participant VM as microVM
    participant Dash as Dashboard

    Dev->>CLI: supabase workers deploy embed
    CLI->>API: POST /v1/projects/{ref}/workers (zip)
    API->>VM: schedule + build image
    VM-->>API: state=deploying
    API-->>CLI: stream: deploying
    API-->>Dash: state=deploying (via list poll)
    VM->>VM: build + boot + inject secrets
    VM-->>API: state=active
    API-->>CLI: stream: active + endpoint URL
    API-->>Dash: state=active

    Dev->>API: curl endpoint (with anon key)
    API->>VM: forward request
    VM-->>API: 200 + body
    API-->>Dev: 200 + body
    VM-->>API: request log

    Note over VM: idle 20s+
    VM-->>API: state=draining
    VM-->>API: state=suspended
    API-->>Dash: state=suspended
```

## Unhappy path: runtime crash

An uncaught exception drops the process. The gateway starts returning 503;
the state flips; the developer notices via the dashboard error banner or a
tailed log.

```mermaid
sequenceDiagram
    participant Dev
    participant API as Mgmt API
    participant VM as microVM
    participant Dash as Dashboard

    Dev->>API: curl endpoint
    API->>VM: forward
    VM->>VM: uncaught exception
    VM-->>API: process exit + stderr
    VM-->>API: state=errored, reason=crash
    API-->>Dev: 502 (from gateway)
    API-->>Dash: state=errored, reason=crash
    Dash-->>Dev: red alert on Overview + Redeploy action
```

## Unhappy path: unresponsive (health-check timeout)

The process is running but no longer answering on `$PORT`. Health check
fails after N consecutive misses; treated as `errored` with a distinct
reason so the developer knows to look at hangs, not crashes.

```mermaid
sequenceDiagram
    participant API as Mgmt API
    participant VM as microVM
    participant Dash as Dashboard

    loop every 5s
        API->>VM: GET /$health
        VM--xAPI: no response
    end
    API-->>VM: state=errored, reason=unresponsive
    API-->>Dash: state=errored, reason=unresponsive
    Dash-->>Dash: lifecycle log line: "did not respond on $PORT"
```

## Unhappy path: build failure

Deploy fails before the worker ever becomes `active`. CLI exits non-zero;
dashboard shows the worker in `errored` with a build-log excerpt.

```mermaid
sequenceDiagram
    participant Dev
    participant CLI
    participant API as Mgmt API
    participant Builder
    participant Dash as Dashboard

    Dev->>CLI: supabase workers deploy embed
    CLI->>API: POST /workers
    API->>Builder: build image
    Builder->>Builder: pip install → dependency missing
    Builder-->>API: build failed + log tail
    API-->>CLI: stream: errored, reason=build
    API-->>Dash: state=errored, reason=build
    CLI-->>Dev: exit 1 + last 20 log lines
```

## Unhappy path: delete during in-flight

`supabase workers delete` transitions the worker to `draining` immediately.
In-flight requests get the drain window (short at alpha); new requests are
rejected by the gateway with 503.

```mermaid
sequenceDiagram
    participant Dev
    participant Client
    participant API as Mgmt API
    participant VM as microVM

    Client->>API: curl endpoint (in-flight)
    API->>VM: forward
    Dev->>API: supabase workers delete embed
    API-->>VM: state=draining
    API-->>Client: 503 (new requests only)
    VM-->>API: in-flight response
    VM-->>API: state=killed
    API-->>Dev: deleted
```

## Unhappy path: agent burst hits the 100-instance cap

An agent, doing what agents do, tries to deploy a 101st instance. The
mgmt-api rejects the deploy before any build starts — this is a soft rail
(no billing wall at alpha) so the message is actionable.

```mermaid
sequenceDiagram
    participant Agent
    participant CLI
    participant API as Mgmt API

    Agent->>CLI: supabase workers deploy #101
    CLI->>API: POST /workers (instances=1)
    API->>API: check usage (100 of 100 used)
    API-->>CLI: 409 cap_exceeded { used: 100, cap: 100 }
    CLI-->>Agent: exit 1 + "Project at cap. Delete a worker or reduce instances."
```

## Reading the diagrams

- Solid arrows are the transitions the alpha's mgmt-api can produce today
  (i.e. everything on the state machine).
- Dashed / `--x` arrows are non-responses / timeouts.
- Every unhappy path ends in either `errored` (recoverable via `redeploy`)
  or `killed` (terminal). There is no auto-recovery at alpha — the developer
  or agent is always in the loop.
