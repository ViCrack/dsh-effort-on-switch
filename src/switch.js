import { hasRoute, routeKey, sameRoute, switchEffort } from './policy.js'

const original = Symbol.for('cordis.original')

// Overlay a member for one native call. Other reads retain Cordis' original receiver and
// its definition/invocation context. None of these views are installed on shared services.
function view(target, overrides) {
  return new Proxy(target, {
    get(object, key) {
      return Object.hasOwn(overrides, key) ? overrides[key] : Reflect.get(object, key, object)
    },
  })
}

// Remember the model the user actually picked: the catalogue projection offers it to new
// sessions, which otherwise follow the profile config Magpie rewrites on every sync.
function rememberRoute(preferences, route) {
  const entry = { provider: route.provider, model: route.model }
  let history = []
  try {
    const raw = preferences.get('@recent')
    if (typeof raw === 'string') {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) history = parsed
    }
  } catch {
    // A malformed history only costs the older entries.
  }
  const kept = history.filter(item => item?.provider !== entry.provider || item?.model !== entry.model)
  kept.unshift(entry)
  return preferences.put('@recent', JSON.stringify(kept.slice(0, 8)))
}

export function registerSwitch(ctx, preferences) {
  const controller = ctx.sessionController
  const instance = controller[original] ?? controller
  const dispatch = instance.selectModel
  const commands = instance.commands
  if (typeof dispatch !== 'function' || typeof commands?.selectModel !== 'function'
      || typeof commands.requireModel !== 'function'
      || typeof commands.agents?.serializeImageAdmission !== 'function'
      || typeof commands.ctx?.llm?.resolveModelInfo !== 'function'
      || typeof commands.ctx?.agentDefaultModel?.currentSelection !== 'function'
      || typeof commands.ctx?.agentDefaultModel?.saveSelection !== 'function') {
    throw new Error('dsh-effort-on-switch: unsupported native session selection interface')
  }

  // Gateway validates the request and its ACL before resolving this service method. It
  // still invokes the original controller, including its resume, validation and writer lock.
  return ctx.accessor('sessionController.selectModel', {
    get(receiver) {
      const actual = receiver[original] ?? receiver
      const native = actual.selectModel
      return function selectModel(request) {
        const forward = () => Reflect.apply(native, receiver, [request])
        if (actual !== instance || !hasRoute(request)) return forward()
        // Private preferences belong to the profile owner. Shared guests follow DSH policy.
        const principal = receiver.ctx?.invocation?.peer?.principal
        if (principal?.kind !== 'owner') return forward()
        return selectWithPolicy(receiver, native, commands, request, preferences, ctx.logger)
      }
    },
  })
}

function selectWithPolicy(receiver, native, commands, request, preferences, logger) {
  const next = { ...request }
  const context = commands.ctx
  const defaults = context.agentDefaultModel
  const admission = commands.agents
  let protectDefault = false
  let chooseLevel
  const selectContext = view(context, {
    agentDefaultModel: view(defaults, {
      saveSelection(selected) {
        if (protectDefault && sameRoute(selected, next) && selected.reasoningEffort === next.reasoningEffort) {
          return Promise.resolve()
        }
        return defaults.saveSelection(selected)
      },
    }),
  })
  const selectAgents = view(admission, {
    serializeImageAdmission(agent, operation) {
      return admission.serializeImageAdmission(agent, async () => {
        if (agent.id !== next.sessionId) return operation()
        const startup = defaults.currentSelection()
        // A blank session can lack a recorded route; its picker displays the startup route.
        const current = agent.model.current() ?? startup
        const switching = !sameRoute(current, next)
        const automatic = next.reasoningEffort === undefined
        // Even a manual adjustment to a different session model should stay local. A
        // deliberate effort change on the startup model uses DSH's normal persistence.
        protectDefault = automatic || switching || !sameRoute(startup, next)
        const key = routeKey(next)
        const previousChoice = preferences.get(key)
        if (automatic) {
          chooseLevel = async () => {
            const { reasoning } = await context.llm.resolveModelInfo(next.provider, next.model)
            const startupEffort = sameRoute(next, startup) ? startup.reasoningEffort ?? null : undefined
            const level = switchEffort(reasoning, previousChoice, !switching && current?.reasoningEffort !== undefined ? current.reasoningEffort : startupEffort)
            if (level !== undefined) next.reasoningEffort = level
          }
        }
        const result = await operation()
        // Commit remembered choices only after the host accepted its selection. Keep the
        // per-agent admission queue until this small durable write settles (A→B→A).
        try {
          if (switching && hasRoute(current) && current.reasoningEffort !== undefined
              && preferences.get(routeKey(current)) === undefined) {
            await preferences.put(routeKey(current), current.reasoningEffort)
          }
          // false distinguishes a previously auto-selected model from a pre-install manual
          // choice on departure. It never pins the old maximum when the catalogue changes.
          if (automatic ? previousChoice === undefined : previousChoice !== (next.reasoningEffort ?? null)) {
            await preferences.put(key, automatic ? false : next.reasoningEffort ?? null)
          }
          if (switching || next.reasoningEffort !== undefined) await rememberRoute(preferences, next)
        } catch (error) {
          logger.warn(`dsh-effort-on-switch: selection applied, preference could not be saved: ${error.message}`)
        }
        return result
      })
    },
  })
  const localCommands = view(commands, {
    ctx: selectContext,
    agents: selectAgents,
    async requireModel(selection) {
      await commands.requireModel(selection)
      // Inside the original try/catch: preserve native unavailable-model errors.
      if (chooseLevel) await chooseLevel()
    },
  })
  return Reflect.apply(native, view(receiver, { commands: localCommands }), [next])
}
