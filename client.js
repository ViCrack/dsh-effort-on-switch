window.__ModuleLoader__.load({
  id: 'dsh-effort-on-switch',
  factory() {
    const original = Symbol.for('cordis.original')
    // Cookies are scoped by host, not by port, and the desktop serves the UI on an
    // ephemeral 127.0.0.1 port that changes on every start. Keeping the memory in
    // localStorage would therefore reset each restart, so the cookie is the primary
    // store and localStorage is only the fallback when cookies are unavailable.
    const MEMORY_KEY = 'dsh-effort-on-switch-recent'
    const LIMIT = 8

    // The composer keeps one Host-generation catalogue for the whole app run, so a
    // catalogue default computed on the Host goes stale as soon as you switch. Keep the
    // memory here instead: it is updated by the very pick the user made.
    function fromCookie() {
      try {
        const pairs = String(window.document?.cookie ?? '').split(';')
        for (const pair of pairs) {
          const at = pair.indexOf('=')
          if (at < 0 || pair.slice(0, at).trim() !== MEMORY_KEY) continue
          return decodeURIComponent(pair.slice(at + 1).trim())
        }
      } catch {
        // Cookies can be blocked; the fallback below still works.
      }
      return undefined
    }

    function fromStorage() {
      try {
        return window.localStorage.getItem(MEMORY_KEY) ?? undefined
      } catch {
        return undefined
      }
    }

    function history() {
      try {
        const parsed = JSON.parse(fromCookie() ?? fromStorage() ?? '[]')
        return Array.isArray(parsed)
          ? parsed.filter(route => typeof route?.provider === 'string' && typeof route.model === 'string')
          : []
      } catch {
        return []
      }
    }

    function remember(selection) {
      const entry = { provider: selection.provider, model: selection.model }
      const kept = history().filter(route => route.provider !== entry.provider || route.model !== entry.model)
      kept.unshift(entry)
      const encoded = JSON.stringify(kept.slice(0, LIMIT))
      try {
        window.document.cookie = `${MEMORY_KEY}=${encodeURIComponent(encoded)}; Path=/; Max-Age=31536000; SameSite=Lax`
      } catch {
        // Private modes and blocked cookies only cost the memory.
      }
      try {
        window.localStorage.setItem(MEMORY_KEY, encoded)
      } catch {
        // Same here: storage may be unavailable.
      }
    }

    function served(groups, route) {
      const group = groups.find(({ id }) => id === route.provider)
      return !!group && Array.isArray(group.models) && group.models.some(({ id }) => id === route.model)
    }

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

        // A new session starts on whatever the profile config names, and Magpie rewrites
        // that config on every sync. Point a still-blank session at the model you used
        // last, so the composer names the model the request will actually run on.
        function adoptRemembered(directory) {
          const store = directory?.store
          if (!store || adopted.has(directory) || typeof store.subscribe !== 'function'
              || typeof store.getSnapshot !== 'function' || typeof directory.select !== 'function') return
          const stop = store.subscribe(attempt)
          attempt()

          function attempt() {
            let state
            try { state = store.getSnapshot() } catch { return }
            if (state?.status !== 'ready' || state.current == null) return
            // Sessions with history keep whatever they were using.
            if (typeof directory.isBlank !== 'function' || !directory.isBlank()) return
            const groups = Array.isArray(state.groups) ? state.groups : []
            const target = history().find(route => served(groups, route))
            adopted.add(directory)
            if (typeof stop === 'function') stop()
            if (target === undefined) return
            if (state.routable === true && state.current.provider === target.provider
                && state.current.model === target.model) return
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

        function wrapDirectory(directory, sessionId) {
          return new Proxy(directory, { get(object, key) {
            if (key !== 'select') return Reflect.get(object, key, object)
            return selection => {
              const dispatch = route => object.select(route)
              const picked = picking !== undefined && picking.sessionId === sessionId
                && picking.row === `${selection.provider}/${selection.model}`
              const request = picked ? { provider: selection.provider, model: selection.model } : selection
              if (picked) {
                // Re-picking the row the session already runs on must not look like an
                // assignment the user did not make; native state stays as it is.
                let current
                try { current = object.store?.getSnapshot?.()?.current } catch { current = undefined }
                if (current?.provider === request.provider && current?.model === request.model) {
                  return Promise.resolve({ ok: true, value: undefined })
                }
              }
              const result = dispatch(request)
              return Promise.resolve(result).then(value => {
                if (value?.ok !== false) remember(request)
                return value
              })
            }
          } })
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
              adoptRemembered(directory)
              // Only the picker's own record needs rewriting, and only while the native
              // callback is on its synchronous path.
              return picking?.sessionId === sessionId ? wrapDirectory(directory, sessionId) : directory
            }
          },
        })
      },
    }
  },
})
