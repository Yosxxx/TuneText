import type { EngineStatus, JobInfo } from '../types/jobs.ts'

export type AiStatus = 'ready' | 'working' | 'setup'

export const AI_STATUS_LABEL: Record<AiStatus, string> = {
  ready: 'AI ready',
  working: 'AI working',
  setup: 'AI needs setup',
}

export function findRunningSetup(jobs: Record<string, JobInfo>): JobInfo | null {
  return Object.values(jobs).find((j) => j.kind === 'setup' && j.status === 'running') ?? null
}

export function getAiStatus(engine: EngineStatus, jobs: Record<string, JobInfo>): AiStatus {
  if (engine.state === 'busy' || engine.state === 'loading' || findRunningSetup(jobs)) {
    return 'working'
  }
  return engine.state === 'unconfigured' ? 'setup' : 'ready'
}
