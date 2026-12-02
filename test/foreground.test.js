import assert from 'node:assert/strict'
import test from 'node:test'
import { registerCatalog } from '../src/catalog.js'
import { registerForeground } from '../src/foreground.js'
import { routeKey } from '../src/policy.js'

const route = { provider: 'p', model: 'm' }
const reasoning = { efforts: ['off', 'low', 'high'].map(id => ({ id, name: id })), defaultEffort: 'low' }
const owner = { source: { kind: 'user', rpcId: 'rpc' } }
const guest = { source: { ...owner.source, principal: { kind: 'guest' } } }

function foreground(remembered, startup = route, lookup = () => ({ reasoning })) {
  let hook, reads = 0
  const rows = new Map(remembered === undefined ? [] : [[routeKey(route), remembered]])
  registerForeground({
    on(event, listener) { assert.equal(event, 'agent/pre-step'); hook = listener },
    llm: { resolveModelInfo: lookup },
    agentDefaultModel: { currentSelection: () => startup },
  }, { get(key) { reads++; return rows.get(key) }, put: (key, value) => rows.set(key, value) })
  const agent = { session: { header: {} } }
  async function step(messages, turn = 1, options = {}) {
    const modelSelection = { ...route, ...options.selection }
    const result = { kind: options.kind ?? 'enter' }
    assert.equal(await hook({ agent: options.agent ?? agent, turn, messages, modelSelection, signal: options.signal ?? new AbortController().signal }, () => { options.downstream?.(modelSelection); return result }), result)
    return modelSelection.reasoningEffort
  }
  return { rows, step, reads: () => reads }
}

test('owner RPC and subsequent tool steps get concrete effort without pinning an automatic choice', async () => {
  const h = foreground()
  assert.equal(await h.step([owner]), 'high')
  assert.equal(h.rows.get(routeKey(route)), false)
  assert.equal(await h.step([]), 'high')
  assert.equal(await h.step([], 2), undefined)
  assert.equal(await foreground(null).step([owner]), 'high')
  assert.equal(await foreground('low').step([owner]), 'low')
  assert.equal(await foreground('low', { ...route, reasoningEffort: 'off' }).step([owner]), 'off')
})

test('guest, mixed, non-RPC, subagent and rejected steps do not read private choices', async () => {
  const h = foreground('low')
  assert.equal(await h.step([guest]), undefined)
  assert.equal(await h.step([guest, owner]), undefined)
  assert.equal(await h.step([{ source: { kind: 'user' } }]), undefined)
  assert.equal(await h.step([owner], 1, { agent: { session: { header: { origin: 'subagent' } } } }), undefined)
  assert.equal(await h.step([owner], 1, { kind: 'reject' }), undefined)
  assert.equal(await h.step([owner], 1, { selection: { reasoningEffort: 'off' } }), 'off')
  assert.equal(await h.step([guest]), undefined)
  assert.equal(await h.step([]), undefined)
  assert.equal(h.reads(), 0)
})

test('respect downstream effort and cancellation during model resolution', async () => {
  const abort = new AbortController()
  const h = foreground(undefined, route, (_provider, _model, signal) => {
    assert.equal(signal, abort.signal)
    abort.abort()
    return { reasoning }
  })
  assert.equal(await h.step([owner], 1, { downstream(selection) { selection.reasoningEffort = 'low' } }), 'low')
  await assert.rejects(h.step([owner], 1, { signal: abort.signal }), { name: 'AbortError' })
  assert.equal(h.rows.size, 0)
  assert.equal(h.reads(), 0)
})

test('only owner catalogues are projected; no mutation, private lookup or default for guests', async () => {
  const catalog = { default: route, failures: [], groups: [{ id: 'p', models: [{ id: 'm', reasoning }, { id: 'empty', reasoning: { efforts: [] } }] }] }
  const service = { modelCatalog: async () => catalog }
  let accessor, reads = 0
  registerCatalog({ sessionController: service, accessor(path, { get }) { assert.equal(path, 'sessionController.modelCatalog'); accessor = get } }, { get() { reads++; return null } })
  const query = kind => accessor({ [Symbol.for('cordis.original')]: service, ctx: { invocation: { peer: { principal: { kind } } } } })()
  assert.equal(await query('guest'), catalog)
  assert.equal(await query(undefined), catalog)
  assert.equal(reads, 0)
  const projected = await query('owner')
  assert.equal(projected.groups[0].models[0].reasoning.defaultEffort, 'high')
  assert.equal(projected.groups[0].models[1].reasoning, undefined)
  assert.equal(reasoning.defaultEffort, 'low')
  assert.equal(projected.default, catalog.default)
})
