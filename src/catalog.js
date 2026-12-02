import { routeKey, sameRoute, switchEffort } from './policy.js'

export function projectCatalog(catalog, preferences, startup = catalog.default) {
  return { ...catalog, groups: catalog.groups.map(group => ({ ...group, models: group.models.map(model => {
    if (!model.reasoning) return model
    const route = { provider: group.id, model: model.id }
    const effort = switchEffort(model.reasoning, preferences.get(routeKey(route)), sameRoute(route, startup) ? startup.reasoningEffort : undefined)
    if (effort === undefined) {
      const { reasoning, ...plain } = model
      return plain
    }
    return { ...model, reasoning: { ...model.reasoning, defaultEffort: effort } }
  }) })) }
}

export function registerCatalog(ctx, preferences) {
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
      return actual === instance && receiver.ctx?.invocation?.peer?.principal?.kind === 'owner'
        ? projectCatalog(catalog, preferences) : catalog
    }
  } })
}
