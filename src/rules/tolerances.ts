import type { ToleranceCall } from '../types.js'

const relative = new Set(['rel', 'rel_tol', 'rtol'])
const digits = new Set(['numDigits', 'places', 'decimal'])

const given = (call: ToleranceCall, name: string) =>
  call.tolerances.find(t => t.name === name && t.value !== 'None')?.value

/** Documented defaults, so that spelling one out changes nothing. */
function standard(call: ToleranceCall, name: string) {
  switch (name) {
    case 'numDigits': return '2'
    case 'decimal': return call.name === 'assert_array_almost_equal' ? '6' : '7'
    // An explicit `delta` replaces `places`, and an explicit `abs` replaces the default `rel`.
    case 'places': return given(call, 'delta') ? 'Infinity' : '7'
    case 'rel': return given(call, 'abs') ? '0' : '1e-6'
    case 'abs': return '1e-12'
    case 'rel_tol': return '1e-9'
    case 'rtol': return { assert_allclose: '1e-7', assert_close: '1.3e-6' }[call.name] ?? '1e-5'
    case 'atol': return { assert_allclose: '0', assert_close: '1e-5' }[call.name] ?? '1e-8'
    default: return '0'
  }
}

const number = (text: string) => Number(text.replaceAll('_', ''))
/** Equal numbers have equal text. */
export const numeric = (text: string) => Number.isNaN(number(text)) ? text : String(number(text))

/** The accepted difference, or NaN when it is not a literal number. */
function width(call: ToleranceCall, name: string) {
  const value = number(given(call, name) ?? standard(call, name))
  return digits.has(name) ? 10 ** -value / 2 : value
}

/** Lists the edited tolerances if `after` accepts results that `before` rejects. */
export function loosened(before: ToleranceCall, after: ToleranceCall) {
  const names = [...new Set([...before.tolerances, ...after.tolerances].map(t => t.name))]
  if (after.name === 'approx' && !names.includes('rel')) names.push('rel')
  // A wider tolerance makes a negated check stricter.
  const [strict, loose] = after.negated ? [after, before] : [before, after]
  const known = names.map(name => ({ name, from: width(strict, name), to: width(loose, name) }))
    .filter(({ from, to }) => !Number.isNaN(from) && !Number.isNaN(to))
  if (!known.some(({ from, to }) => to > from)) return []
  if (known.some(({ from, to }) => to < from)) {
    // One went up and another went down. Compare their effect on the expected value, or on 1 if it is unknown.
    const expected = Math.abs(after.compared.map(number).filter(n => !Number.isNaN(n)).at(-1) ?? 1)
    const reach = (side: 'from' | 'to') =>
      Math.max(...known.map(k => k[side] * (relative.has(k.name) ? expected : 1)))
    if (reach('to') <= reach('from')) return []
  }
  const describe = (call: ToleranceCall, name: string) => given(call, name) ?? (name === 'numDigits' ? '2' : 'default')
  return names.map(name => ({ name, from: describe(before, name), to: describe(after, name) }))
    .filter(({ from, to }) => numeric(from) !== numeric(to))
}
