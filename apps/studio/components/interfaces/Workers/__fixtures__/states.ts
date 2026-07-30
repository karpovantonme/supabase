/**
 * Fixture workers for the dev-only `/workers/_states` showcase page.
 *
 * Each fixture is a fully-formed `Worker` object frozen at a specific
 * lifecycle state, so design can review every variant of the detail-page UI
 * side-by-side without triggering state transitions.
 *
 * Timestamps are hardcoded (not relative to `now`) so screenshots and the
 * relative-time strings on the Overview tab stay stable across renders. Do
 * not import this file outside the showcase route.
 */

import type { Worker, WorkerLifecycleEvent, WorkerLogLine } from '../Workers.types'
import { WORKER_REGION } from '@/lib/constants/workers'

const HOUR = 60 * 60 * 1000
const isoAgoMs = (base: number, offsetMs: number) => new Date(base - offsetMs).toISOString()

// Use a fixed anchor so relative times are deterministic across renders. The
// anchor is arbitrary — chosen to keep "N hours ago" copy sensible.
const ANCHOR = Date.UTC(2026, 6, 30, 12, 0, 0) // 2026-07-30 12:00:00Z

let counter = 0
const nextId = (prefix: string) => `${prefix}-fixture-${(counter++).toString(36)}`

const requestLog = (offsetMs: number, status = 200, path = '/'): WorkerLogLine => ({
  id: nextId('log'),
  timestamp: isoAgoMs(ANCHOR, offsetMs),
  level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
  kind: 'request',
  message: '',
  method: 'POST',
  path,
  status,
  durationMs: 45 + (status >= 500 ? 30 : 0),
})

const stdoutLog = (offsetMs: number, message: string, level: WorkerLogLine['level'] = 'info'): WorkerLogLine => ({
  id: nextId('log'),
  timestamp: isoAgoMs(ANCHOR, offsetMs),
  level,
  kind: 'stdout',
  message,
})

const lifecycleLog = (
  offsetMs: number,
  state: WorkerLogLine['state'],
  message: string,
  reason?: WorkerLogLine['reason']
): WorkerLogLine => ({
  id: nextId('log'),
  timestamp: isoAgoMs(ANCHOR, offsetMs),
  level: state === 'errored' ? 'error' : 'info',
  kind: 'lifecycle',
  state,
  reason,
  message,
})

const lifecycleEvent = (
  offsetMs: number,
  state: WorkerLifecycleEvent['state'],
  note?: string
): WorkerLifecycleEvent => ({
  id: nextId('lc'),
  timestamp: isoAgoMs(ANCHOR, offsetMs),
  state,
  note,
})

const baseWorker = (overrides: Partial<Worker> & Pick<Worker, 'slug' | 'name' | 'state'>): Worker => ({
  id: nextId('wkr'),
  runtime: 'python',
  size: '2x1',
  access: 'public',
  region: WORKER_REGION.id,
  instances: 1,
  tags: ['showcase'],
  createdAt: isoAgoMs(ANCHOR, 2 * HOUR),
  createdBy: { type: 'cli', name: 'agent deploy' },
  idleSeconds: 3,
  endpoint: overrides.access === 'private' ? undefined : `https://workers.supabase.co/v1/${overrides.slug}`,
  logs: [],
  lifecycle: [],
  ...overrides,
})

// ---------- Fixtures ----------

const deployingFixture = baseWorker({
  slug: 'embed-deploying',
  name: 'embed-deploying',
  state: 'deploying',
  createdAt: isoAgoMs(ANCHOR, 4 * 1000),
  logs: [
    lifecycleLog(0, 'deploying', 'Deploy started from CLI'),
    stdoutLog(1000, 'Uploading source (12 files, 8.4 KB)'),
    stdoutLog(2500, 'Building image (python:3.14-slim + requirements.txt)'),
  ],
  lifecycle: [lifecycleEvent(0, 'deploying', 'Deploy started from CLI')],
})

const activePublicFixture = baseWorker({
  slug: 'embed-active',
  name: 'embed-active',
  state: 'active',
  idleSeconds: 2,
  logs: [
    requestLog(1000, 200, '/'),
    requestLog(9000, 200, '/health'),
    requestLog(15000, 201, '/'),
    lifecycleLog(4 * 60 * 1000, 'active', 'Build complete, worker is live'),
    lifecycleLog(4 * 60 * 1000 + 2000, 'deploying', 'Deploy started from CLI'),
  ],
  lifecycle: [
    lifecycleEvent(4 * 60 * 1000, 'active', 'Build complete, worker is live'),
    lifecycleEvent(4 * 60 * 1000 + 2000, 'deploying', 'Deploy started from CLI'),
  ],
})

const activePrivateFixture = baseWorker({
  slug: 'nightly-etl',
  name: 'nightly-etl',
  state: 'active',
  access: 'private',
  runtime: 'dockerfile',
  size: '4x2',
  instances: 1,
  logs: [
    stdoutLog(5000, 'Batch complete: processed 128 rows'),
    stdoutLog(30 * 1000, 'Fetching next chunk from source…'),
    lifecycleLog(20 * 60 * 1000, 'active', 'Container up, CMD running'),
  ],
  lifecycle: [lifecycleEvent(20 * 60 * 1000, 'active')],
})

const suspendedFixture = baseWorker({
  slug: 'embed-suspended',
  name: 'embed-suspended',
  state: 'suspended',
  idleSeconds: 240,
  logs: [
    lifecycleLog(4 * 60 * 1000, 'suspended', 'Scaled to zero — $0 while idle'),
    lifecycleLog(4 * 60 * 1000 + 1000, 'draining', 'Idle threshold reached'),
    requestLog(6 * 60 * 1000, 200, '/'),
  ],
  lifecycle: [
    lifecycleEvent(4 * 60 * 1000, 'suspended'),
    lifecycleEvent(4 * 60 * 1000 + 1000, 'draining'),
  ],
})

const resumingFixture = baseWorker({
  slug: 'embed-resuming',
  name: 'embed-resuming',
  state: 'resuming',
  logs: [
    lifecycleLog(500, 'resuming', 'Traffic received, waking worker'),
    lifecycleLog(5 * 60 * 1000, 'suspended', 'Scaled to zero — $0 while idle'),
  ],
  lifecycle: [lifecycleEvent(500, 'resuming')],
})

const drainingFixture = baseWorker({
  slug: 'embed-draining',
  name: 'embed-draining',
  state: 'draining',
  logs: [
    lifecycleLog(300, 'draining', 'Suspend requested, finishing in-flight requests'),
    requestLog(1000, 200, '/'),
  ],
  lifecycle: [lifecycleEvent(300, 'draining')],
})

const erroredCrashFixture = baseWorker({
  slug: 'embed-crashed',
  name: 'embed-crashed',
  state: 'errored',
  errorReason: 'crash',
  logs: [
    lifecycleLog(30 * 1000, 'errored', 'Uncaught exception: process exited with code 1', 'crash'),
    stdoutLog(30 * 1000 + 500, "TypeError: Cannot read property 'text' of undefined", 'error'),
    requestLog(35 * 1000, 500, '/'),
    lifecycleLog(3 * 60 * 1000, 'active', 'Build complete, worker is live'),
  ],
  lifecycle: [
    lifecycleEvent(30 * 1000, 'errored', 'Uncaught exception: process exited with code 1'),
    lifecycleEvent(3 * 60 * 1000, 'active'),
  ],
})

const erroredUnresponsiveFixture = baseWorker({
  slug: 'embed-unresponsive',
  name: 'embed-unresponsive',
  state: 'errored',
  errorReason: 'unresponsive',
  logs: [
    lifecycleLog(45 * 1000, 'errored', 'Health check failed: worker did not respond on $PORT', 'unresponsive'),
    stdoutLog(60 * 1000, 'Worker appears wedged — 3 consecutive health checks missed', 'warn'),
    lifecycleLog(3 * 60 * 1000, 'active', 'Build complete, worker is live'),
  ],
  lifecycle: [
    lifecycleEvent(45 * 1000, 'errored', 'Health check failed'),
    lifecycleEvent(3 * 60 * 1000, 'active'),
  ],
})

const erroredBuildFixture = baseWorker({
  slug: 'embed-build-fail',
  name: 'embed-build-fail',
  state: 'errored',
  errorReason: 'build',
  logs: [
    lifecycleLog(3 * 1000, 'errored', 'Build failed: check the build log', 'build'),
    stdoutLog(4 * 1000, 'ModuleNotFoundError: No module named "psycopg"', 'error'),
    stdoutLog(6 * 1000, 'Running pip install -r requirements.txt'),
    lifecycleLog(15 * 1000, 'deploying', 'Deploy started from CLI'),
  ],
  lifecycle: [
    lifecycleEvent(3 * 1000, 'errored', 'Build failed'),
    lifecycleEvent(15 * 1000, 'deploying'),
  ],
})

const erroredDependencyFixture = baseWorker({
  slug: 'embed-dep-fail',
  name: 'embed-dep-fail',
  state: 'errored',
  errorReason: 'dependency',
  logs: [
    lifecycleLog(2 * 1000, 'errored', 'Build failed: dependency install exited non-zero', 'dependency'),
    stdoutLog(3 * 1000, 'ERROR: Could not find a version that satisfies the requirement fastapi==99.0.0', 'error'),
    lifecycleLog(12 * 1000, 'deploying', 'Deploy started from CLI'),
  ],
  lifecycle: [
    lifecycleEvent(2 * 1000, 'errored', 'Dependency install failed'),
    lifecycleEvent(12 * 1000, 'deploying'),
  ],
})

export interface StateFixture {
  key: string
  label: string
  caption: string
  worker: Worker
}

export const STATE_FIXTURES: StateFixture[] = [
  {
    key: 'deploying',
    label: 'Deploying',
    caption: 'Fresh deploy — build in progress, no traffic yet.',
    worker: deployingFixture,
  },
  {
    key: 'active-public',
    label: 'Active · public',
    caption: 'The happy path. Public HTTP endpoint, requests flowing.',
    worker: activePublicFixture,
  },
  {
    key: 'active-private',
    label: 'Active · private',
    caption: 'Dockerfile CMD running with no HTTP endpoint. Its logs are its product.',
    worker: activePrivateFixture,
  },
  {
    key: 'draining',
    label: 'Draining',
    caption: 'Finishing in-flight requests before scaling to zero.',
    worker: drainingFixture,
  },
  {
    key: 'suspended',
    label: 'Suspended',
    caption: 'Scaled to zero and healthy. Next request wakes it in under a second.',
    worker: suspendedFixture,
  },
  {
    key: 'resuming',
    label: 'Resuming',
    caption: 'Cold-starting to serve incoming traffic.',
    worker: resumingFixture,
  },
  {
    key: 'errored-crash',
    label: 'Errored · crash',
    caption: 'Runtime crash — uncaught exception dropped the process.',
    worker: erroredCrashFixture,
  },
  {
    key: 'errored-unresponsive',
    label: 'Errored · unresponsive',
    caption: 'Worker stopped answering on $PORT — health check tripped.',
    worker: erroredUnresponsiveFixture,
  },
  {
    key: 'errored-build',
    label: 'Errored · build',
    caption: 'Deploy never reached active. Missing dependency at build time.',
    worker: erroredBuildFixture,
  },
  {
    key: 'errored-dependency',
    label: 'Errored · dependency',
    caption: 'Dependency install failed — invalid package version pinned.',
    worker: erroredDependencyFixture,
  },
]
