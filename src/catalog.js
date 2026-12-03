import { routeKey, sameRoute, switchEffort } from './policy.js'

function groupsOf(catalog) {
  return Array.isArray(catalog?.groups) ? catalog.groups : []
}

function routable(groups, selection) {
  if (typeof selection?.provider !== 'string' || typeof selection.model !== 'string') return false
  const group = groups.find(({ id }) => id === selection.provider)
  return !!group && Array.isArray(group.models) && group.models.some(({ id }) => id === selection.model)
}

// DSH keeps the remembered route even after a provider stops serving that model, so a
// fresh session opens on an empty "choose a model" trigger. Publish a usable default
// instead; the remembered choice stays untouched for when the model comes back.
function usableDefault(selection, groups) {
  if (routable(groups, selection)) return selection
  const group = groups.find(({ id }) => id === selection?.provider) ?? groups[0]
  const model = (Array.isArray(group?.models) ? group.models : [])[0]
  return model === undefined ? selection : { provider: group.id, model: model.id }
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
  return { ...catalog, default: usableDefault(catalog?.default, groups), groups }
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
