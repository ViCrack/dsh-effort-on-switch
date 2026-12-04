import { routeKey, sameRoute, switchEffort } from './policy.js'

function groupsOf(catalog) {
  return Array.isArray(catalog?.groups) ? catalog.groups : []
}

function routable(groups, selection) {
  if (typeof selection?.provider !== 'string' || typeof selection.model !== 'string') return false
  const group = groups.find(({ id }) => id === selection.provider)
  return !!group && Array.isArray(group.models) && group.models.some(({ id }) => id === selection.model)
}

// Routes the user actually picked, newest first. DSH's own default comes from the profile
// config, which the plugin deliberately leaves alone, so a new session would otherwise
// open on whatever Magpie last wrote instead of the model the user just used.
export function recentRoutes(preferences) {
  try {
    const raw = preferences.get('@recent')
    if (typeof raw !== 'string') return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(route => typeof route?.provider === 'string' && typeof route.model === 'string')
  } catch {
    return []
  }
}

function usableDefault(selection, groups, recent) {
  const used = recent.find(route => routable(groups, route))
  return used ?? selection
}

export function projectCatalog(catalog, preferences, startup = catalog?.default) {
  const groups = groupsOf(catalog).map(group => ({ ...group, models: (Array.isArray(group.models) ? group.models : []).map(model => {
    if (!model?.reasoning) return model
    const route = { provider: group.id, model: model.id }
    const effort = switchEffort(model.reasoning, preferences.get(routeKey(route)), sameRoute(route, startup) ? startup.reasoningEffort : undefined)
    if (effort === undefined) {
      const { reasoning, ...plain } = model
      return plain
    }
    return { ...model, reasoning: { ...model.reasoning, defaultEffort: effort } }
  }) }))
  return { ...catalog, default: usableDefault(catalog?.default, groups, recentRoutes(preferences)), groups }
}

export function registerCatalog(ctx, preferences, observe) {
  const original = Symbol.for('cordis.original')
  const instance = ctx.sessionController[original] ?? ctx.sessionController
  return ctx.accessor('sessionController.modelCatalog', { get(receiver) {
    const actual = receiver[original] ?? receiver
    return async function (...args) {
      // `receiver` is the caller-facing traceable proxy, so its `ctx` is the
      // caller's context (gateway). Run the native method on the service
      // instance instead; its own `ctx` carries the service's inject grants
      // (agentDefaultModel and friends).
      const catalog = await Reflect.apply(actual.modelCatalog, actual, args)
      if (actual !== instance || receiver.ctx?.invocation?.peer?.principal?.kind !== 'owner') return catalog
      try {
        const projected = projectCatalog(catalog, preferences)
        try {
          observe?.(projected)
        } catch {
          // Diagnostics never break the catalogue.
        }
        return projected
      } catch (error) {
        // A broken projection must not cost the picker every model in it.
        ctx.logger?.warn?.(`dsh-effort-on-switch: catalogue projection skipped: ${error?.message ?? error}`)
        return catalog
      }
    }
  } })
}
