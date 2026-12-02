import assert from 'node:assert/strict'
import test from 'node:test'
import { registerCatalog } from '../src/catalog.js'

const original = Symbol.for('cordis.original')

// Mirrors Cordis' traceable service proxy: reading `ctx` on the caller-facing
// proxy yields the caller's context, while the service instance keeps its own.
function host() {
  const serviceContext = {
    agentDefaultModel: {
      currentSelection() {
        return { provider: 'provider', model: 'model' }
      },
    },
  }
  const callerContext = {
    invocation: { peer: { principal: { kind: 'owner' } } },
    get agentDefaultModel() {
      throw new Error('cannot get property "agentDefaultModel" without inject')
    },
  }
  const catalog = {
    default: { provider: 'provider', model: 'model' },
    groups: [{
      id: 'provider',
      models: [{
        id: 'model',
        reasoning: { efforts: [{ id: 'medium' }, { id: 'high' }] },
      }],
    }],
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
  registerCatalog({
    sessionController: receiver,
    accessor(path, { get }) {
      assert.equal(path, 'sessionController.modelCatalog')
      accessorGet = get
    },
  }, { get: () => undefined })
  return { receiver, catalog: () => accessorGet(receiver)() }
}

test('modelCatalog runs on the service context instead of the caller context', async () => {
  const h = host()
  const catalog = await h.catalog()
  assert.equal(catalog.groups.length, 1)
  // The owner projection still applies the plugin's highest-effort policy.
  assert.equal(catalog.groups[0].models[0].reasoning.defaultEffort, 'high')
})
