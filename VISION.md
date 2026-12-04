# Vision

Nuxt Sitemap generates standards-compliant XML sitemaps for Nuxt applications with zero-config defaults and clean Nuxt I18n and Nuxt Content integration.

Keep generated XML strictly valid against sitemaps.org and Google sitemap extensions (images, videos, news, hreflang).
Keep runtime routes fast, cacheable via SWR and route rules, and compatible with Node and edge Nitro presets.

## What belongs

- Standards-compliant single and multi-sitemap generation, `lastmod`, and URL discovery.
- Reliable integration with Nuxt I18n, Nuxt Content, route rules, and Nitro prerendering.
- Faster XML serialization, lower memory usage, and smaller runtime bundles.
- Clear diagnostics in Nuxt DevTools and the XML stylesheet.

## What to reject

- Output that violates sitemaps.org XML or hreflang specifications.
- Heavy runtime dependencies or slow per-request work that bypasses caching.
- Breaking changes to Nuxt I18n or Nuxt Content route discovery without explicit migration.
- General web crawling, robots.txt policy, or schema.org generation that belong in sibling Nuxt SEO modules.
