import { useParams } from 'common'
import { AlertCircle, Lock } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogSection,
  DialogSectionSeparator,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from 'ui'
import { Input } from 'ui-patterns/DataInputs/Input'

import { WorkerSnippetTabs } from './WorkerSnippetTabs'
import { buildWorkerSnippets } from './workerSnippets'
import type { Worker } from './Workers.types'
import {
  UNIT_NAME_LOWER,
  WORKER_ACCESS_MODES,
  WORKER_INSTANCE_LIMITS,
  WORKER_LOCKED_CONFIG,
  WORKER_RUNTIMES,
  WORKER_SIZES,
  type WorkerAccessMode,
  type WorkerRuntimeId,
  type WorkerSizeId,
} from '@/lib/constants/workers'
import { checkInstanceCap, generateWorkerName, workersMockState } from '@/state/workers-mock-state'

const Field = ({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor?: string
  children: ReactNode
}) => (
  <div className="flex flex-col gap-2">
    <label htmlFor={htmlFor} className="text-sm text-foreground-light">
      {label}
    </label>
    {children}
  </div>
)

export const CreateWorkerDialog = ({
  visible,
  onClose,
  onCreated,
}: {
  visible: boolean
  onClose: () => void
  onCreated?: (worker: Worker) => void
}) => {
  const { ref: projectRef } = useParams()
  const [name, setName] = useState(() => generateWorkerName())
  const [runtime, setRuntime] = useState<WorkerRuntimeId>('node')
  const [size, setSize] = useState<WorkerSizeId>('2x1')
  const [access, setAccess] = useState<WorkerAccessMode>('public')
  const [instances, setInstances] = useState(WORKER_INSTANCE_LIMITS.default)

  // Snippets stay in sync with the form so a user can either click Create or
  // copy the exact equivalent to run themselves.
  const snippets = useMemo(
    () => buildWorkerSnippets({ name, runtime, size, access, instances }, projectRef),
    [name, runtime, size, access, instances, projectRef]
  )

  // Soft rail matching the mgmt-api's cap check — deploy is rejected before
  // any build starts if it would push the project over its instance cap.
  const capCheck = useMemo(() => checkInstanceCap(instances), [instances, visible])

  const handleCreate = () => {
    if (!capCheck.ok) return
    const worker = workersMockState.createWorker({ name, runtime, size, access, instances })
    toast.success(`Deploying ${UNIT_NAME_LOWER} "${worker.name}"`)
    onCreated?.(worker)
    onClose()
  }

  return (
    <Dialog open={visible} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="large" onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Create {UNIT_NAME_LOWER}</DialogTitle>
          <DialogDescription>
            Configure your {UNIT_NAME_LOWER} and deploy it next to your database — it'll be running
            in a few seconds.
          </DialogDescription>
        </DialogHeader>

        <DialogSectionSeparator />

        <DialogSection className="flex flex-col gap-4">
          <Field label="Name" htmlFor="worker-name">
            <Input
              id="worker-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>

          <Field label="Runtime">
            <Select value={runtime} onValueChange={(value) => setRuntime(value as WorkerRuntimeId)}>
              <SelectTrigger>
                <SelectValue placeholder="Select a runtime" />
              </SelectTrigger>
              <SelectContent>
                {WORKER_RUNTIMES.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Size">
              <Select value={size} onValueChange={(value) => setSize(value as WorkerSizeId)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a size" />
                </SelectTrigger>
                <SelectContent>
                  {WORKER_SIZES.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.label} · {option.memory} · {option.vcpu}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field label="Access">
              <Select
                value={access}
                onValueChange={(value) => setAccess(value as WorkerAccessMode)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select access" />
                </SelectTrigger>
                <SelectContent>
                  {Object.values(WORKER_ACCESS_MODES).map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field label="Instances" htmlFor="worker-instances">
              <Input
                id="worker-instances"
                type="number"
                min={WORKER_INSTANCE_LIMITS.min}
                max={WORKER_INSTANCE_LIMITS.max}
                value={String(instances)}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  if (Number.isNaN(next)) return
                  setInstances(
                    Math.min(WORKER_INSTANCE_LIMITS.max, Math.max(WORKER_INSTANCE_LIMITS.min, next))
                  )
                }}
              />
            </Field>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm text-foreground-light">
              Also applied to every worker
              <span className="ml-1.5 text-foreground-lighter">— not configurable at alpha</span>
            </p>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-default bg-border sm:grid-cols-4">
              {WORKER_LOCKED_CONFIG.map((item) => (
                <Tooltip key={item.label}>
                  <TooltipTrigger asChild>
                    <div className="cursor-default bg-surface-100 p-3 text-left">
                      <p className="flex items-center gap-1 text-xs text-foreground-lighter">
                        <Lock size={11} strokeWidth={1.5} />
                        {item.label}
                      </p>
                      <p className="mt-1 text-sm text-foreground-light">{item.value}</p>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-64 text-center">
                    {item.hint}
                  </TooltipContent>
                </Tooltip>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm text-foreground-light">Or run it yourself</p>
            <WorkerSnippetTabs snippets={snippets} />
          </div>
        </DialogSection>

        {!capCheck.ok && (
          <DialogSection className="pt-0">
            <div className="flex items-start gap-3 rounded-md border border-destructive-400 bg-destructive-200/30 p-3">
              <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-destructive" />
              <div>
                <p className="text-sm text-foreground">
                  Project at {capCheck.used} of {capCheck.cap} instances used
                </p>
                <p className="mt-1 text-xs text-foreground-light">
                  This {UNIT_NAME_LOWER} would push the project over the alpha cap. Delete an unused
                  {' '}{UNIT_NAME_LOWER}, or reduce Instances above, before deploying.
                </p>
              </div>
            </div>
          </DialogSection>
        )}

        <DialogFooter>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleCreate} disabled={!capCheck.ok}>
            Create {UNIT_NAME_LOWER}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
