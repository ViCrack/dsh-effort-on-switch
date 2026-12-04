window.__ModuleLoader__.load({
  id: 'dsh-effort-on-switch',
  factory() {
    const original = Symbol.for('cordis.original')
    return {
      name: 'dsh-effort-on-switch',
      inject: ['commandUi', 'modelDirectories'],
      apply(ctx) {
        const contributions = ctx.commandUi[original].live?.contributions
        if (typeof contributions?.get !== 'function' || typeof contributions.set !== 'function') {
          throw new Error('dsh-effort-on-switch: unsupported native command registry')
        }
        let active = true
        let picking
        const originals = new WeakMap()
        const adopted = new WeakSet()

        function firstServed(groups, current) {
          const group = groups.find(({ id }) => id === current.provider) ?? groups[0]
          const model = (Array.isArray(group?.models) ? group.models : [])[0]
          return model === undefined ? undefined : { provider: group.id, model: model.id }
        }

        // DSH seeds a session from the profile config, which Magpie rewrites on every sync.
        // The catalogue shown to the picker carries the model you used last, so point a
        // still-blank session at it; otherwise the composer would name one model while the
        // request runs on another.
        function adoptCatalogModel(directory) {
          const store = directory?.store
          if (!store || adopted.has(directory) || typeof store.subscribe !== 'function'
              || typeof store.getSnapshot !== 'function' || typeof directory.select !== 'function') return
          const attempted = new Set()
          const stop = store.subscribe(attempt)
          attempt()

          function attempt() {
            let state
            try { state = store.getSnapshot() } catch { return }
            if (state?.status !== 'ready' || state.current == null) return
            // Sessions with history keep whatever they were using.
            if (typeof directory.isBlank !== 'function' || !directory.isBlank()) return
            const groups = Array.isArray(state.groups) ? state.groups : []
            const target = state.routable === true
              ? { provider: state.current.provider, model: state.current.model }
              : firstServed(groups, state.current)
            if (target === undefined) return
            const key = `${target.provider}/${target.model}`
            if (attempted.has(key)) return
            attempted.add(key)
            adopted.add(directory)
            if (typeof stop === 'function') stop()
            try {
              Promise.resolve(directory.select(target)).catch(() => {})
            } catch {
              // Native state stays authoritative when the request cannot be issued.
            }
          }
        }

        // Both slash entry points look up the registered contribution, including calls
        // made internally by CommandUiRuntime's constructor-bound input trigger.
        function wrap(contribution) {
          const ui = contribution.ui
          if (contribution.name !== 'model' || ui?.kind !== 'popupSelect' || typeof ui.onSelect !== 'function') {
            return contribution
          }
          const wrapped = { ...contribution, ui: { ...ui, onSelect(option, session) {
            if (!active) return ui.onSelect(option, session)
            const previous = picking
            picking = { sessionId: session.sessionId, row: option.id }
            try {
              // The native callback checks availability, then calls directory.select before its first await.
              return ui.onSelect(option, session)
            } finally {
              picking = previous
            }
          } } }
          originals.set(wrapped, contribution)
          return wrapped
        }

        ctx.accessor('commandUi.register', {
          get(receiver) {
            const register = receiver[original].register
            return contribution => register.call(receiver, wrap(contribution))
          },
        })
        ctx.effect(() => {
          const initial = contributions.get('model')
          if (initial) contributions.set('model', wrap(initial))
          return () => {
            active = false
            const current = contributions.get('model')
            const previous = originals.get(current)
            if (previous) contributions.set('model', previous)
          }
        })
        ctx.accessor('modelDirectories.directoryFor', {
          get(receiver) {
            return function (sessionId) {
              const directory = receiver[original].directoryFor.call(receiver, sessionId)
              adoptCatalogModel(directory)
              if (picking === undefined || picking.sessionId !== sessionId) return directory
              const { row } = picking
              return new Proxy(directory, { get(object, key) {
                if (key !== 'select') return Reflect.get(object, key, object)
                return selection => {
                  const { provider, model } = selection
                  if (row === `${provider}/${model}`) {
                    const { current } = object.store.getSnapshot()
                    if (current?.provider === provider && current.model === model) {
                      return Promise.resolve({ ok: true, value: undefined })
                    }
                    return object.select({ provider, model })
                  }
                  return object.select(selection)
                }
              } })
            }
          },
        })
      },
    }
  },
})
