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
              if (picking === undefined || picking.sessionId !== sessionId) return directory
              const { row } = picking
              return new Proxy(directory, { get(object, key) {
                if (key !== 'select') return Reflect.get(object, key, object)
                return selection => {
                  const { provider, model } = selection
                  if ((provider === 'magpie' || provider.startsWith('magpie-')) && row === `${provider}/${model}`) {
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
