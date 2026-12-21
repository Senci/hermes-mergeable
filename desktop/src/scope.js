// ctx.rest is ambient. The host resolves drafts and the window fallback in this atom.
// A focus-only round trip can happen without bumping the gateway activation epoch.
import { atom, gatewayActivationEpoch, host, useGatewayActivationEpoch, useValue } from '@hermes/plugin-sdk'

function route() {
  const owner = host.state.focusedSessionOwner.get()
  return [owner?.connectionId ?? null, owner?.profile ?? null]
}

const $route = atom({ conn: null, profile: null, revision: 0 })
let context = null
let stops = []

export function bindScope(ctx) {
  context = ctx
  const sync = (force = false) => {
    const [conn, profile] = route()
    const prev = $route.get()
    if (force || prev.conn !== conn || prev.profile !== profile) $route.set({ conn, profile, revision: prev.revision + 1 })
  }
  sync(true)
  stops = [host.state.focusedSessionOwner.listen(() => sync())]
}

export function unbindScope() {
  context = null
  for (const stop of stops) stop()
  stops = []
}

export function useBackend() {
  const { conn, profile, revision } = useValue($route)
  const epoch = useGatewayActivationEpoch()
  return { conn, profile, revision, epoch, ctx: context, ready: Boolean(conn && profile && context) }
}

export const routeId = s => JSON.stringify([s.conn, s.profile])
export const activationId = s => JSON.stringify([s.conn, s.profile, s.revision, s.epoch])
export function isCurrent(s) {
  if (!s?.ready || s.ctx !== context || s.revision !== $route.get().revision || s.epoch !== gatewayActivationEpoch()) return false
  const [conn, profile] = route()
  return s.conn === conn && s.profile === profile
}

export class RouteChanged extends Error {
  constructor() { super('The active Hermes route changed. Reopen Mergeable and try again.') }
}

export async function scopedRest(scope, path, options) {
  if (!isCurrent(scope)) throw new RouteChanged()
  // Hermes coalesces in-flight GETs by route and URL. Separate activations at the transport too.
  if ((options?.method ?? 'GET') === 'GET') {
    path += `${path.includes('?') ? '&' : '?'}_mergeable_scope=${scope.epoch}.${scope.revision}`
  }
  try {
    // No await between the guard and invocation: the SDK captures its route at invocation.
    const out = await scope.ctx.rest(path, options)
    if (!isCurrent(scope)) throw new RouteChanged()
    return out
  } catch (error) {
    if (!isCurrent(scope)) throw new RouteChanged()
    throw error
  }
}
