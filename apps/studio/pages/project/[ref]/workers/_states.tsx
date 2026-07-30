import { useRouter } from 'next/router'
import { useEffect } from 'react'
import { Mermaid } from 'ui-patterns/Mermaid'

import { STATE_FIXTURES } from '@/components/interfaces/Workers/__fixtures__/states'
import { WorkerOverviewTab } from '@/components/interfaces/Workers/WorkerDetail/WorkerOverviewTab'
import { WorkerStateBadge } from '@/components/interfaces/Workers/WorkerBadges'
import { DefaultLayout } from '@/components/layouts/DefaultLayout'
import { IS_PLATFORM } from '@/lib/constants'
import type { NextPageWithLayout } from '@/types'

// ---------------------------------------------------------------------------
// Diagram sources — kept inline so this page is self-contained and diff-able.
// The definitive copies live in specs/workers-alpha/lifecycle-diagram.md;
// keep the two in sync when either changes.
// ---------------------------------------------------------------------------

const STATE_DIAGRAM = `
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
`

const HAPPY_PATH_DIAGRAM = `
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
    API-->>Dash: state=deploying
    VM->>VM: build + boot + inject secrets
    VM-->>API: state=active
    API-->>CLI: stream: active + endpoint URL
    API-->>Dash: state=active
    Dev->>API: curl endpoint (with anon key)
    API->>VM: forward request
    VM-->>API: 200 + body
    API-->>Dev: 200 + body
    Note over VM: idle 20s+
    VM-->>API: state=draining
    VM-->>API: state=suspended
    API-->>Dash: state=suspended
`

const CRASH_DIAGRAM = `
sequenceDiagram
    participant Dev as Developer
    participant API as Mgmt API
    participant VM as microVM
    participant Dash as Dashboard
    Dev->>API: curl endpoint
    API->>VM: forward
    VM->>VM: uncaught exception
    VM-->>API: process exit + stderr
    VM-->>API: state=errored (reason=crash)
    API-->>Dev: 502
    API-->>Dash: state=errored (reason=crash)
`

const UNRESPONSIVE_DIAGRAM = `
sequenceDiagram
    participant API as Mgmt API
    participant VM as microVM
    participant Dash as Dashboard
    loop every 5s
        API->>VM: GET /$health
        VM--xAPI: no response
    end
    API-->>VM: state=errored (reason=unresponsive)
    API-->>Dash: lifecycle: did not respond on $PORT
`

const BUILD_FAIL_DIAGRAM = `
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
    API-->>CLI: stream: errored (reason=build)
    API-->>Dash: state=errored
    CLI-->>Dev: exit 1 + last 20 log lines
`

const DELETE_IN_FLIGHT_DIAGRAM = `
sequenceDiagram
    participant Dev
    participant Client
    participant API as Mgmt API
    participant VM as microVM
    Client->>API: curl endpoint (in-flight)
    API->>VM: forward
    Dev->>API: supabase workers delete embed
    API-->>VM: state=draining
    API-->>Client: 503 (new requests)
    VM-->>API: in-flight response
    VM-->>API: state=killed
    API-->>Dev: deleted
`

const CAP_HIT_DIAGRAM = `
sequenceDiagram
    participant Agent
    participant CLI
    participant API as Mgmt API
    Agent->>CLI: supabase workers deploy #101
    CLI->>API: POST /workers (instances=1)
    API->>API: check usage (100 of 100 used)
    API-->>CLI: 409 cap_exceeded
    CLI-->>Agent: exit 2 + "Project at cap"
`

/**
 * Dev-only showcase route. Renders the lifecycle diagrams and every fixture
 * `Worker` variant side-by-side so design can review the whole state space
 * without triggering transitions. Not exposed in the sidebar and gated on
 * non-platform builds — screenshot it, don't ship it.
 */
const WorkerStatesShowcase: NextPageWithLayout = () => {
  const router = useRouter()

  // Gate: only reachable in local demo mode. On platform, bounce back to the
  // list — the fixtures reveal internal state and shouldn't render there.
  useEffect(() => {
    if (!IS_PLATFORM) return
    const ref = router.query.ref
    if (typeof ref === 'string') router.replace(`/project/${ref}/workers`)
  }, [router])

  if (IS_PLATFORM) return null

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-12 px-6 py-10">
      <header className="flex flex-col gap-2">
        <p className="text-xs uppercase tracking-wide text-foreground-lighter">
          Dev-only · Workers alpha
        </p>
        <h1 className="text-2xl text-foreground">State variants + lifecycle diagrams</h1>
        <p className="max-w-2xl text-sm text-foreground-light">
          Every mock state rendered side-by-side for design review. Screenshot the sections
          you need — the definitive diagram source lives in{' '}
          <code className="text-code-inline">specs/workers-alpha/lifecycle-diagram.md</code>.
        </p>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm text-foreground">State machine</h2>
        <p className="text-sm text-foreground-light">
          One state per node; `errored` carries an optional `reason` so the number of states
          stays small. No auto-restart at alpha — recovery is always `redeploy`.
        </p>
        <Mermaid chart={STATE_DIAGRAM} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm text-foreground">Happy path — CLI → Mgmt API → microVM → Dashboard</h2>
        <Mermaid chart={HAPPY_PATH_DIAGRAM} />
      </section>

      <section className="flex flex-col gap-6">
        <h2 className="text-sm text-foreground">Unhappy paths</h2>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-foreground-light">Runtime crash</p>
          <Mermaid chart={CRASH_DIAGRAM} />
        </div>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-foreground-light">Unresponsive (health-check timeout)</p>
          <Mermaid chart={UNRESPONSIVE_DIAGRAM} />
        </div>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-foreground-light">Build failure</p>
          <Mermaid chart={BUILD_FAIL_DIAGRAM} />
        </div>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-foreground-light">Delete during in-flight requests</p>
          <Mermaid chart={DELETE_IN_FLIGHT_DIAGRAM} />
        </div>
        <div className="flex flex-col gap-3">
          <p className="text-sm text-foreground-light">Cap hit (agent burst)</p>
          <Mermaid chart={CAP_HIT_DIAGRAM} />
        </div>
      </section>

      <section className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm text-foreground">Overview tab — every state variant</h2>
          <p className="text-sm text-foreground-light">
            Each block renders the real `WorkerOverviewTab` against a frozen fixture worker.
            Use these for design review, screenshots, and hand-off.
          </p>
        </div>

        {STATE_FIXTURES.map((fixture) => (
          <article
            key={fixture.key}
            className="overflow-hidden rounded-md border border-default bg-background"
          >
            <div className="flex flex-wrap items-center gap-3 border-b border-default bg-surface-100 px-6 py-3">
              <WorkerStateBadge state={fixture.worker.state} />
              <p className="text-sm text-foreground">{fixture.label}</p>
              <p className="text-sm text-foreground-lighter">— {fixture.caption}</p>
              <code className="ml-auto text-xs text-foreground-lighter">{fixture.worker.slug}</code>
            </div>
            <WorkerOverviewTab worker={fixture.worker} />
          </article>
        ))}
      </section>
    </div>
  )
}

WorkerStatesShowcase.getLayout = (page) => <DefaultLayout>{page}</DefaultLayout>

export default WorkerStatesShowcase
