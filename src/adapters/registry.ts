import { extname } from 'node:path'
import { javascript } from './javascript.js'
import { python } from './python.js'

export function defaultAdapters() {
  return [javascript, python]
}

export function adapterForPath(path: string) {
  const extension = extname(path).toLowerCase()
  return defaultAdapters().find(adapter => adapter.extensions.includes(extension))
}
