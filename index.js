import { z } from 'zod'
import { registerSwitch } from './src/switch.js'

export const name = 'dsh-effort-on-switch'
export const inject = ['sessionController', 'storageDomain']

export async function apply(ctx) {
  const domain = await ctx.storageDomain.open({
    name: 'effort_on_switch', version: 1,
    tables: { models: { valueSchema: z.union([z.string().min(1), z.null(), z.literal(false)]) } },
  })
  try {
    ctx.effect(() => () => domain.close())
    registerSwitch(ctx, domain.table('models'))
  } catch (error) {
    await domain.close()
    throw error
  }
}
