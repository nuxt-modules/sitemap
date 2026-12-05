import { defineEventHandler } from 'h3'

export default defineEventHandler(() => {
  globalThis.__postsSourceDown = false
  return { ok: true }
})
