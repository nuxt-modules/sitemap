import { createResolver } from '@nuxt/kit'
import { $fetch, setup } from '@nuxt/test-utils'
import { describe, expect, it } from 'vitest'

const { resolve } = createResolver(import.meta.url)

await setup({
  rootDir: resolve('../../fixtures/source-failure-cache'),
  nuxtConfig: {
    sitemap: { experimentalStreaming: true },
  },
})

// Streaming caches the render plan (sitemap:render-plan) instead of the XML.
// The source is down for the first requests, then recovers. A build with failed sources must not
// be cached, or the sitemap stays without those URLs for the whole cache window.
describe('source failure is not cached (streaming)', () => {
  it('rebuilds the sitemap and index once the source recovers', async () => {
    expect(await $fetch<string>('/__sitemap__/pages.xml')).not.toContain('/posts/1')
    expect(await $fetch<string>('/sitemap_index.xml')).not.toContain('posts-0.xml')

    await $fetch('/api/posts-up')

    expect(await $fetch<string>('/__sitemap__/pages.xml')).toContain('<loc>https://nuxtseo.com/posts/1</loc>')
    const index = await $fetch<string>('/sitemap_index.xml')
    expect(index).toContain('<loc>https://nuxtseo.com/__sitemap__/posts-0.xml</loc>')
    expect(index).toContain('<loc>https://nuxtseo.com/__sitemap__/posts-1.xml</loc>')
  }, 30000)
})
