import { useParams } from 'common'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { AlertCircle, Check, Eye, RefreshCw, ScrollText } from 'lucide-react'
import Link from 'next/link'
import { useMemo } from 'react'
import { toast } from 'sonner'
import { Button } from 'ui'
import { Chart, ChartMetric } from 'ui-patterns/Chart'

import { getLinesSinceLastDeploy } from './workerSessions'
import { WorkerActorBadge, WorkerStateBadge } from '../WorkerBadges'
import type { Worker, WorkerErrorReason } from '../Workers.types'
import { ConstrainedIntegrationTabScaffold } from '@/components/interfaces/Integrations/ConstrainedIntegrationTabScaffold'
import { UNIT_NAME_LOWER } from '@/lib/constants/workers'
import { workersMockState } from '@/state/workers-mock-state'

// Copy for each `errored` reason surfaced on the Overview alert — small,
// hardcoded map so it lives next to the UI it drives.
const ERROR_REASON_COPY: Record<
  WorkerErrorReason,
  { title: string; description: string }
> = {
  crash: {
    title: 'Worker crashed',
    description:
      'The process exited with an uncaught exception. Fix the code and redeploy — there is no auto-restart at alpha.',
  },
  unresponsive: {
    title: 'Worker unresponsive',
    description:
      'The worker stopped responding on $PORT and failed health checks. Fix the hang and redeploy.',
  },
  build: {
    title: 'Deploy failed at build',
    description:
      'The image build failed. Check the build log tail in the CLI output, fix the issue, and redeploy.',
  },
  entrypoint: {
    title: 'Entrypoint could not be resolved',
    description:
      'The build succeeded but the runtime entrypoint was not found. Set `entrypoint` in config.toml or fix the default file name.',
  },
  dependency: {
    title: 'Dependency install failed',
    description:
      'The dependency install step exited non-zero. Check the package manifest and redeploy.',
  },
}

dayjs.extend(relativeTime)

const isErrorLine = (line: Worker['logs'][number]) =>
  (line.kind === 'request' && (line.status ?? 0) >= 500) ||
  (line.kind === 'lifecycle' && line.state === 'errored')

/**
 * Aggregate summary for a worker (Cloudflare-Workers-inspired, alpha-honest):
 * a "Last 24 hours" metric row, errors since last deploy, and the single
 * active deployment. Deep log exploration lives in the Logs tab / Logs
 * Explorer. No CPU/wall-time metrics or version history at alpha.
 */
export const WorkerOverviewTab = ({ worker }: { worker: Worker }) => {
  const { ref } = useParams()
  const base = `/project/${ref}/workers/${worker.slug}`

  // Derived from the mock log buffer — every line in it is recent, so the
  // 24h framing holds for the demo.
  const metrics = useMemo(() => {
    const requests = worker.logs.filter((line) => line.kind === 'request')
    const errors = worker.logs.filter(isErrorLine).length
    const avgDuration =
      requests.length > 0
        ? Math.round(
            requests.reduce((sum, line) => sum + (line.durationMs ?? 0), 0) / requests.length
          )
        : undefined
    return { requests: requests.length, errors, avgDuration }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worker.logs])

  const sinceDeploy = useMemo(() => {
    const lines = getLinesSinceLastDeploy(worker)
    return {
      requests: lines.filter((line) => line.kind === 'request').length,
      errors: lines.filter(isErrorLine).length,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worker.logs, worker.lifecycle])

  const hasErrorsSinceDeploy = sinceDeploy.errors > 0
  const isErrored = worker.state === 'errored'
  const reason = isErrored ? worker.errorReason ?? 'crash' : undefined
  const reasonCopy = reason ? ERROR_REASON_COPY[reason] : undefined

  const handleRedeploy = () => {
    workersMockState.resumeWorker(worker.id)
    toast.success(`Redeploying ${UNIT_NAME_LOWER} "${worker.name}"`)
  }

  return (
    <ConstrainedIntegrationTabScaffold>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
        {/* Errored alert — displayed above the metrics row so the fault is
            the first thing a reader sees when they land here. */}
        {isErrored && reasonCopy && (
          <div className="flex items-start gap-3 rounded-md border border-destructive-400 bg-destructive-200/30 p-4">
            <AlertCircle
              size={18}
              strokeWidth={1.5}
              className="mt-0.5 shrink-0 text-destructive"
            />
            <div className="flex-1">
              <p className="text-sm text-foreground">{reasonCopy.title}</p>
              <p className="mt-1 text-sm text-foreground-light">{reasonCopy.description}</p>
            </div>
            <Button variant="default" icon={<RefreshCw />} onClick={handleRedeploy}>
              Redeploy
            </Button>
          </div>
        )}

        {/* Last 24 hours */}
        <section>
          <div className="mb-4 flex items-center gap-2">
            <h3 className="text-sm text-foreground">Metrics</h3>
            <span className="rounded-md border border-default bg-surface-100 px-1.5 py-0.5 text-xs text-foreground-lighter">
              Last 24 hours
            </span>
          </div>
          <Chart className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-default bg-border sm:grid-cols-4">
            <div className="bg-surface-100 p-4">
              <ChartMetric label="Requests" value={metrics.requests.toLocaleString()} />
            </div>
            <div className="bg-surface-100 p-4">
              <ChartMetric
                label="Errors"
                value={metrics.errors.toLocaleString()}
                status={metrics.errors > 0 ? 'negative' : 'default'}
              />
            </div>
            <div className="bg-surface-100 p-4">
              <ChartMetric
                label="Avg duration"
                value={metrics.avgDuration !== undefined ? `${metrics.avgDuration}ms` : '—'}
              />
            </div>
            <div className="bg-surface-100 p-4">
              <ChartMetric label="Instances" value={worker.instances} />
            </div>
          </Chart>
        </section>

        {/* Errors since last deploy (mirrors the Edge Functions pattern) */}
        <section>
          <h3 className="mb-4 text-sm text-foreground">Errors</h3>
          <div className="flex items-center justify-between gap-4 rounded-md border border-default bg-surface-100 px-4 py-3">
            <div className="flex items-center gap-3">
              {hasErrorsSinceDeploy ? (
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-destructive-200 text-destructive">
                  !
                </span>
              ) : sinceDeploy.requests > 0 ? (
                <Check size={18} strokeWidth={1.5} className="shrink-0 text-brand" />
              ) : (
                <Eye size={18} strokeWidth={1.5} className="shrink-0 text-foreground-lighter" />
              )}
              <p className="text-sm text-foreground-light">
                {hasErrorsSinceDeploy
                  ? `${sinceDeploy.errors} ${sinceDeploy.errors === 1 ? 'error' : 'errors'} since last deploy — check the logs.`
                  : `There ${sinceDeploy.requests === 1 ? 'has been 1 request' : `have been ${sinceDeploy.requests} requests`} since last deploy and no errors.`}
              </p>
            </div>
            <Button asChild variant="default" icon={<ScrollText />}>
              <Link href={`${base}/logs`}>View logs</Link>
            </Button>
          </div>
        </section>

        {/* Active deployment — single version at alpha: no history, no
            rollback (delete + redeploy is the only versioning). */}
        <section>
          <h3 className="mb-4 text-sm text-foreground">Active deployment</h3>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md border border-default bg-surface-100 px-4 py-3">
            <div>
              <p className="text-xs uppercase tracking-wide text-foreground-lighter">Deployed</p>
              <p className="mt-0.5 text-sm text-foreground">{dayjs(worker.createdAt).fromNow()}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-foreground-lighter">By</p>
              <p className="mt-0.5 text-sm text-foreground">
                <WorkerActorBadge actor={worker.createdBy} />
              </p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-foreground-lighter">State</p>
              <p className="mt-0.5 text-sm">
                <WorkerStateBadge state={worker.state} />
              </p>
            </div>
            <p className="ml-auto text-xs text-foreground-lighter">
              Single active version — deployment history and rollback arrive after alpha.
            </p>
          </div>
        </section>
      </div>
    </ConstrainedIntegrationTabScaffold>
  )
}
