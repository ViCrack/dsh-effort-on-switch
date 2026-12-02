const implicit = new Set(['auto', 'default', 'highest'])
const disabled = new Set(['off', 'none', 'disabled'])

export function hasRoute(selection) {
  return typeof selection?.provider === 'string' && selection.provider.length > 0
    && typeof selection.model === 'string' && selection.model.length > 0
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
  const offered = id => typeof id === 'string' && id.trim() !== '' && !implicit.has(id) && levels.some(level => level?.id === id)
  if (offered(startupEffort)) return startupEffort
  if (offered(remembered)) return remembered
  return levels.findLast(level => {
    const id = level?.id
    return typeof id === 'string' && id.trim() !== '' && !implicit.has(id) && !disabled.has(id)
  })?.id ?? levels.find(level => level?.id === 'off')?.id
}
