import { useParams } from 'common'
import dayjs from 'dayjs'
import { BarChart2, ExternalLink, RefreshCw, Search } from 'lucide-react'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import {
  Button,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from 'ui'
import { Input } from 'ui-patterns/DataInputs/Input'
import { LogsBarChart } from 'ui-patterns/LogsBarChart'

import { WorkerLogFeed } from './WorkerLogFeed'
import type { Worker, WorkerLogLine } from '../Workers.types'
import { LOG_DESTINATION } from '@/lib/constants/workers'

type LogKindFilter = 'all' | WorkerLogLine['kind']
type LogLevelFilter = 'all' | 'errors' | 'warnings'
type Timeframe = 'last-15m' | 'last-1h' | 'last-24h'

const KIND_FILTERS: { value: LogKindFilter; label: string }[] = [
  { value: 'all', label: 'All lines' },
  { value: 'request', label: 'Requests' },
  { value: 'stdout', label: 'Worker output' },
  { value: 'lifecycle', label: 'Lifecycle' },
]

const LEVEL_FILTERS: { value: LogLevelFilter; label: string }[] = [
  { value: 'all', label: 'All levels' },
  { value: 'errors', label: 'Errors only' },
  { value: 'warnings', label: 'Warnings + errors' },
]

const TIMEFRAMES: { value: Timeframe; label: string; minutes: number }[] = [
  { value: 'last-15m', label: 'Last 15 min', minutes: 15 },
  { value: 'last-1h', label: 'Last hour', minutes: 60 },
  { value: 'last-24h', label: 'Last 24 hours', minutes: 60 * 24 },
]

const BUCKET_COUNT = 30

const matchesSearch = (line: WorkerLogLine, query: string) => {
  const haystack = `${line.message} ${line.method ?? ''} ${line.path ?? ''} ${line.status ?? ''}`
  return haystack.toLowerCase().includes(query)
}

const classifyLevel = (line: WorkerLogLine): 'error' | 'warning' | 'ok' => {
  if (line.level === 'error') return 'error'
  if (line.level === 'warn') return 'warning'
  return 'ok'
}

/**
 * Bucket log lines across `windowMinutes` into `BUCKET_COUNT` bins for the
 * histogram — mirrors the shape `LogsBarChart` expects. The window ends at
 * "now" so live traffic pushes bars in from the right.
 */
const bucketLogsForChart = (logs: readonly WorkerLogLine[], windowMinutes: number) => {
  const end = Date.now()
  const start = end - windowMinutes * 60 * 1000
  const bucketMs = (end - start) / BUCKET_COUNT

  const buckets = Array.from({ length: BUCKET_COUNT }, (_, i) => ({
    timestamp: new Date(start + i * bucketMs).toISOString(),
    error_count: 0,
    warning_count: 0,
    ok_count: 0,
  }))

  logs.forEach((line) => {
    const ts = new Date(line.timestamp).getTime()
    if (ts < start || ts > end) return
    const index = Math.min(BUCKET_COUNT - 1, Math.floor((ts - start) / bucketMs))
    const level = classifyLevel(line)
    if (level === 'error') buckets[index].error_count += 1
    else if (level === 'warning') buckets[index].warning_count += 1
    else buckets[index].ok_count += 1
  })

  return buckets
}

/**
 * Logs tab — same visual and interactive vocabulary as the LogsPreviewer
 * (search + filters + histogram + streaming table) that Edge Functions uses,
 * but driven by our valtio mock store since there's no real analytics
 * backend for Workers at alpha. Lifecycle events, request logs, and worker
 * stdout all flow through one flat stream — no session accordions. Deep
 * exploration is a one-click deep link into the real Logs Explorer.
 */
export const WorkerLogsTab = ({ worker }: { worker: Worker }) => {
  const { ref } = useParams()
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<LogKindFilter>('all')
  const [level, setLevel] = useState<LogLevelFilter>('all')
  const [timeframe, setTimeframe] = useState<Timeframe>('last-1h')
  const [showChart, setShowChart] = useState(true)
  // Mock refresh — the mock store's ticker keeps producing lines, so this is
  // just a nudge to force a memo recompute against the current timestamp.
  const [refreshKey, setRefreshKey] = useState(0)

  const activeTimeframe = TIMEFRAMES.find((tf) => tf.value === timeframe) ?? TIMEFRAMES[1]

  const filteredLogs = useMemo(() => {
    const query = search.trim().toLowerCase()
    return worker.logs.filter((line) => {
      if (kind !== 'all' && line.kind !== kind) return false
      if (level === 'errors' && classifyLevel(line) !== 'error') return false
      if (level === 'warnings' && classifyLevel(line) === 'ok') return false
      if (query && !matchesSearch(line, query)) return false
      return true
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worker.logs, search, kind, level])

  const chartData = useMemo(
    () => bucketLogsForChart(filteredLogs, activeTimeframe.minutes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredLogs, activeTimeframe.minutes, refreshKey]
  )

  const explorerHref = `/project/${ref}/logs/explorer?q=${encodeURIComponent(worker.slug)}`

  return (
    <div className="flex h-full flex-1 flex-col">
      {/* Filter header — mirrors PreviewFilterPanel's row of controls (search,
          filters, chart toggle, refresh). Full-width; no ConstrainedIntegrationTabScaffold. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-default px-4 py-2">
        <Input
          size="tiny"
          className="w-full md:w-64"
          icon={<Search size={14} />}
          placeholder="Search log lines"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select value={kind} onValueChange={(value) => setKind(value as LogKindFilter)}>
          <SelectTrigger size="tiny" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KIND_FILTERS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={level} onValueChange={(value) => setLevel(value as LogLevelFilter)}>
          <SelectTrigger size="tiny" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LEVEL_FILTERS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={timeframe} onValueChange={(value) => setTimeframe(value as Timeframe)}>
          <SelectTrigger size="tiny" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TIMEFRAMES.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button
          variant="default"
          size="tiny"
          icon={<RefreshCw />}
          onClick={() => setRefreshKey((k) => k + 1)}
        >
          Refresh
        </Button>
        <Button
          variant={showChart ? 'default' : 'text'}
          size="tiny"
          icon={<BarChart2 />}
          onClick={() => setShowChart((prev) => !prev)}
        >
          Chart
        </Button>
        <Button asChild variant="default" size="tiny" icon={<ExternalLink />} className="ml-auto">
          <Link href={explorerHref}>Open in Logs Explorer</Link>
        </Button>
      </div>

      {/* Histogram — matches the LogsPreviewer chart position + collapse behavior */}
      <div
        className={cn(
          'overflow-hidden border-b border-default transition-all duration-300',
          showChart ? 'h-28 opacity-100' : 'h-0 border-b-0 opacity-0'
        )}
      >
        <div className="px-4 pt-2">
          <LogsBarChart
            data={chartData}
            hideDateRange
            hideZeroValues
            EmptyState={
              <div className="flex h-24 flex-col items-center justify-center">
                <p className="text-xs text-foreground-light">No log lines in this window</p>
              </div>
            }
          />
        </div>
      </div>

      {/* Flat streaming feed — request, stdout, and lifecycle in one stream.
          Lifecycle rows keep their 5a banding for scannability, but there are
          no accordions to click through. */}
      <div className="relative flex flex-1 flex-col overflow-auto">
        {filteredLogs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 py-16">
            <p className="text-sm text-foreground-light">No log lines match your filters</p>
            <p className="text-xs text-foreground-lighter">
              Full history streams to {LOG_DESTINATION}. Clear filters or open Logs Explorer for
              deeper history.
            </p>
          </div>
        ) : (
          <WorkerLogFeed logs={filteredLogs} />
        )}
      </div>

      {/* Footer matches PreviewFilterPanel bottom: result count + Logs Explorer link */}
      <div className="flex items-center gap-3 border-t border-default px-4 py-2">
        <p className="text-xs text-foreground-lighter">
          Showing <span className="font-mono text-foreground-light">{filteredLogs.length}</span> of{' '}
          {worker.logs.length} recent lines · window: {activeTimeframe.label.toLowerCase()}
        </p>
        <Button asChild variant="text" size="tiny" className="ml-auto" icon={<ExternalLink />}>
          <Link href={explorerHref}>Deeper history in Logs Explorer</Link>
        </Button>
      </div>
    </div>
  )
}
