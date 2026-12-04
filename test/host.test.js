import assert from 'node:assert/strict'
import test from 'node:test'
import { routeKey, switchEffort } from '../src/policy.js'
import { registerSwitch } from '../src/switch.js'

const A = { provider: 'deepseek', model: 'A' }
const B = { provider: 'work-gateway', model: 'B' }
const sessionId = 'test-session'
const original = Symbol.for('cordis.original')
const nativeResult = Symbol('native result')

function selection(route, effort) {
  return effort === undefined ? { ...route } : { ...route, reasoningEffort: effort }
}

function levels(...ids) {
  return { efforts: ids.map(id => ({ id, label: id.toUpperCase(), value: `wire-${id}` })) }
}

function memoryTable() {
  const rows = new Map()
  return {
    rows,
    reads: [],
    writes: [],
    get(key) {
      this.reads.push(key)
      return rows.get(key)
    },
    async put(key, value) {
      this.writes.push([key, value])
      rows.set(key, value)
    },
  }
}

// Only the host services are doubles. A request always enters through the accessor
// installed by registerSwitch and shares the live session model and preference table.
function host({ current = selection(A, 'medium'), table = memoryTable(), principal = 'owner' } = {}) {
  const state = {
    current, table, global: selection(A, 'medium'),
    catalogue: {
      [A.provider]: { [A.model]: levels('low', 'medium', 'high') },
      [B.provider]: { [B.model]: levels('off', 'low', 'high', 'xhigh') },
    },
    currentReads: [], nativeCalls: [], attempts: [], saves: [], lookups: [],
    reject: undefined, unavailable: undefined,
  }
  let admitted = false
  let queue = Promise.resolve()
  const agent = {
    id: sessionId,
    model: {
      current() {
        assert.ok(admitted, 'current() must run inside native admission')
        state.currentReads.push(state.current)
        return state.current
      },
    },
  }
  const commands = {
    agents: {
      serializeImageAdmission(target, operation) {
        assert.equal(target, agent)
        const result = queue.then(async () => {
          admitted = true
          try { return await operation() } finally { admitted = false }
        })
        queue = result.catch(() => {})
        return result
      },
    },
    ctx: {
      llm: {
        async resolveModelInfo(provider, model) {
          state.lookups.push({ provider, model })
          return { reasoning: state.catalogue[provider]?.[model] }
        },
      },
      agentDefaultModel: {
        currentSelection() { return state.global },
        async saveSelection(selected) {
          state.saves.push(selected)
          state.global = selected
        },
      },
    },
    async requireModel(request) {
      assert.ok(admitted, 'native model validation runs inside admission')
      assert.equal(request.sessionId, sessionId)
      if (state.unavailable) throw state.unavailable
    },
    selectModel(request) {
      return this.agents.serializeImageAdmission(agent, async () => {
        await this.requireModel(request)
        const { provider, model, reasoningEffort } = request
        const selected = selection({ provider, model }, reasoningEffort)
        state.attempts.push(selected)
        if (state.reject) throw state.reject
        state.current = selected
        await this.ctx.agentDefaultModel.saveSelection(selected)
        return nativeResult
      })
    },
  }
  const service = {
    commands,
    selectModel(request) {
      state.nativeCalls.push({ receiver: this, request })
      return this.commands.selectModel(request)
    },
  }
  const receiver = Object.assign(Object.create(service), {
    [original]: service, ctx: { invocation: { peer: { principal: { kind: principal } } } },
  })
  let resolveAccessor
  registerSwitch({
    sessionController: receiver,
    accessor(path, { get }) {
      assert.equal(path, 'sessionController.selectModel')
      resolveAccessor = get
    },
    logger: { warn(message) { assert.fail(message) } },
  }, table)
  const dispatch = request => resolveAccessor(receiver)(request)
  return Object.assign(state, {
    receiver, dispatch,
    select(route, effort) { return dispatch(Object.freeze({ sessionId, ...selection(route, effort) })) },
  })
}

test('A startup Medium → B highest → manual low → A Medium → B low', async () => {
  const h = host()
  assert.equal(await h.select(B), nativeResult)
  assert.deepEqual(h.current, selection(B, 'xhigh'))
  await h.select(B, 'low')
  await h.select(A)
  await h.select(B)

  const medium = selection(A, 'medium'), highest = selection(B, 'xhigh'), low = selection(B, 'low')
  assert.deepEqual(h.currentReads, [medium, highest, low, medium])
  assert.deepEqual(h.attempts, [highest, low, medium, low])
  assert.deepEqual(h.current, low)
  assert.deepEqual(h.global, medium)
  assert.deepEqual(h.saves, [])
})

test('a pick is remembered for the next session without touching the startup profile', async () => {
  const h = host()
  await h.select(B)
  assert.deepEqual(JSON.parse(h.table.rows.get('@recent')), [{ provider: B.provider, model: B.model }])
  await h.select(B, 'low')
  await h.select(A)
  assert.deepEqual(JSON.parse(h.table.rows.get('@recent')), [
    { provider: A.provider, model: A.model },
    { provider: B.provider, model: B.model },
  ])
  assert.deepEqual(h.global, selection(A, 'medium'), 'the startup profile keeps its own model')
  assert.deepEqual(h.saves, [])
  for (let index = 0; index < 10; index += 1) {
    h.catalogue[`provider-${index}`] = { model: levels('low', 'high') }
    await h.select({ provider: `provider-${index}`, model: 'model' })
  }
  assert.equal(JSON.parse(h.table.rows.get('@recent')).length, 8)
})

test('the first switch in a blank session uses the startup route shown in its picker', async () => {
  const h = host()
  h.current = undefined
  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'xhigh'))
  assert.deepEqual(h.global, selection(A, 'medium'))
  assert.deepEqual(h.saves, [])
})

test('startup effort wins over an old preference; deliberate edits on the startup route save globally', async () => {
  const h = host({ current: selection(B, 'low') })
  await h.table.put(routeKey(A), 'high')
  await h.select(A)
  assert.deepEqual(h.current, selection(A, 'medium'))
  assert.deepEqual(h.saves, [])
  await h.select(A, 'low')
  assert.deepEqual(h.saves, [selection(A, 'low')])
  await h.select(B)
  await h.select(A)
  assert.deepEqual(h.current, selection(A, 'low'))
  assert.deepEqual(h.global, selection(A, 'low'))
  assert.deepEqual(h.saves, [selection(A, 'low')])
})

for (const [label, reasoning] of [
  ['no reasoning catalogue', undefined],
  ['empty effort list', levels()],
  ['implicit or disabled entries only', levels('auto', 'default', 'highest', 'none', 'disabled')],
]) {
  test(`a switch with ${label} leaves the native effort unset`, async () => {
    const h = host()
    h.catalogue[B.provider][B.model] = reasoning
    await h.select(B)
    assert.deepEqual(h.current, B)
    assert.equal(Object.hasOwn(h.nativeCalls[0].request, 'reasoningEffort'), false)
    assert.deepEqual(h.saves, [])
  })
}

test('automatic choice uses catalogue order and ids, skipping trailing aliases and malformed entries', () => {
  const reasoning = levels('off', 'high', 'custom-tier', 'highest', 'default', 'auto', 'disabled', 'none', 'off')
  reasoning.efforts.push(null, {}, { id: ' ' })
  assert.equal(switchEffort(reasoning), 'custom-tier')
})

test('native explicit off on B survives route-only repeats and a return to B', async () => {
  const h = host()
  await h.select(B, 'off')
  assert.deepEqual(h.current, selection(B, 'off'))
  assert.deepEqual(h.lookups, [])
  await h.select(A)
  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'off'))

  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'off'))
  assert.equal(h.table.rows.get(routeKey(B)), 'off')
  await h.select(A)
  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'off'))
  assert.deepEqual(h.global, selection(A, 'medium'))
  assert.deepEqual(h.saves, [])
})

test('blank startup and legacy null use the highest without overwriting the startup profile', async () => {
  const h = host({ current: A })
  h.global = A
  await h.table.put(routeKey(A), null)
  await h.select(A)
  assert.deepEqual(h.current, selection(A, 'high'))
  await h.select(B)
  await h.select(A)
  assert.deepEqual(h.current, selection(A, 'high'))
  assert.deepEqual(h.global, A)
  assert.deepEqual(h.saves, [])
})

test('only-off model automatically selects off', async () => {
  const h = host()
  h.catalogue[B.provider][B.model] = levels('off')
  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'off'))
})

test('automatic maximum follows a changed catalogue with the same table after re-registration', async () => {
  const first = host()
  await first.select(B)
  assert.deepEqual(first.current, selection(B, 'xhigh'))
  await first.select(A)
  const next = host({ table: first.table })
  next.catalogue[B.provider][B.model] = levels('low', 'high', 'xhigh', 'new-tier', 'off')
  await next.select(B)
  assert.deepEqual(next.current, selection(B, 'new-tier'))
})

test('a pre-install manual choice falls back when removed and is restored when offered again', async () => {
  const h = host({ current: selection(B, 'low') })
  await h.select(A)
  assert.equal(h.table.rows.get(routeKey(B)), 'low')
  h.catalogue[B.provider][B.model] = levels('high', 'new-tier', 'off')
  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'new-tier'))
  await h.select(A)
  h.catalogue[B.provider][B.model] = levels('low', 'high', 'new-tier')
  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'low'))
})

test('built-in and custom providers sharing a model id use their own catalogue and preference', async () => {
  const h = host()
  const other = { provider: A.provider, model: B.model }
  h.catalogue[other.provider][other.model] = levels('off', 'low', 'max')
  await h.select(other)
  assert.deepEqual(h.current, selection(other, 'max'))
  await h.select(other, 'off')
  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'xhigh'))
  await h.select(B, 'low')
  await h.select(other)
  assert.deepEqual(h.current, selection(other, 'off'))
  await h.select(B)
  assert.deepEqual(h.current, selection(B, 'low'))
})

test('a Magpie choice stored by v0.1.0 still takes precedence over the maximum', async () => {
  const h = host()
  const legacy = { provider: 'magpie-responses', model: 'B' }
  h.catalogue[legacy.provider] = { [legacy.model]: levels('low', 'max') }
  h.table.rows.set('["magpie-responses","B"]', 'low')
  await h.select(legacy)
  assert.deepEqual(h.current, selection(legacy, 'low'))
})

test('native requireModel rejects an unavailable model before policy catalogue lookup or writes', async () => {
  const h = host()
  h.unavailable = new Error('native model unavailable')
  await assert.rejects(h.select(B), error => error === h.unavailable)
  assert.deepEqual(h.lookups, [])
  assert.deepEqual(h.attempts, [])
  assert.deepEqual(h.table.writes, [])
  assert.deepEqual(h.saves, [])
  assert.deepEqual(h.current, selection(A, 'medium'))
})

test('native rejection propagates without recording the departure, arrival or rejected manual choice', async () => {
  const h = host()
  const refusal = new Error('native selection rejected')
  h.reject = refusal
  await assert.rejects(h.select(B), error => error === refusal)
  assert.deepEqual(h.attempts, [selection(B, 'xhigh')])
  assert.deepEqual(h.table.writes, [])
  assert.deepEqual(h.current, selection(A, 'medium'))
  h.reject = undefined
  await h.select(B, 'low')
  const before = [...h.table.writes]
  h.reject = refusal
  await assert.rejects(h.select(B, 'off'), error => error === refusal)
  assert.deepEqual(h.table.writes, before)
  assert.equal(h.table.rows.get(routeKey(B)), 'low')
  assert.deepEqual(h.current, selection(B, 'low'))
  assert.deepEqual(h.saves, [])
})

for (const provider of [B.provider, 'magpie']) {
  test(`a guest on ${provider} forwards the original receiver, request, result and native global save`, async () => {
    const h = host({ principal: 'guest' })
    const route = { provider, model: B.model }
    const request = Object.freeze({ sessionId, ...route })
    assert.equal(await h.dispatch(request), nativeResult)
    assert.equal(h.nativeCalls.length, 1)
    assert.equal(h.nativeCalls[0].request, request)
    assert.equal(h.nativeCalls[0].receiver, h.receiver)
    assert.deepEqual(h.lookups, [])
    assert.deepEqual(h.table.reads, [])
    assert.deepEqual(h.table.writes, [])
    assert.deepEqual(h.current, route)
    assert.deepEqual(h.global, route)
    assert.deepEqual(h.saves, [route])
  })
}

test('queued switches read the active model at native admission, including the preceding manual change', async () => {
  const h = host()
  await Promise.all([h.select(B), h.select(B, 'low'), h.select(A), h.select(B)])
  const medium = selection(A, 'medium'), highest = selection(B, 'xhigh'), low = selection(B, 'low')
  assert.deepEqual(h.currentReads, [medium, highest, low, medium])
  assert.deepEqual(h.attempts, [highest, low, medium, low])
  assert.deepEqual(h.saves, [])
})
