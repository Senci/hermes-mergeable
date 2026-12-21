// Query and mutation entrypoints carry the scope captured by the rendering surface.
import { host, queryClient, useValue } from '@hermes/plugin-sdk'
import { useRef } from 'react'

import { useLiveQuery } from 'hermes-plugin-ui-kit/live.js'

import { isDone, pollMs, sessionKind, statusMarkdown } from './logic.js'
import { ID, JOB_POLL_MS, PATH, STALE_MS, WRITE_PATH } from './model.js'
import { RouteChanged, activationId, isCurrent, scopedRest, useBackend } from './scope.js'
import { $settings, api, markFinished, trackJob } from './state.js'

export { useBackend }

const scopeKey = s => [ID, s.conn, s.profile, s.epoch, s.revision]
const mrsKey = s => [...scopeKey(s), 'mrs']
const jobKey = (s, id) => [...scopeKey(s), 'job', id]
const jobsKey = s => [...scopeKey(s), 'jobs']

// Also check the query's key: a stale observer may call a newer render's queryFn.
function query(scope, key, path) {
  return ({ queryKey }) => {
    if (JSON.stringify(queryKey) !== JSON.stringify(key)) throw new RouteChanged()
    return scopedRest(scope, path)
  }
}

export function useMrs() {
  const scope = useBackend()
  const settings = useValue($settings)
  const key = mrsKey(scope)
  const q = useLiveQuery({
    queryKey: key,
    queryFn: query(scope, key, '/mrs'),
    pollMs: pollMs(settings),
    staleTime: STALE_MS,
    enabled: scope.ready
  })
  return { ...q, scope, conn: scope.conn, profile: scope.profile,
    error: scope.ready ? q.error : new Error('No active Hermes route') }
}

export async function refresh(scope) {
  const data = await scopedRest(scope, '/mrs?refresh=1')
  if (!isCurrent(scope)) throw new RouteChanged()
  queryClient.setQueryData(mrsKey(scope), data)
}

export function useJobsList(scope, enabled) {
  const settings = useValue($settings)
  const key = jobsKey(scope)
  return useLiveQuery({
    queryKey: key,
    queryFn: query(scope, key, '/jobs'),
    pollMs: pollMs(settings),
    staleTime: STALE_MS,
    enabled: scope.ready && enabled
  })
}

export function useJob(scope, id) {
  const final = useRef(false)
  const key = jobKey(scope, id)
  const q = useLiveQuery({
    queryKey: key,
    queryFn: query(scope, key, `/jobs/${encodeURIComponent(id)}`),
    pollMs: final.current ? false : JOB_POLL_MS,
    staleTime: 0,
    enabled: scope.ready
  })
  final.current = isDone(q.data)
  return q
}

export function settleJob(job, meta) {
  if (!isCurrent(meta.scope) || !isDone(job) || !markFinished(meta.key)) return
  host.notify({ kind: job.state === 'done' ? 'success' : 'error', message: `Mergeable: ${meta.label} ${job.state}` })
  void queryClient.invalidateQueries({ queryKey: mrsKey(meta.scope) })
}

function started(scope, out, kind, label, refs) {
  if (!isCurrent(scope)) throw new RouteChanged()
  const id = out && (typeof out.job_id === 'string' || typeof out.job_id === 'number') ? String(out.job_id) : null
  if (!id) throw new Error('the backend accepted the request without a job_id')
  const key = JSON.stringify([activationId(scope), id])
  trackJob({ id, key, scope, kind, label, refs })
  return id
}

export async function postMr(scope, it, kind, extra = {}) {
  if (!it || !it.sha) throw new Error(`${it ? it.ref : 'MR'} has no head sha, refusing to write`)
  if (!WRITE_PATH[kind]) throw new Error(`unknown action ${kind}`)
  const out = await scopedRest(scope, `/mrs/${it.project_id}/${it.iid}/${WRITE_PATH[kind]}`, {
    method: 'POST',
    body: { ...extra, expected_sha: it.sha }
  })
  return started(scope, out, kind, `${kind} ${it.ref}`, [it.ref])
}

export async function postBatch(scope, plan) {
  const steps = plan.steps
  if (!steps.length || steps.some(s => !s.item.sha)) throw new Error('the batch has a step without a head sha, refusing to write')
  const refs = steps.map(s => s.item.ref)
  const out = await scopedRest(scope, '/batch/trivial', { method: 'POST', body: { refs, shas: steps.map(s => s.item.sha) } })
  return started(scope, out, 'batch', `trivial batch of ${refs.length}`, refs)
}

export async function auditAll(scope) {
  const out = await scopedRest(scope, '/audit/all', { method: 'POST', body: {} })
  return started(scope, out, 'audit-all', 're-audit all', [])
}

// The transport parses JSON. Fall back only if the list still belongs to this activation.
export async function fetchStatus(scope, data) {
  try {
    const out = await scopedRest(scope, '/status.md')
    if (typeof out === 'string' && out.trim()) return { text: out, local: false }
    if (out && typeof out.markdown === 'string' && out.markdown.trim()) return { text: out.markdown, local: false }
  } catch (e) {
    if (e instanceof RouteChanged) throw e
  }
  return { text: statusMarkdown(data), local: true }
}

export async function copyText(text) {
  if (api && api.os && typeof api.os.writeClipboard === 'function') return api.os.writeClipboard(text)
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    await navigator.clipboard.writeText(text)
    return true
  }
  return false
}

export function openExternal(url) {
  if (api && api.os && typeof api.os.openExternal === 'function') void api.os.openExternal(url)
  else window.open(url, '_blank', 'noopener')
}

// The session that made the MR, in a new tab, on the profile that owns it (state.db is per profile).
export async function openSession(scope, it) {
  if (!isCurrent(scope) || !sessionKind(it.session)) return
  let routes
  try {
    routes = await host.profileRoutes(scope.conn || undefined)
  } catch {
    if (isCurrent(scope)) host.notify({ kind: 'warning', message: 'Could not look up the Hermes route for this session.' })
    return
  }
  if (!isCurrent(scope)) return
  const matches = routes.filter(r => r.connectionId === scope.conn && r.targetProfile === it.session.profile)
  if (matches.length !== 1) {
    host.notify({ kind: 'warning', message: 'No unambiguous Hermes route for this session on the same backend.' })
    return
  }
  void host.openSession(it.session.id, { intent: 'tab', route: matches[0] })
}

// Idempotent: reveals the pane (fronts its tab), never toggles. Older desktops have no revealPane,
// then the full page is the way in.
export function reveal(paneId) {
  if (typeof host.revealPane === 'function') host.revealPane(paneId)
  else host.navigate(PATH)
}