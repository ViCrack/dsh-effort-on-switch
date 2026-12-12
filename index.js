import { z } from 'zod'
import { registerForeground } from './src/foreground.js'
import { registerCatalog } from './src/catalog.js'
import { registerSwitch } from './src/switch.js'

export const name = 'dsh-effort-on-switch'
export const inject = ['sessionController', 'modelController', 'storageDomain', 'llm', 'agentDefaultModel']

// The projection is the only place that sees what DSH actually serves, so keep its last
// shape beside the preferences. `@catalog` is not a route key; it is a diagnostic row.
function recordCatalog(preferences, projected) {
  const summary = JSON.stringify({
    at: Date.now(),
    default: projected?.default ?? null,
    groups: (Array.isArray(projected?.groups) ? projected.groups : []).map(({ id, models }) => [id, Array.isArray(models) ? models.length : 0]),
    failures: Array.isArray(projected?.failures) ? projected.failures.length : 0,
  })
  const result = preferences.put('@catalog', summary)
  if (typeof result?.catch === 'function') result.catch(() => {})
}

export async function apply(ctx, config = {}) {
  const domain = await ctx.storageDomain.open({
    name: 'effort_on_switch', version: 1,
    tables: { models: { valueSchema: z.union([z.string().min(1), z.null(), z.literal(false)]) } },
  })
  try {
    ctx.effect(() => () => domain.close())
    const preferences = domain.table('models')
    // Magpie-managed setups keep the startup default untouched. After
    // `magpie dsh model default`, set protectDefault: false so DSH saves the
    // selection through agentDefaultModel.
    registerSwitch(ctx, preferences, { protectDefault: config?.protectDefault !== false })
    registerCatalog(ctx, preferences, projected => recordCatalog(preferences, projected))
    registerForeground(ctx, preferences)
  } catch (error) {
    await domain.close()
    throw error
  }
}
