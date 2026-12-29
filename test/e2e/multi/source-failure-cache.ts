import { $fetch, fetch } from '@nuxt/test-utils'
import { expect } from 'vitest'

// Neither Nitro nor downstream caches should keep a partial response while the source recovers.
export async function expectSourceFailureRecovery() {
  const pages = await fetch('/__sitemap__/pages.xml')
  const index = await fetch('/sitemap_index.xml')
  for (const response of [pages, index]) {
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.has('X-Sitemap-Cache-Duration')).toBe(false)
    expect(response.headers.has('X-Sitemap-Cache-Expires')).toBe(false)
    expect(response.headers.has('X-Sitemap-Cache-Remaining')).toBe(false)
  }
  expect(await pages.text()).not.toContain('/posts/1')
  expect(await index.text()).not.toContain('posts-0.xml')

  await $fetch('/api/posts-up')

  const recoveredPages = await fetch('/__sitemap__/pages.xml')
  const recoveredIndex = await fetch('/sitemap_index.xml')
  for (const response of [recoveredPages, recoveredIndex]) {
    expect(response.headers.get('cache-control')).toContain('public, max-age=600')
    expect(response.headers.get('X-Sitemap-Cache-Duration')).toBe('600s')
  }
  expect(await recoveredPages.text()).toContain('<loc>https://nuxtseo.com/posts/1</loc>')
  const xml = await recoveredIndex.text()
  expect(xml).toContain('<loc>https://nuxtseo.com/__sitemap__/posts-0.xml</loc>')
  expect(xml).toContain('<loc>https://nuxtseo.com/__sitemap__/posts-1.xml</loc>')
}
