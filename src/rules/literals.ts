/** The text inside a string or regular expression literal, or undefined for any other source text. */
export function content(source: string): string | undefined {
  const compiled = /^(?:re\.compile|(?:new )?RegExp)\((.*)\)$/s.exec(source)
  if (compiled) return content(compiled[1]!)
  return /^[a-z]{0,2}("""|'''|["'`])(.*)\1$/is.exec(source)?.[2] ?? /^\/(.+)\/[a-z]*$/s.exec(source)?.[1]
}

export const isEmpty = (source: string) => content(source) === ''
  || /^(?:null|undefined|None|\{\}|\[\]|\(\)|(?:new )?(?:Set|Map)\(\)|(?:set|frozenset|dict|list|tuple)\(\))$/.test(source)

const matchAnything = /^(?:(?:expect|jasmine)\.)?(?:anything\(\)|any\([\w.]*\))$|^(?:[\w.]+\.)?ANY$|^(?:sinon\.)?match\.any$/
const anyPattern = /^\^?(?:\(\?:\)|(?:\.|\\[Sw]|\[\\s\\S\]|\[\\S\\s\])[*+]?\??)+\$?$/

/** Whether an expected value or pattern accepts nearly everything, such as `/.+/` or `expect.anything()`. */
export function isWildcard(source: string) {
  if (matchAnything.test(source)) return true
  const pattern = content(source)
  // Plain strings are patterns only if they look like one: "." is just a dot.
  return pattern !== undefined && anyPattern.test(pattern) && (!/^["'`]/.test(source) || /[*+]/.test(pattern))
}
