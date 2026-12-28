/** Joins the first three values, so that a hint stays short. */
export function some(values: readonly string[]) {
  const rest = values.length - 3
  return values.slice(0, 3).join(', ') + (rest > 0 ? ` and ${rest} more` : '')
}
