import { useMemo } from 'react'
import { proxy, useSnapshot } from 'valtio'

import type {
  Worker,
  WorkerErrorReason,
  WorkerLifecycleEvent,
  WorkerLogLine,
} from '@/components/interfaces/Workers/Workers.types'
import {
  WORKER_INSTANCE_LIMITS,
  WORKER_MOCK_TIMERS,
  WORKER_REGION,
  WORKER_STATE_LABELS,
  type WorkerAccessMode,
  type WorkerLifecycleState,
  type WorkerRuntimeId,
  type WorkerSizeId,
} from '@/lib/constants/workers'

/**
 * There is no real Workers backend at alpha, so the dashboard is driven by
 * this valtio proxy store instead of react-query. It mirrors the
 * `sidebar-manager-state` pattern (proxy + useSnapshot hooks).
 *
 * Ordering convention: both `logs` and `lifecycle` are stored NEWEST-FIRST
 * (index 0 = most recent). Every mutation prepends with `.unshift()`. Preserve
 * this — the lifecycle and log feed render straight off index order.
 */

export const WORKERS_PROJECT_INSTANCE_CAP = WORKER_INSTANCE_LIMITS.projectCap

const HISTORY_LIMITS = { logs: 40, lifecycle: 20 } as const

let idCounter = 0
const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}`

const nowIso = () => new Date().toISOString()
const isoSecondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()

const REQUEST_PATHS = ['/', '/health', '/webhook', '/api/tasks', '/api/embed', '/render']
const REQUEST_METHODS = ['GET', 'POST', 'POST', 'GET', 'PUT']

const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)]

const makeRequestLog = (offsetSeconds = 0): WorkerLogLine => {
  const status = Math.random() > 0.92 ? pick([500, 502, 401]) : pick([200, 200, 200, 201, 204])
  return {
    id: nextId('log'),
    timestamp: isoSecondsAgo(offsetSeconds),
    level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
    kind: 'request',
    message: '',
    method: pick(REQUEST_METHODS),
    path: pick(REQUEST_PATHS),
    status,
    durationMs: Math.round(8 + Math.random() * 120),
  }
}

const makeStdoutLog = (message: string, offsetSeconds = 0): WorkerLogLine => ({
  id: nextId('log'),
  timestamp: isoSecondsAgo(offsetSeconds),
  level: 'info',
  kind: 'stdout',
  message,
})

const makeLifecycleLog = (
  state: WorkerLifecycleState,
  offsetSeconds = 0,
  note?: string,
  reason?: WorkerErrorReason
): WorkerLogLine => ({
  id: nextId('log'),
  timestamp: isoSecondsAgo(offsetSeconds),
  level: state === 'errored' ? 'error' : 'info',
  kind: 'lifecycle',
  state,
  reason,
  message: note ?? `Worker ${WORKER_STATE_LABELS[state].toLowerCase()}`,
})

const makeLifecycleEvent = (
  state: WorkerLifecycleState,
  offsetSeconds = 0,
  note?: string
): WorkerLifecycleEvent => ({
  id: nextId('lc'),
  timestamp: isoSecondsAgo(offsetSeconds),
  state,
  note,
})

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')

// ---------------------------------------------------------------------------
// Sample fleet — for pressure-testing the list at scale (the alpha cap is 100
// but it will be lifted, so the UI is designed for hundreds+). Agents tend to
// create fleets of related workers, so sample workers are grouped by tag.
// ---------------------------------------------------------------------------

export const SAMPLE_FLEET_TAGS = [
  'checkout-agent',
  'data-pipeline',
  'snap-demo',
  'web-scraper',
  'email-jobs',
  'image-jobs',
  'nightly-etl',
  'llm-router',
]

const SAMPLE_RUNTIMES: WorkerRuntimeId[] = ['node', 'deno', 'bun', 'python', 'dockerfile']
const SAMPLE_STATES: WorkerLifecycleState[] = [
  'active',
  'active',
  'active',
  'suspended',
  'suspended',
  'errored',
]

const buildSampleWorker = (index: number): Worker => {
  const tag = SAMPLE_FLEET_TAGS[index % SAMPLE_FLEET_TAGS.length]
  const runtime = pick(SAMPLE_RUNTIMES)
  const access: WorkerAccessMode = Math.random() < 0.6 ? 'public' : 'private'
  const state = pick(SAMPLE_STATES)
  const name = `${tag}-${String(index).padStart(3, '0')}`
  const slug = slugify(name)
  const createdSecondsAgo = Math.round(60 * (5 + Math.random() * 60 * 24))
  const idle = 120 + Math.round(Math.random() * 600)

  const events: { state: WorkerLifecycleState; offset: number; note?: string }[] = [
    { state: 'deploying', offset: createdSecondsAgo, note: 'Deploy started from CLI' },
    { state: 'active', offset: Math.max(0, createdSecondsAgo - 4) },
  ]
  if (state === 'suspended') {
    events.push({ state: 'draining', offset: idle + 2, note: 'Idle threshold reached' })
    events.push({ state: 'suspended', offset: idle })
  } else if (state === 'errored') {
    events.push({
      state: 'errored',
      offset: Math.round(createdSecondsAgo * 0.2),
      note: 'Uncaught exception: process exited with code 1',
    })
  }

  const lifecycle = events.map((e) => makeLifecycleEvent(e.state, e.offset, e.note)).reverse()

  const logs: WorkerLogLine[] = []
  if (access === 'public' && state === 'active') {
    for (let i = 0; i < 4; i++) logs.push(makeRequestLog(i * 4))
  } else if (access === 'private') {
    logs.push(makeStdoutLog('Batch complete: processed 128 rows', 6))
  }
  events.forEach((e) => logs.push(makeLifecycleLog(e.state, e.offset, e.note)))
  logs.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))

  return {
    id: nextId('wkr'),
    slug,
    name,
    runtime,
    size: pick<WorkerSizeId>(['2x1', '2x1', '4x2']),
    access,
    state,
    errorReason: state === 'errored' ? 'crash' : undefined,
    region: WORKER_REGION.id,
    instances: pick([1, 1, 1, 2, 3]),
    tags: [tag],
    createdAt: isoSecondsAgo(createdSecondsAgo),
    createdBy: pick([
      { type: 'cli' as const, name: 'agent deploy' },
      { type: 'user' as const, name: 'ana@acme.dev' },
    ]),
    idleSeconds: state === 'active' ? Math.round(Math.random() * 8) : idle,
    endpoint: access === 'public' ? `https://workers.supabase.co/v1/${slug}` : undefined,
    logs,
    lifecycle,
  }
}

export interface CreateWorkerInput {
  name: string
  runtime: WorkerRuntimeId
  size: WorkerSizeId
  access: WorkerAccessMode
  instances: number
  tags?: string[]
}

type WorkersMockData = {
  workers: Worker[]
}

type WorkersMockState = WorkersMockData & {
  createWorker: (input: CreateWorkerInput) => Worker
  seedSampleFleet: (count?: number) => void
  renameWorker: (id: string, name: string) => void
  simulateTraffic: (id: string) => void
  suspendWorker: (id: string) => void
  resumeWorker: (id: string) => void
  deleteWorker: (id: string) => void
  /**
   * Crash or hang a live worker — active → errored with a reason. Prototype of
   * the two most common runtime failure classes at alpha.
   */
  crashWorker: (id: string, reason?: 'crash' | 'unresponsive') => void
  /**
   * Fail a deploy before it reaches active — deploying → errored with a
   * build-class reason. Prototype of build/entrypoint/dependency failures.
   */
  failDeploy: (id: string, reason?: 'build' | 'entrypoint' | 'dependency') => void
}

export interface CapCheckResult {
  ok: boolean
  used: number
  cap: number
  message?: string
}

/**
 * Ask whether an additional `wantedInstances` deploy would fit under the
 * project cap. Standalone so the create dialog can surface it inline without
 * mutating state — matches how the mgmt-api will reject at the seam.
 */
export const checkInstanceCap = (wantedInstances: number): CapCheckResult => {
  const used = workersMockState.workers.reduce((sum, w) => sum + w.instances, 0)
  const cap = WORKERS_PROJECT_INSTANCE_CAP
  if (used + wantedInstances > cap) {
    return {
      ok: false,
      used,
      cap,
      message: `Project at ${used} of ${cap} instances used. Delete a worker or reduce instances before deploying.`,
    }
  }
  return { ok: true, used, cap }
}

const ERROR_LOG_MESSAGE: Record<WorkerErrorReason, string> = {
  crash: 'Uncaught exception: process exited with code 1',
  unresponsive: 'Health check failed: worker did not respond on $PORT',
  build: 'Build failed: check the build log',
  entrypoint: 'Build failed: entrypoint could not be resolved',
  dependency: 'Build failed: dependency install exited non-zero',
}

/** A friendly, unique-ish default name for the create form. */
export const generateWorkerName = () => `worker-${Math.floor(100000 + Math.random() * 899999)}`

const trimHistory = (worker: Worker) => {
  if (worker.logs.length > HISTORY_LIMITS.logs) worker.logs.length = HISTORY_LIMITS.logs
  if (worker.lifecycle.length > HISTORY_LIMITS.lifecycle)
    worker.lifecycle.length = HISTORY_LIMITS.lifecycle
}

const transition = (
  worker: Worker,
  state: WorkerLifecycleState,
  note?: string,
  reason?: WorkerErrorReason
) => {
  worker.state = state
  worker.lifecycle.unshift(makeLifecycleEvent(state, 0, note))
  worker.logs.unshift(makeLifecycleLog(state, 0, note, reason))
  trimHistory(worker)
}

const uniqueSlug = (name: string) => {
  const base = slugify(name) || 'worker'
  let slug = base
  let n = 2
  while (workersMockState.workers.some((w) => w.slug === slug)) slug = `${base}-${n++}`
  return slug
}

export const workersMockState: WorkersMockState = proxy<WorkersMockState>({
  // Demo starts empty — the first worker is created from the UI.
  workers: [],

  createWorker(input: CreateWorkerInput) {
    const slug = uniqueSlug(input.name)
    const endpoint =
      input.access === 'public' ? `https://workers.supabase.co/v1/${slug}` : undefined

    const worker: Worker = {
      id: nextId('wkr'),
      slug,
      name: input.name || slug,
      runtime: input.runtime,
      size: input.size,
      access: input.access,
      state: 'deploying',
      errorReason: undefined,
      region: WORKER_REGION.id,
      instances: input.instances,
      tags: input.tags ?? [],
      createdAt: nowIso(),
      createdBy: { type: 'user', name: 'you@supabase.io' },
      idleSeconds: 0,
      endpoint,
      logs: [makeLifecycleLog('deploying', 0, 'Deploy started from dashboard')],
      lifecycle: [makeLifecycleEvent('deploying', 0, 'Deploy started from dashboard')],
    }
    workersMockState.workers.unshift(worker)

    // Simulate the build finishing and the worker coming up.
    const newId = worker.id
    setTimeout(() => {
      const w = workersMockState.workers.find((x) => x.id === newId)
      if (!w || w.state !== 'deploying') return
      transition(w, 'active', 'Build complete, worker is live')
      if (w.access === 'public') w.logs.unshift(makeRequestLog(0))
      trimHistory(w)
    }, WORKER_MOCK_TIMERS.resumingDurationMs)

    return worker
  },

  seedSampleFleet(count = 240) {
    const fleet = Array.from({ length: count }, (_, i) => buildSampleWorker(i + 1))
    workersMockState.workers.unshift(...fleet)
  },

  // Rename updates the display name only — the slug (and its URL) stays
  // stable so navigation and CLI references don't break, matching how Edge
  // Function renames behave.
  renameWorker(id: string, name: string) {
    const worker = workersMockState.workers.find((w) => w.id === id)
    const trimmed = name.trim()
    if (!worker || !trimmed) return
    worker.name = trimmed
  },

  simulateTraffic(id: string) {
    const worker = workersMockState.workers.find((w) => w.id === id)
    if (!worker || worker.state === 'killed' || worker.state === 'deploying') return

    if (worker.state === 'suspended') {
      transition(worker, 'resuming', 'Traffic received, waking worker')
      const resumingId = worker.id
      setTimeout(() => {
        const w = workersMockState.workers.find((x) => x.id === resumingId)
        if (!w || w.state !== 'resuming') return
        w.idleSeconds = 0
        transition(w, 'active', 'Cold start complete in 0.9s')
        if (w.access === 'public') w.logs.unshift(makeRequestLog(0))
        trimHistory(w)
      }, WORKER_MOCK_TIMERS.resumingDurationMs)
      return
    }

    if (worker.state === 'active' || worker.state === 'errored') {
      if (worker.state === 'errored') {
        worker.errorReason = undefined
        transition(worker, 'active', 'Recovered after redeploy')
      }
      worker.idleSeconds = 0
      if (worker.access === 'public') worker.logs.unshift(makeRequestLog(0))
      else worker.logs.unshift(makeStdoutLog('Handled inbound event', 0))
      trimHistory(worker)
    }
  },

  suspendWorker(id: string) {
    const worker = workersMockState.workers.find((w) => w.id === id)
    if (!worker || worker.state !== 'active') return
    transition(worker, 'draining', 'Suspend requested, finishing in-flight requests')
    const wid = worker.id
    setTimeout(() => {
      const w = workersMockState.workers.find((x) => x.id === wid)
      if (!w || w.state !== 'draining') return
      transition(w, 'suspended', 'Scaled to zero — $0 while idle')
    }, WORKER_MOCK_TIMERS.drainingDurationMs)
  },

  resumeWorker(id: string) {
    const worker = workersMockState.workers.find((w) => w.id === id)
    if (!worker || (worker.state !== 'suspended' && worker.state !== 'errored')) return
    const wasErrored = worker.state === 'errored'
    transition(worker, 'resuming', wasErrored ? 'Restart requested' : 'Resume requested')
    if (wasErrored) worker.errorReason = undefined
    const wid = worker.id
    setTimeout(() => {
      const w = workersMockState.workers.find((x) => x.id === wid)
      if (!w || w.state !== 'resuming') return
      w.idleSeconds = 0
      transition(w, 'active', 'Cold start complete in 0.9s')
      if (w.access === 'public') w.logs.unshift(makeRequestLog(0))
      trimHistory(w)
    }, WORKER_MOCK_TIMERS.resumingDurationMs)
  },

  deleteWorker(id: string) {
    const index = workersMockState.workers.findIndex((w) => w.id === id)
    if (index === -1) return
    workersMockState.workers.splice(index, 1)
  },

  crashWorker(id: string, reason: 'crash' | 'unresponsive' = 'crash') {
    const worker = workersMockState.workers.find((w) => w.id === id)
    if (!worker || worker.state !== 'active') return
    worker.errorReason = reason
    worker.logs.unshift({
      id: nextId('log'),
      timestamp: nowIso(),
      level: 'error',
      kind: 'stdout',
      message: ERROR_LOG_MESSAGE[reason],
    })
    transition(worker, 'errored', ERROR_LOG_MESSAGE[reason], reason)
  },

  failDeploy(id: string, reason: 'build' | 'entrypoint' | 'dependency' = 'build') {
    const worker = workersMockState.workers.find((w) => w.id === id)
    if (!worker || worker.state !== 'deploying') return
    worker.errorReason = reason
    worker.logs.unshift({
      id: nextId('log'),
      timestamp: nowIso(),
      level: 'error',
      kind: 'stdout',
      message: ERROR_LOG_MESSAGE[reason],
    })
    transition(worker, 'errored', ERROR_LOG_MESSAGE[reason], reason)
  },
})

// ---------------------------------------------------------------------------
// Lifecycle ticker — lazily started, idempotent. Ages idle workers toward
// suspend and injects the occasional bit of background traffic so the fleet
// realistically fluctuates instead of flatlining during a demo.
// ---------------------------------------------------------------------------

let tickerStarted = false

export const ensureWorkersMockTicker = () => {
  if (tickerStarted || typeof window === 'undefined') return
  tickerStarted = true

  setInterval(() => {
    const tickSeconds = WORKER_MOCK_TIMERS.tickMs / 1000

    workersMockState.workers.forEach((worker) => {
      if (worker.state === 'active') {
        // ~20% chance of background traffic per active worker per tick.
        if (Math.random() < 0.2) {
          worker.idleSeconds = 0
          if (worker.access === 'public') worker.logs.unshift(makeRequestLog(0))
          else worker.logs.unshift(makeStdoutLog('Handled inbound event', 0))
          trimHistory(worker)
          return
        }

        worker.idleSeconds += tickSeconds
        if (worker.idleSeconds >= WORKER_MOCK_TIMERS.idleThresholdSeconds) {
          transition(worker, 'draining', 'Idle threshold reached, finishing in-flight requests')
          const drainingId = worker.id
          setTimeout(() => {
            const w = workersMockState.workers.find((x) => x.id === drainingId)
            if (!w || w.state !== 'draining') return
            transition(w, 'suspended', 'Scaled to zero — $0 while idle')
          }, WORKER_MOCK_TIMERS.drainingDurationMs)
        }
      } else if (worker.state === 'suspended') {
        worker.idleSeconds += tickSeconds
      }
    })
  }, WORKER_MOCK_TIMERS.tickMs)
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export const useWorkersFleet = () => {
  const snap = useSnapshot(workersMockState)
  return snap.workers as Worker[]
}

export const useWorkerBySlug = (slug?: string) => {
  const snap = useSnapshot(workersMockState)
  return useMemo(
    () => (snap.workers as Worker[]).find((w) => w.slug === slug),
    [snap.workers, slug]
  )
}

export const useInstancesUsed = () => {
  const snap = useSnapshot(workersMockState)
  return useMemo(
    () => (snap.workers as Worker[]).reduce((sum, w) => sum + w.instances, 0),
    [snap.workers]
  )
}
