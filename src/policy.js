const implicit = new Set(['auto', 'default', 'highest'])
const disabled = new Set(['off', 'none', 'disabled'])

export function managed(selection) {
  const id = selection?.provider
  return typeof selection?.model === 'string' && typeof id === 'string'
    && (id === 'magpie' || id.startsWith('magpie-'))
}

export function sameRoute(left, right) {
  return left != null && right != null && left.provider === right.provider && left.model === right.model
}

export function routeKey(selection) {
  return JSON.stringify([selection.provider, selection.model])
}

// DSH publishes effort ids from least to greatest. The wire values and the localized labels
// are adapter-owned; only the ids belong on a session selection.
export function switchEffort(reasoning, remembered, startupEffort) {
  const levels = reasoning?.efforts
  if (!Array.isArray(levels)) return undefined
  const offered = id => typeof id === 'string' && levels.some(level => level?.id === id)
  if (startupEffort === null) return undefined // Preserve a startup model configured for Default.
  if (offered(startupEffort)) return startupEffort
  if (remembered === null) return undefined // The user explicitly chose provider Default.
  if (offered(remembered)) return remembered
  return levels.findLast(level => {
    const id = level?.id
    return typeof id === 'string' && id.trim() !== '' && !implicit.has(id) && !disabled.has(id)
  })?.id
}
