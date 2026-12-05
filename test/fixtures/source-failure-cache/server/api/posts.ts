import { createError, defineEventHandler } from 'h3'

declare global {
  // eslint-disable-next-line vars-on-top, no-var
  var __postsSourceDown: boolean
}

globalThis.__postsSourceDown ??= true

export default defineEventHandler(() => {
  if (globalThis.__postsSourceDown)
    throw createError({ status: 503, statusText: 'Service Unavailable' })
  return [
    { loc: '/posts/1' },
    { loc: '/posts/2' },
  ]
})
