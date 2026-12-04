import assert from 'node:assert/strict'
import test from 'node:test'
import { projectCatalog, registerCatalog } from '../src/catalog.js'

const original = Symbol.for('cordis.original')

function group(id, models) {
  return { id, models: models.map(model => typeof model === 'string' ? { id: model } : model) }
}

const efforts = (...ids) => ({ efforts: ids.map(id => ({ id })) })

const preferences = history => ({ get: id => id === '@recent' ? JSON.stringify(history) : undefined })

// Mirrors Cordis' traceable service proxy: reading `ctx` on the caller-facing
// proxy yields the caller's context, while the service instance keeps its own.
function host(catalog, preferences = { get: () => undefined }) {
  const serviceContext = {
    agentDefaultModel: {
      currentSelection() {
        return catalog.default
      },
    },
  }
  const callerContext = {
    invocation: { peer: { principal: { kind: 'owner' } } },
    get agentDefaultModel() {
      throw new Error('cannot get property "agentDefaultModel" without inject')
    },
  }
  const service = {
    ctx: serviceContext,
    // Mirrors buildModelCatalog's default argument, which reads the service ctx.
    async modelCatalog() {
      this.ctx.agentDefaultModel.currentSelection()
      return catalog
    },
  }
  const receiver = new Proxy(service, {
    get(target, key) {
      if (key === original) return target
      if (key === 'ctx') return callerContext
      return Reflect.get(target, key, target)
    },
  })
  let accessorGet
  const observed = []
  registerCatalog({
    sessionController: receiver,
    logger: { warn() {} },
    accessor(path, { get }) {
      assert.equal(path, 'sessionController.modelCatalog')
      accessorGet = get
    },
  }, preferences, value => observed.push(value))
  return { receiver, observed, catalog: () => accessorGet(receiver)() }
}

test('modelCatalog runs on the service context instead of the caller context', async () => {
  const h = host({
    default: { provider: 'provider', model: 'model' },
    groups: [group('provider', [{ id: 'model', reasoning: efforts('medium', 'high') }])],
  })
  const catalog = await h.catalog()
  assert.equal(catalog.groups.length, 1)
  // The owner projection still applies the plugin's highest-effort policy.
  assert.equal(catalog.groups[0].models[0].reasoning.defaultEffort, 'high')
})

test('the model the user picked last wins over the configured default', async () => {
  const h = host({
    default: { provider: 'magpie-responses', model: 'ztn/deepseek-v4-flash' },
    groups: [group('magpie', ['auto/deepseek-v4.1-flash']), group('magpie-responses', ['ztn/deepseek-v4-flash', 'zzzcoding/gpt-6-astra'])],
  }, preferences([
    { provider: 'magpie-responses', model: 'zzzcoding/gpt-6-astra' },
    { provider: 'magpie-responses', model: 'ztn/deepseek-v4-flash' },
  ]))
  assert.deepEqual((await h.catalog()).default, { provider: 'magpie-responses', model: 'zzzcoding/gpt-6-astra' })
})

test('a default whose model is gone is replaced by the newest model still served', async () => {
  const h = host({
    default: { provider: 'magpie-responses', model: 'ztn/glm-5.3-flash' },
    groups: [group('magpie', ['auto/deepseek-v4.1-flash']), group('magpie-responses', ['ztn/deepseek-v4-flash', 'zzzcoding/gpt-6-astra'])],
  }, preferences([
    { provider: 'magpie-responses', model: 'ztn/glm-5.3-flash' },
    { provider: 'retired-gateway', model: 'gone' },
    { provider: 'magpie-responses', model: 'ztn/deepseek-v4-flash' },
  ]))
  assert.deepEqual((await h.catalog()).default, { provider: 'magpie-responses', model: 'ztn/deepseek-v4-flash' })
})

test('without a usable history the native default is left untouched', async () => {
  const h = host({
    default: { provider: 'magpie-responses', model: 'ztn/glm-5.3-flash' },
    groups: [group('magpie-responses', ['ztn/deepseek-v4-flash'])],
  })
  assert.deepEqual((await h.catalog()).default, { provider: 'magpie-responses', model: 'ztn/glm-5.3-flash' })
  const broken = host({ default: { provider: 'p', model: 'm' }, groups: [] },
    { get: id => id === '@recent' ? '{not json' : undefined })
  assert.deepEqual((await broken.catalog()).default, { provider: 'p', model: 'm' })
})

test('a routable default and an empty catalogue are left alone', async () => {
  const live = { provider: 'magpie-responses', model: 'ztn/deepseek-v4-flash' }
  const h = host({ default: live, groups: [group('magpie-responses', ['ztn/deepseek-v4-flash'])] })
  assert.deepEqual((await h.catalog()).default, live)
  const empty = host({ default: live, groups: [] })
  assert.deepEqual((await empty.catalog()).default, live)
})

test('a failing projection returns the native catalogue unchanged', async () => {
  const native = {
    default: { provider: 'provider', model: 'model' },
    groups: [group('provider', [{ id: 'model', reasoning: efforts('high') }])],
  }
  const h = host(native, { get() { throw new Error('storage closed') } })
  const catalog = await h.catalog()
  assert.equal(catalog, native)
  assert.equal(catalog.groups[0].models[0].reasoning.defaultEffort, undefined)
})

test('the projected catalogue is reported to the observer', async () => {
  const h = host({
    default: { provider: 'provider', model: 'model' },
    groups: [group('provider', [{ id: 'model', reasoning: efforts('high') }])],
  })
  await h.catalog()
  assert.equal(h.observed.length, 1)
  assert.equal(h.observed[0].groups[0].models[0].reasoning.defaultEffort, 'high')
})

test('projectCatalog tolerates catalogues without groups', () => {
  const catalog = { default: { provider: 'p', model: 'm' } }
  assert.deepEqual(projectCatalog(catalog, { get: () => undefined }), { default: { provider: 'p', model: 'm' }, groups: [] })
})
