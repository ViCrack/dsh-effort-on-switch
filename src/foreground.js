import { hasRoute, routeKey, sameRoute, switchEffort } from './policy.js'

// rc.5's preStep obtains a fresh AgentModel.current() object, dispatches it, then
// passes that same object to prepareRequest (which enforces route/effort equality).
// This never changes the agent model service or a shared LLM/adapter default.
export function registerForeground(ctx, preferences) {
  const ownerTurns = new WeakMap()
  return ctx.on('agent/pre-step', async ({ agent, turn, messages, modelSelection, signal }, next) => {
    if (agent.session.header.origin !== undefined) return next()
    const inputs = messages.filter(({ source }) => source.kind === 'user' || source.kind === 'retry')
    if (inputs.length) {
      // Native prompt RPC omits principal only for owners; reject mixed admissions.
      if (inputs.every(({ source }) => typeof source.rpcId === 'string' && source.rpcId && source.principal === undefined)) ownerTurns.set(agent, turn)
      else ownerTurns.delete(agent)
    }
    if (!ownerTurns.has(agent) || ownerTurns.get(agent) !== turn || !hasRoute(modelSelection) || modelSelection.reasoningEffort !== undefined) return next()
    const decision = await next()
    if (decision.kind !== 'enter' || modelSelection.reasoningEffort !== undefined) return decision
    signal.throwIfAborted()
    const { provider, model } = modelSelection
    const { reasoning } = await ctx.llm.resolveModelInfo(provider, model, signal)
    signal.throwIfAborted()
    const key = routeKey(modelSelection)
    const remembered = preferences.get(key)
    const startup = ctx.agentDefaultModel.currentSelection()
    const effort = switchEffort(reasoning, remembered, sameRoute(startup, modelSelection) ? startup.reasoningEffort : undefined)
    if (effort !== undefined) {
      modelSelection.reasoningEffort = effort
      // A subsequent native request/header can expose the computed choice as a
      // concrete current effort. Do not import it as a pre-install manual choice.
      if (remembered === undefined) {
        try { await preferences.put(key, false) }
        catch (error) { ctx.logger.warn(`dsh-effort-on-switch: could not mark automatic foreground effort: ${error.message}`) }
      }
    }
    return decision
  })
}
