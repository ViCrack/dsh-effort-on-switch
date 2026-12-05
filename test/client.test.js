import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const original = Symbol.for('cordis.original')
const session = { sessionId: 'menu-session' }
const magpie = { provider: 'magpie-responses', model: 'upstream/next', reasoningEffort: 'low' }
const current = { provider: 'local-gateway', model: magpie.model, reasoningEffort: 'medium' }
function row(selection, beforeSelect) {
  return { id: `${selection.provider}/${selection.model}`, selection, beforeSelect }
}

function cookieJar() {
  const jar = new Map()
  return {
    get cookie() { return [...jar].map(([name, value]) => `${name}=${value}`).join('; ') },
    set cookie(raw) {
      const [pair] = String(raw).split(';')
      const at = pair.indexOf('=')
      if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim())
    },
  }
}

function storage(seed = []) {
  const data = new Map([['dsh-effort-on-switch-recent', JSON.stringify(seed)]])
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, String(value)) },
    read: () => JSON.parse(data.get('dsh-effort-on-switch-recent') ?? '[]'),
  }
}

function sandbox(startWithModel = true, memory = [], cookies) {
  let descriptor
  const saved = storage(memory)
  const browser = { localStorage: saved, __ModuleLoader__: { load(value) { descriptor = value } } }
  if (cookies) browser.document = cookies
  runInNewContext(source, { window: browser })
  assert.equal(descriptor.id, 'dsh-effort-on-switch')
  const accessors = new Map()
  const disposers = []
  const reached = []
  const directory = {
    store: { getSnapshot: () => ({ current }) },
    select(selection) { reached.push({ ...selection }); return Promise.resolve({ ok: true }) },
  }
  const otherDirectory = { ...directory }
  const directoryFor = id => id === session.sessionId ? directory : otherDirectory
  const resolver = { [original]: { directoryFor } }
  const get = id => accessors.has('modelDirectories.directoryFor')
    ? accessors.get('modelDirectories.directoryFor').get(resolver)(id) : directoryFor(id)
  const contributions = new Map()
  const native = { live: { contributions }, register(value) {
    contributions.set(value.name, value)
    return () => contributions.delete(value.name)
  } }
  const commands = { [original]: native }
  const initial = { name: 'model', ui: { kind: 'popupSelect', onSelect(option, target) {
    option.beforeSelect?.(target)
    return get(target.sessionId).select(option.selection)
  } } }
  if (startWithModel) native.register(initial)
  descriptor.factory().apply({ commandUi: commands,
    accessor(name, value) { accessors.set(name, value); disposers.push(() => accessors.delete(name)) },
    effect(start) { disposers.push(start()) },
  })
  // The native trigger owns its receiver and reads the registry directly on menu and Enter.
  function pick(selection, name = 'model', target = session, beforeSelect) {
    return contributions.get(name).ui.onSelect(row(selection, beforeSelect), target)
  }
  const register = value => accessors.get('commandUi.register').get(commands)(value)
  const dispose = () => { for (const stop of disposers.reverse()) stop() }
  return { reached, get, pick, directory, contributions, register, dispose, initial, saved }
}

for (const route of [
  { provider: current.provider, model: 'other-model' },
  { provider: 'deepseek', model: current.model },
  { provider: magpie.provider, model: current.model },
]) {
  test(`/model switches to ${route.provider}/${route.model} without inheriting an effort`, async () => {
    const h = sandbox()
    const explicit = { ...route, reasoningEffort: 'low' }
    await h.pick(explicit)
    await h.get(session.sessionId).select(explicit)
    assert.deepEqual(h.reached, [route, explicit])
  })
}

test('/model choosing the current row preserves the current effort', async () => {
  const h = sandbox()
  assert.equal((await h.pick({ ...current, reasoningEffort: 'low' })).ok, true)
  assert.deepEqual(h.reached, [])
})

test('a different row, command or session keeps its supplied effort', async () => {
  const h = sandbox()
  const route = { provider: 'work-gateway', model: current.model }
  const selected = { ...route, reasoningEffort: 'off' }
  const unrelated = { ...h.initial, name: 'another-command' }
  h.register(unrelated)
  assert.equal(h.contributions.get(unrelated.name), unrelated)
  await h.pick(selected, unrelated.name)
  const otherDirectory = h.get('s2')
  assert.notEqual(otherDirectory, h.directory)
  await h.pick(selected, 'model', session, () => {
    assert.equal(h.get('s2'), otherDirectory)
    h.get('s2').select(selected)
    h.get(session.sessionId).select(magpie)
  })
  assert.deepEqual(h.reached, [selected, selected, magpie, route])
})

test('failed availability checks and native selection errors survive; scope is restored', async () => {
  const h = sandbox()
  const problem = new Error('addressed subagent')
  assert.throws(() => h.pick(magpie, 'model', session, () => { throw problem }), e => e === problem)
  await h.get(session.sessionId).select(magpie)
  assert.deepEqual(h.reached, [magpie])
  const failure = { ok: false, error: { code: 'session/writer-held' } }
  h.directory.select = () => Promise.resolve(failure)
  assert.equal(await h.pick(magpie), failure)
})

test('late registrations work and the /model scope expires before the first await', async () => {
  const h = sandbox(false)
  const later = { name: 'model', ui: { kind: 'popupSelect', async onSelect() {
    assert.notEqual(h.get(session.sessionId), h.directory)
    await Promise.resolve()
    assert.equal(h.get(session.sessionId), h.directory)
  } } }
  const unregister = h.register(later)
  await h.pick(magpie)
  h.dispose()
  assert.equal(h.contributions.get('model'), later)
  unregister()
  assert.equal(h.contributions.size, 0)
})

test('unload restores the existing command and even an already-open popup uses the native effort', async () => {
  const h = sandbox()
  const opened = h.contributions.get('model').ui
  h.dispose()
  assert.equal(h.contributions.get('model'), h.initial)
  await opened.onSelect(row(magpie), session)
  await h.pick(magpie)
  assert.deepEqual(h.reached, [magpie, magpie])
})

test('unload leaves a more recent command contribution in place', () => {
  const h = sandbox()
  const replacement = { name: 'model', ui: { kind: 'action' } }
  h.contributions.set('model', replacement)
  h.dispose()
  assert.equal(h.contributions.get('model'), replacement)
})

const route = (provider, model) => ({ provider, model })
const lastUsed = (provider, model) => [route(provider, model)]

function adoptSandbox(state, memory = [], cookies) {
  let descriptor
  const saved = storage(memory)
  const browser = { localStorage: saved, __ModuleLoader__: { load(value) { descriptor = value } } }
  if (cookies) browser.document = cookies
  runInNewContext(source, { window: browser })
  assert.equal(descriptor.id, 'dsh-effort-on-switch')
  const accessors = new Map()
  const reached = []
  const listeners = []
  let snapshot = state
  const store = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.push(listener)
      return () => {
        const at = listeners.indexOf(listener)
        if (at >= 0) listeners.splice(at, 1)
      }
    },
  }
  const directory = { store, isBlank: () => snapshot.blank, select(selection) { reached.push({ ...selection }); return Promise.resolve({ ok: true }) } }
  const contributions = new Map()
  const native = { live: { contributions }, register(value) {
    contributions.set(value.name, value)
    return () => contributions.delete(value.name)
  } }
  descriptor.factory().apply({
    commandUi: { [original]: native },
    accessor(name, value) { accessors.set(name, value) },
    effect(start) { start() },
  })
  const resolve = accessors.get('modelDirectories.directoryFor').get({ [original]: { directoryFor: () => directory } })
  return { reached, listeners, resolve, saved, update(next) { snapshot = next; for (const listener of [...listeners]) listener() } }
}

function ready(overrides = {}) {
  return {
    status: 'ready',
    routable: true,
    blank: true,
    current: { provider: 'magpie', model: 'auto/deepseek-v4.1-flash' },
    groups: [
      { id: 'magpie', models: [{ id: 'auto/deepseek-v4.1-flash' }] },
      { id: 'magpie-responses', models: [{ id: 'ztn/deepseek-v4-flash' }, { id: 'zzzcoding/gpt-6-astra' }] },
    ],
    ...overrides,
  }
}

test('a blank session adopts the model used last', () => {
  const h = adoptSandbox(ready(), lastUsed('magpie-responses', 'zzzcoding/gpt-6-astra'))
  h.resolve('session')
  assert.deepEqual(h.reached, [route('magpie-responses', 'zzzcoding/gpt-6-astra')])
})

test('a blank session already on the remembered model is left alone', () => {
  const h = adoptSandbox(ready({ current: route('magpie-responses', 'zzzcoding/gpt-6-astra') }), lastUsed('magpie-responses', 'zzzcoding/gpt-6-astra'))
  h.resolve('session')
  assert.deepEqual(h.reached, [])
})

test('a vanished model falls back to the newest remembered route still served', () => {
  const h = adoptSandbox(ready(), [
    route('magpie-responses', 'ztn/glm-5.3-flash'),
    route('retired-gateway', 'gone'),
    route('magpie-responses', 'ztn/deepseek-v4-flash'),
  ])
  h.resolve('session')
  assert.deepEqual(h.reached, [route('magpie-responses', 'ztn/deepseek-v4-flash')])
})

test('with nothing remembered the configured default stands', () => {
  const h = adoptSandbox(ready())
  h.resolve('session')
  assert.deepEqual(h.reached, [])
})

test('sessions with history, a loading state or a later update are left alone', () => {
  const memory = lastUsed('magpie-responses', 'zzzcoding/gpt-6-astra')
  const history = adoptSandbox(ready({ blank: false }), memory)
  history.resolve('session')
  const loading = adoptSandbox(ready({ status: 'loading', current: null }), memory)
  loading.resolve('session')
  const once = adoptSandbox(ready(), memory)
  once.resolve('session')
  once.update(ready({ current: route('magpie', 'auto/deepseek-v4.1-flash') }))
  assert.deepEqual([...history.reached, ...loading.reached], [])
  assert.equal(once.reached.length, 1)
})

test('the picker remembers what the user chose', async () => {
  const h = sandbox()
  await h.pick({ ...magpie })
  assert.deepEqual(h.saved.read(), [route(magpie.provider, magpie.model)])
  await h.pick({ provider: 'work-gateway', model: 'fresh' })
  assert.deepEqual(h.saved.read(), [route('work-gateway', 'fresh'), route(magpie.provider, magpie.model)])
  await h.pick({ ...magpie })
  assert.deepEqual(h.saved.read(), [route(magpie.provider, magpie.model), route('work-gateway', 'fresh')])
})

test('a rejected pick is not remembered', async () => {
  const h = sandbox()
  h.directory.select = () => Promise.resolve({ ok: false, error: { code: 'session/writer-held' } })
  await h.pick({ ...magpie })
  assert.deepEqual(h.saved.read(), [])
})

test('the memory keeps only the eight newest routes', async () => {
  const h = sandbox()
  for (let index = 0; index < 10; index += 1) await h.pick({ provider: 'gateway', model: `model-${index}` })
  assert.deepEqual(h.saved.read().map(item => item.model), ['model-9', 'model-8', 'model-7', 'model-6', 'model-5', 'model-4', 'model-3', 'model-2'])
})

test('the memory survives a changed GUI port because it lives in a cookie', async () => {
  const jar = cookieJar()
  const first = sandbox(true, [], jar)
  await first.pick({ provider: 'magpie-responses', model: 'ztn/deepseek-v4-flash' })
  // A restart serves the UI on a new ephemeral port, so localStorage starts empty here.
  const second = sandbox(true, [], jar)
  await second.pick({ provider: 'magpie-responses', model: 'zzzcoding/gpt-6-astra' })
  const adopted = adoptSandbox(ready({ current: route('magpie', 'auto/deepseek-v4.1-flash') }), [], jar)
  adopted.resolve('session')
  assert.deepEqual(adopted.reached, [route('magpie-responses', 'zzzcoding/gpt-6-astra')])
})

test('cookies win over a stale localStorage copy', () => {
  const jar = cookieJar()
  jar.cookie = `dsh-effort-on-switch-recent=${encodeURIComponent('[{"provider":"magpie","model":"auto/deepseek-v4.1-flash"}]')}; Path=/`
  const h = adoptSandbox(ready({ current: route('magpie-responses', 'zzzcoding/gpt-6-astra') }), [route('magpie-responses', 'ztn/deepseek-v4-flash')], jar)
  h.resolve('session')
  assert.deepEqual(h.reached, [route('magpie', 'auto/deepseek-v4.1-flash')])
})
