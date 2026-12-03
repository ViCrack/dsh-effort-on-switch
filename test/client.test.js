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

function sandbox(startWithModel = true) {
  let descriptor
  runInNewContext(source, { window: { __ModuleLoader__: { load(value) { descriptor = value } } } })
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
  return { reached, get, pick, directory, contributions, register, dispose, initial }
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

function repairSandbox(state) {
  let descriptor
  runInNewContext(source, { window: { __ModuleLoader__: { load(value) { descriptor = value } } } })
  assert.equal(descriptor.id, 'dsh-effort-on-switch')
  const accessors = new Map()
  const reached = []
  const store = {
    getSnapshot: () => state,
    subscribe() { return () => {} },
  }
  const directory = {
    store,
    isBlank: () => state.blank,
    select(selection) { reached.push({ ...selection }); return Promise.resolve({ ok: true }) },
  }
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
  return { reached, directoryFor: accessors.get('modelDirectories.directoryFor').get({ [original]: { directoryFor: () => directory } }) }
}

function vanished(overrides = {}) {
  return {
    status: 'ready',
    routable: false,
    blank: true,
    current: { provider: 'magpie-responses', model: 'ztn/glm-5.3-flash' },
    groups: [
      { id: 'magpie', models: [{ id: 'auto/deepseek-v4.1-flash' }] },
      { id: 'magpie-responses', models: [{ id: 'ztn/deepseek-v4-flash' }, { id: 'zzzcoding/gpt-6-astra' }] },
    ],
    ...overrides,
  }
}

test('a blank session whose remembered model vanished picks a served model from its provider', () => {
  const h = repairSandbox(vanished())
  h.directoryFor('session')
  assert.deepEqual(h.reached, [{ provider: 'magpie-responses', model: 'ztn/deepseek-v4-flash' }])
})

test('a vanished provider falls back to the first available model', () => {
  const state = vanished({ current: { provider: 'retired-gateway', model: 'gone' } })
  const h = repairSandbox(state)
  h.directoryFor('session')
  assert.deepEqual(h.reached, [{ provider: 'magpie', model: 'auto/deepseek-v4.1-flash' }])
})

test('sessions with history or a routable model are never re-pointed', () => {
  const history = repairSandbox(vanished({ blank: false }))
  history.directoryFor('session')
  const routable = repairSandbox(vanished({ routable: true }))
  routable.directoryFor('session')
  const settled = repairSandbox(vanished({ status: 'loading', routable: null }))
  settled.directoryFor('session')
  assert.deepEqual([...history.reached, ...routable.reached, ...settled.reached], [])
})
