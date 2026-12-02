import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const original = Symbol.for('cordis.original')
const session = { sessionId: 'menu-session' }
const magpie = { provider: 'magpie-responses', model: 'upstream/next', reasoningEffort: 'low' }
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
    store: { getSnapshot: () => ({ current: { provider: 'magpie', model: 'start' } }) },
    select(selection) { reached.push({ ...selection }); return Promise.resolve({ ok: true }) },
  }
  const resolver = { [original]: { directoryFor() { return directory } } }
  const get = id => accessors.has('modelDirectories.directoryFor')
    ? accessors.get('modelDirectories.directoryFor').get(resolver)(id) : directory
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

test('native /model lookup distinguishes an inherited effort from an explicit effort', async () => {
  const h = sandbox()
  await h.pick(magpie)
  await h.get(session.sessionId).select(magpie)
  assert.deepEqual(h.reached, [{ provider: magpie.provider, model: magpie.model }, magpie])
})

test('/model choosing the current row preserves the current effort', async () => {
  const h = sandbox()
  assert.equal((await h.pick({ provider: 'magpie', model: 'start', reasoningEffort: 'medium' })).ok, true)
  assert.deepEqual(h.reached, [])
})

test('a different provider, command or session keeps its supplied effort', async () => {
  const h = sandbox()
  const other = { ...magpie, provider: 'another' }
  const unrelated = { ...h.initial, name: 'another-command' }
  h.register(unrelated)
  assert.equal(h.contributions.get(unrelated.name), unrelated)
  await h.pick(other)
  await h.pick(magpie, unrelated.name)
  await h.pick(magpie, 'model', { sessionId: 's1' }, () => h.get('s2').select(magpie))
  assert.deepEqual(h.reached, [other, magpie, magpie, { provider: magpie.provider, model: magpie.model }])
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
