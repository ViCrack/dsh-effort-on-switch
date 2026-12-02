import { z } from 'zod'
import { registerForeground } from './src/foreground.js'
import { registerCatalog } from './src/catalog.js'
import { registerSwitch } from './src/switch.js'

export const name = 'dsh-effort-on-switch'
export const inject = ['sessionController', 'storageDomain', 'llm', 'agentDefaultModel']

export async function apply(ctx) {
  const domain = await ctx.storageDomain.open({
    name: 'effort_on_switch', version: 1,
    tables: { models: { valueSchema: z.union([z.string().min(1), z.null(), z.literal(false)]) } },
  })
  try {
    ctx.effect(() => () => domain.close())
    const preferences = domain.table('models')
    registerSwitch(ctx, preferences)
    registerCatalog(ctx, preferences)
    registerForeground(ctx, preferences)
  } catch (error) {
    await domain.close()
    throw error
  }
}
