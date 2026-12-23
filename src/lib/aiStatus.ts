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

const AI_JOBS = new Set(['setup', 'sync', 'resync', 'separate'])

/**
 * "Working" comes from the running jobs. The engine's own state can stay on "loading" after a
 * song download, when nothing is running any more.
 */
export function getAiStatus(engine: EngineStatus, jobs: Record<string, JobInfo>): AiStatus {
  if (Object.values(jobs).some((j) => j.status === 'running' && AI_JOBS.has(j.kind))) {
    return 'working'
  }
  return engine.state === 'unconfigured' ? 'setup' : 'ready'
}
