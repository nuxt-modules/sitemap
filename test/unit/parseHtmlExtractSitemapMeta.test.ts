import { describe, expect, it, vi } from 'vitest'
import { formatCanonicalMismatchSummary, resolvePrerenderCanonicalTarget } from '../../src/prerender'
import { parseHtmlExtractSitemapMeta } from '../../src/utils/parseHtmlExtractSitemapMeta'

describe('parseHtmlExtractSitemapMeta', () => {
  it('lastmod', async () => {
    // test article meta
    const output = parseHtmlExtractSitemapMeta(`
    <head>
      <meta property="article:published_time" content="2021-04-01T00:00:00Z">
      <meta property="article:modified_time" content="2021-04-02T00:00:00Z">
    </head>
`)
    expect(output).toMatchInlineSnapshot(`
      {
        "lastmod": "2021-04-02T00:00:00Z",
      }
    `)
    // test article meta
    const output2 = parseHtmlExtractSitemapMeta(`
    <head>
      <meta content="2021-04-01T00:00:00Z" property="article:published_time"/>
      <meta content="2021-04-02T00:00:00Z" property="article:modified_time"/>
    </head>
`)
    expect(output2).toMatchInlineSnapshot(`
      {
        "lastmod": "2021-04-02T00:00:00Z",
      }
    `)
  })

  it('extracts images from HTML', async () => {
    const mainTag = '<main>'
    const mainClosingTag = '</main>'
    const discoverableImageHTML = `
      <img
        src="https://res.cloudinary.com/dl6o1xpyq/image/upload/f_jpg,q_auto:best,dpr_auto,w_240,h_240/images/harlan-wilton"
        alt="Harlan Wilton"
      />
    `
    const excludeImageDataHTML = `
      <img
        src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA..."
      />
    `

    const excludeImageBlobHTML = `
      <img
        src="blob:http://example.com/12345678-1234-5678-1234-567812345678"
      />
    `
    const excludeImageFileHTML = `
      <img
        src="file:///C:/path/to/image.jpg"
      />
    `

    // Test case 1 - Single discoverable image
    const html1 = `${mainTag}${discoverableImageHTML}${mainClosingTag}`
    const testcase1 = parseHtmlExtractSitemapMeta(html1)

    expect(testcase1).toMatchInlineSnapshot(`
      {
        "images": [
          {
            "loc": "https://res.cloudinary.com/dl6o1xpyq/image/upload/f_jpg,q_auto:best,dpr_auto,w_240,h_240/images/harlan-wilton",
          },
        ],
      }
    `)

    // Test case 2 - Single discoverable image with excluded image values
    const html2 = `${mainTag}${discoverableImageHTML}${excludeImageDataHTML}${excludeImageBlobHTML}${excludeImageFileHTML}${mainClosingTag}`
    const testcase2 = parseHtmlExtractSitemapMeta(html2)

    expect(testcase2).toMatchInlineSnapshot(`
      {
        "images": [
          {
            "loc": "https://res.cloudinary.com/dl6o1xpyq/image/upload/f_jpg,q_auto:best,dpr_auto,w_240,h_240/images/harlan-wilton",
          },
        ],
      }
    `)

    const html3 = `<div id="__nuxt"><div><main><div class="document-driven-page"><!--[--><div><h1 id="index"><!--[-->index<!--]--></h1><ul><!--[--><li><!--[--><a href="/bar" class=""><!--[-->/bar<!--]--></a><!--]--></li><li><!--[--><a href="/foo" class=""><!--[-->/foo<!--]--></a><!--]--></li><!--]--></ul><img onerror="this.setAttribute(&#39;data-error&#39;, 1)" alt="Test image" data-nuxt-img srcset="/_ipx/_/logo.svg 1x, /_ipx/_/logo.svg 2x" src="/_ipx/_/logo.svg" class="test"><p><!--[--><a href="/sitemap.xml" class=""><!--[-->/sitemap.xml<!--]--></a><!--]--></p></div><!--]--></div></main></div></div><div id="teleports"></div>`
    const testcase3 = parseHtmlExtractSitemapMeta(html3)
    expect(testcase3).toMatchInlineSnapshot(`
      {
        "images": [
          {
            "loc": "/_ipx/_/logo.svg",
          },
        ],
      }
    `)
  })

  it('decodes HTML entities in image URLs', async () => {
    const output = parseHtmlExtractSitemapMeta(`
      <main>
        <img src="/_vercel/image?url=%2Fimg%2Fportrait.webp&amp;w=768&amp;q=80" width="768" height="768" alt="portrait">
      </main>
    `, {
      images: true,
      resolveUrl(s) {
        return s.startsWith('/') ? `https://example.com${s}` : s
      },
    })

    expect(output).toMatchInlineSnapshot(`
      {
        "images": [
          {
            "loc": "https://example.com/_vercel/image?url=%2Fimg%2Fportrait.webp&w=768&q=80",
          },
        ],
      }
    `)
  })

  it('ignores images opted out with data-sitemap-ignore', () => {
    const output = parseHtmlExtractSitemapMeta(`
      <main>
        <img src="/keep.jpg" alt="Keep" />
        <img src="/keep-explicit-false.jpg" alt="Keep explicit false" data-sitemap-ignore="false" />
        <img src="/ignore-bool.jpg" alt="Ignore bool" data-sitemap-ignore />
        <img src="/ignore-empty.jpg" alt="Ignore empty" data-sitemap-ignore="" />
        <img src="/ignore-true.jpg" alt="Ignore true" data-sitemap-ignore="true" />
        <div data-sitemap-ignore>
          <img src="/ignore-ancestor.jpg" alt="Ignore ancestor" />
        </div>
      </main>
    `)

    expect(output?.images).toEqual([
      { loc: '/keep.jpg' },
      { loc: '/keep-explicit-false.jpg' },
    ])
  })

  it('ignores decorative and aria-hidden images', () => {
    const output = parseHtmlExtractSitemapMeta(`
      <main>
        <img src="/meaningful.jpg" alt="Meaningful image" />
        <img src="/no-alt.jpg" />
        <img src="/aria-visible.jpg" alt="Visible" aria-hidden="false" />
        <img src="/decorative-empty-alt.jpg" alt="" />
        <img src="/decorative-whitespace-alt.jpg" alt="   " />
        <img src="/decorative-bool-alt.jpg" alt />
        <img src="/role-presentation.jpg" alt="Avatar" role="presentation" />
        <img src="/role-none.jpg" alt="Avatar" role="none" />
        <img src="/aria-hidden.jpg" alt="Hidden" aria-hidden="true" />
        <div aria-hidden="true">
          <img src="/aria-hidden-ancestor.jpg" alt="Hidden child" />
        </div>
      </main>
    `)

    expect(output?.images).toEqual([
      { loc: '/meaningful.jpg' },
      { loc: '/no-alt.jpg' },
      { loc: '/aria-visible.jpg' },
    ])
  })

  it('video: ignores invalid markup', async () => {
    const mainTag = '<main>'
    const mainClosingTag = '</main>'
    const discoverableVideoSrcHTML = `
      <video
        controls
        src="https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"
        width="620"
      >
        Sorry, your browser doesn't support embedded videos, but don't worry, you
        can
        <a href="https://archive.org/details/BigBuckBunny_124">download it</a>
        and watch it with your favorite video player!
      </video>
    `

    // Test case 1 - Single discoverable video src element
    const html1 = `${mainTag}${discoverableVideoSrcHTML}${mainClosingTag}`
    const testcase1 = parseHtmlExtractSitemapMeta(html1)

    expect(testcase1).toMatchInlineSnapshot(`{}`)
  })

  it('video: simple valid markup', async () => {
    const mainTag = '<main>'
    const mainClosingTag = '</main>'

    const discoverableVideoWithPosterSrcHTML = `
      <video
        controls
        src="https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"
        poster="https://archive.org/download/BigBuckBunny_124/__ia_thumb.jpg"
        width="620"
        data-title="Big Buck Bunny"
        data-description="Big Buck Bunny in DivX 720p."
      >
        Sorry, your browser doesn't support embedded videos, but don't worry, you
        can
        <a href="https://archive.org/details/BigBuckBunny_124">download it</a>
        and watch it with your favorite video player!
      </video>
    `
    // Test case 2 - Single discoverable video src element with poster
    const html2 = `${mainTag}${discoverableVideoWithPosterSrcHTML}${mainClosingTag}`
    const testcase2 = parseHtmlExtractSitemapMeta(html2)

    expect(testcase2).toMatchInlineSnapshot(`
      {
        "videos": [
          {
            "content_loc": "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4",
            "description": "Big Buck Bunny in DivX 720p.",
            "thumbnail_loc": "https://archive.org/download/BigBuckBunny_124/__ia_thumb.jpg",
            "title": "Big Buck Bunny",
          },
        ],
      }
    `)
  })

  it('extracts videos from HTML #3', async () => {
    const mainTag = '<main>'
    const mainClosingTag = '</main>'

    const discoverableVideoSourcesHTML = `
      <video
        controls
        width="620"
      >
        <source
          src="https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda_512kb.mp4"
          type="video/mp4"
        />
        <source
          src="https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda.avi"
          type="video/x-msvideo"
        />
        Sorry, your browser doesn't support embedded videos, but don't worry, you
        can
        <a href="https://archive.org/details/DuckAndCover_185">download it</a>
        and watch it with your favorite video player!
      </video>
    `

    // Test case 3 - Multiple discoverable video sources
    const html3 = `${mainTag}${discoverableVideoSourcesHTML}${mainClosingTag}`
    const testcase3 = parseHtmlExtractSitemapMeta(html3)

    expect(testcase3).toMatchInlineSnapshot(`{}`)
  })

  it('extracts videos from HTML #4', async () => {
    const mainTag = '<main>'
    const mainClosingTag = '</main>'

    const discoverableVideoSourcesWithPosterHTML = `
      <video
        controls
        poster="https://archive.org/download/DuckAndCover_185/__ia_thumb.jpg"
        width="620"
        data-title="Duck and Cover"
        data-description="This film, a combination of animated cartoon and live action, shows young children what to do in case of an atomic attack."
      >
        <source
          src="https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda_512kb.mp4"
          type="video/mp4"
        />
        <source
          src="https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda.avi"
          type="video/x-msvideo"
        />
        Sorry, your browser doesn't support embedded videos, but don't worry, you
        can
        <a href="https://archive.org/details/DuckAndCover_185">download it</a>
        and watch it with your favorite video player!
      </video>
    `

    // Test case 4 - Multiple discoverable video sources
    const html4 = `${mainTag}${discoverableVideoSourcesWithPosterHTML}${mainClosingTag}`
    const testcase4 = parseHtmlExtractSitemapMeta(html4)

    expect(testcase4).toMatchInlineSnapshot(`
      {
        "videos": [
          {
            "content_loc": "https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda_512kb.mp4",
            "description": "This film, a combination of animated cartoon and live action, shows young children what to do in case of an atomic attack.",
            "thumbnail_loc": "https://archive.org/download/DuckAndCover_185/__ia_thumb.jpg",
            "title": "Duck and Cover",
          },
          {
            "content_loc": "https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda.avi",
            "description": "This film, a combination of animated cartoon and live action, shows young children what to do in case of an atomic attack.",
            "thumbnail_loc": "https://archive.org/download/DuckAndCover_185/__ia_thumb.jpg",
            "title": "Duck and Cover",
          },
        ],
      }
    `)
  })

  it('extracts videos from HTML #5', async () => {
    const mainTag = '<main>'
    const mainClosingTag = '</main>'

    const discoverableVideoWithPosterSrcHTML = `
      <video
        controls
        src="https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"
        poster="https://archive.org/download/BigBuckBunny_124/__ia_thumb.jpg"
        width="620"
        data-title="Big Buck Bunny"
        data-description="Big Buck Bunny in DivX 720p."
      >
        Sorry, your browser doesn't support embedded videos, but don't worry, you
        can
        <a href="https://archive.org/details/BigBuckBunny_124">download it</a>
        and watch it with your favorite video player!
      </video>
    `
    const discoverableVideoSourcesWithPosterHTML = `
      <video
        controls
        poster="https://archive.org/download/DuckAndCover_185/__ia_thumb.jpg"
        width="620"
        data-title="Duck and Cover"
        data-description="This film, a combination of animated cartoon and live action, shows young children what to do in case of an atomic attack."
      >
        <source
          src="https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda_512kb.mp4"
          type="video/mp4"
        />
        <source
          src="https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda.avi"
          type="video/x-msvideo"
        />
        Sorry, your browser doesn't support embedded videos, but don't worry, you
        can
        <a href="https://archive.org/details/DuckAndCover_185">download it</a>
        and watch it with your favorite video player!
      </video>
    `

    // Test case 4 - Mixture of single video src and multiple discoverable video sources
    const html5 = `${mainTag}${discoverableVideoWithPosterSrcHTML}${discoverableVideoSourcesWithPosterHTML}${mainClosingTag}`
    const testcase5 = parseHtmlExtractSitemapMeta(html5)

    expect(testcase5).toMatchInlineSnapshot(`
      {
        "videos": [
          {
            "content_loc": "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4",
            "description": "Big Buck Bunny in DivX 720p.",
            "thumbnail_loc": "https://archive.org/download/BigBuckBunny_124/__ia_thumb.jpg",
            "title": "Big Buck Bunny",
          },
          {
            "content_loc": "https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda_512kb.mp4",
            "description": "This film, a combination of animated cartoon and live action, shows young children what to do in case of an atomic attack.",
            "thumbnail_loc": "https://archive.org/download/DuckAndCover_185/__ia_thumb.jpg",
            "title": "Duck and Cover",
          },
          {
            "content_loc": "https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda.avi",
            "description": "This film, a combination of animated cartoon and live action, shows young children what to do in case of an atomic attack.",
            "thumbnail_loc": "https://archive.org/download/DuckAndCover_185/__ia_thumb.jpg",
            "title": "Duck and Cover",
          },
        ],
      }
    `)
  })
  it('extracts relative poster as absolute', async () => {
    const testcase5 = parseHtmlExtractSitemapMeta(`
<main>
      <video
        controls
        src="https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4"
        poster="/poster.jpg"
        width="620"
        data-title="Big Buck Bunny"
        data-description="Big Buck Bunny in DivX 720p."
      >
              <source
          src="https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda_512kb.mp4"
          type="video/mp4"
        />
        </video>
        </main>
       `, {
      videos: true,
      resolveUrl(s) {
        return s.startsWith('/') ? `https://example.com${s}` : s
      },
    })
    expect(testcase5).toMatchInlineSnapshot(`
      {
        "videos": [
          {
            "content_loc": "https://archive.org/download/DuckAndCover_185/CivilDefenseFilm-DuckAndCoverColdWarNuclearPropaganda_512kb.mp4",
            "description": "Big Buck Bunny in DivX 720p.",
            "thumbnail_loc": "https://example.com/poster.jpg",
            "title": "Big Buck Bunny",
          },
        ],
      }
    `)
  })

  it('blocks pages with noindex meta tag', async () => {
    const noindex = parseHtmlExtractSitemapMeta(`
      <head>
        <meta name="robots" content="noindex">
      </head>
    `)
    expect(noindex).toBe(null)

    const noindexFollow = parseHtmlExtractSitemapMeta(`
      <head>
        <meta name="robots" content="noindex, follow">
      </head>
    `)
    expect(noindexFollow).toBe(null)

    const none = parseHtmlExtractSitemapMeta(`
      <head>
        <meta name="robots" content="none">
      </head>
    `)
    expect(none).toBe(null)
  })

  it.each([
    ['googlebot', 'noindex', true],
    ['googlebot', 'noindex, follow', true],
    ['googlebot', 'NOINDEX, nofollow', true],
    ['googlebot', 'none', true],
    ['Googlebot', 'noindex', true],
    ['googlebot', 'index, follow', false],
    ['googlebot', 'nosnippet', false],
    ['robots', 'max-image-preview:none', false],
  ])('meta name="%s" content="%s" blocked=%s', (name, content, blocked) => {
    const result = parseHtmlExtractSitemapMeta(`<head><meta name="${name}" content="${content}"></head>`)
    if (blocked)
      expect(result).toBe(null)
    else
      expect(result).not.toBe(null)
  })

  describe('canonical parity', () => {
    const resolveUrl = (s: string) => s.startsWith('/') ? `https://example.com${s}` : s

    it.each([
      {
        label: 'self-referencing absolute canonical',
        href: 'https://example.com/about',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'self-referencing relative canonical',
        href: '/about',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'self-referencing protocol-relative canonical',
        href: '//example.com/about',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'self-referencing canonical with uppercase host and scheme',
        href: 'HTTPS://EXAMPLE.COM/about',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'self-referencing canonical with hash fragment',
        href: 'https://example.com/about#team',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'root canonical without trailing slash vs root route',
        href: 'https://example.com',
        options: { route: '/', canonicalUrl: 'https://example.com/', resolveUrl },
      },
      {
        label: 'trailing slash normalized when trailingSlash is true',
        href: 'https://example.com/about/',
        options: { route: '/about', canonicalUrl: 'https://example.com/about/', trailingSlash: true, resolveUrl },
      },
      {
        label: 'trailing slash normalized when trailingSlash is false',
        href: 'https://example.com/about/',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', trailingSlash: false, resolveUrl },
      },
      {
        label: 'relative route option without site origin matches absolute canonical with same path',
        href: 'https://example.com/about',
        options: { route: '/about' },
      },
      {
        label: 'route resolved via resolveUrl matches self canonical',
        href: 'https://example.com/about',
        options: { route: '/about', resolveUrl },
      },
      {
        label: 'canonical with baseURL matches expected canonicalUrl',
        href: '/base/about',
        options: { route: '/about', canonicalUrl: 'https://example.com/base/about', resolveUrl },
      },
    ])('keeps page for $label', ({ href, options }) => {
      const output = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="${href}">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, { lastmod: true, ...options })
      expect(output).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it.each([
      {
        label: 'different path (absolute)',
        href: 'https://example.com/other',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'different path (relative)',
        href: '/other',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'different host',
        href: 'https://other.example/about',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'different protocol',
        href: 'http://example.com/about',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'query-param canonical on clean route',
        href: 'https://example.com/about?page=2',
        options: { route: '/about', canonicalUrl: 'https://example.com/about', resolveUrl },
      },
      {
        label: 'relative query-param canonical',
        href: '?sort=popular',
        options: { route: '/products', canonicalUrl: 'https://example.com/products', resolveUrl },
      },
      {
        label: 'different path with route-only option (no origin)',
        href: 'https://example.com/other',
        options: { route: '/about' },
      },
      {
        label: 'different host when route resolved via resolveUrl',
        href: 'https://other.example/about',
        options: { route: '/about', resolveUrl },
      },
    ])('excludes page for $label', ({ href, options }) => {
      const output = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="${href}">
        </head>
      `, options)
      expect(output).toBe(null)
    })

    it('does not exclude canonical mismatch when neither route nor canonicalUrl is provided', () => {
      const output = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://other.example/somewhere-else">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `)
      expect(output).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it('keeps page without a canonical link when route is provided', () => {
      const output = parseHtmlExtractSitemapMeta(`
        <head>
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, { lastmod: true, route: '/about', canonicalUrl: 'https://example.com/about' })
      expect(output).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it('compares paths without pinning primary site origin when canonicalUrl is relative even with resolveUrl', () => {
      const output = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://german-brand.de/about">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: '/about',
        resolveUrl: s => s.startsWith('/') ? `https://english-brand.com${s}` : s,
      })
      expect(output).toEqual({ lastmod: '2024-01-01T00:00:00Z' })

      const mismatched = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://german-brand.de/other">
        </head>
      `, {
        route: '/about',
        canonicalUrl: '/about',
        resolveUrl: s => s.startsWith('/') ? `https://english-brand.com${s}` : s,
      })
      expect(mismatched).toBe(null)
    })

    it('resolves multiDomainLocales prerender routes against configured domain origins', () => {
      const target = resolvePrerenderCanonicalTarget(
        { route: '/about' },
        {
          siteUrl: 'https://english-brand.com',
          baseURL: '/',
          autoI18n: {
            multiDomainLocales: true,
            defaultLocale: 'en',
            strategy: 'prefix_except_default',
            locales: [
              { code: 'en', domains: ['english-brand.com', 'german-brand.de'], _hreflang: 'en', _sitemap: 'en' },
              { code: 'de', domains: ['english-brand.com', 'german-brand.de'], _hreflang: 'de', _sitemap: 'de' },
            ],
          },
        },
      )
      expect(target).toEqual({
        canonicalUrl: '/about',
        allowedOrigins: ['https://english-brand.com', 'https://german-brand.de'],
      })

      const kept = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://german-brand.de/about">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/about',
        ...target,
        resolveUrl: s => s.startsWith('/') ? `https://english-brand.com${s}` : s,
      })
      expect(kept).toEqual({ lastmod: '2024-01-01T00:00:00Z' })

      const excludedPath = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://german-brand.de/other">
        </head>
      `, {
        route: '/about',
        ...target,
        resolveUrl: s => s.startsWith('/') ? `https://english-brand.com${s}` : s,
      })
      expect(excludedPath).toBe(null)

      const excludedExternalHost = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://external.example/about">
        </head>
      `, {
        route: '/about',
        ...target,
        resolveUrl: s => s.startsWith('/') ? `https://english-brand.com${s}` : s,
      })
      expect(excludedExternalHost).toBe(null)
    })

    it('resolves differentDomains locale origin for prerender canonical checks', () => {
      const target = resolvePrerenderCanonicalTarget(
        { route: '/fr/a-propos' },
        {
          siteUrl: 'https://nuxtseo.com',
          baseURL: '/',
          localeCodes: new Set(['en', 'fr']),
          autoI18n: {
            differentDomains: true,
            defaultLocale: 'en',
            strategy: 'prefix',
            locales: [
              { code: 'en', domain: 'nuxtseo.com', _hreflang: 'en-US', _sitemap: 'en-US' },
              { code: 'fr', domain: 'fr.nuxtseo.com', _hreflang: 'fr-FR', _sitemap: 'fr-FR' },
            ],
          },
        },
      )
      expect(target).toEqual({ canonicalUrl: 'https://fr.nuxtseo.com/fr/a-propos' })
    })

    it('resolves relative canonical URLs against the document base element', () => {
      const mismatched = parseHtmlExtractSitemapMeta(`
        <head>
          <base href="/">
          <link rel="canonical" href="about">
        </head>
      `, {
        route: '/docs/about',
        canonicalUrl: 'https://example.com/docs/about',
      })
      expect(mismatched).toBe(null)

      const matched = parseHtmlExtractSitemapMeta(`
        <head>
          <base href="/docs/">
          <link rel="canonical" href="about">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/docs/about',
        canonicalUrl: 'https://example.com/docs/about',
      })
      expect(matched).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it('rejects explicit canonical.invalid host against allowedOrigins', () => {
      const output = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://canonical.invalid/about">
        </head>
      `, {
        route: '/about',
        canonicalUrl: '/about',
        allowedOrigins: ['https://english-brand.com', 'https://german-brand.de'],
      })
      expect(output).toBe(null)
    })

    it('accepts protocol-relative canonicals matching HTTP allowedOrigins', () => {
      const kept = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="//example.com/about">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: '/about',
        allowedOrigins: ['http://example.com'],
      })
      expect(kept).toEqual({ lastmod: '2024-01-01T00:00:00Z' })

      const wrongScheme = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://example.com/about">
        </head>
      `, {
        route: '/about',
        canonicalUrl: '/about',
        allowedOrigins: ['http://example.com'],
      })
      expect(wrongScheme).toBe(null)
    })

    it('respects an empty first base href instead of falling through to a later base', () => {
      const mismatched = parseHtmlExtractSitemapMeta(`
        <head>
          <base href="">
          <base href="/">
          <link rel="canonical" href="docs/about">
        </head>
      `, {
        route: '/docs/about',
        canonicalUrl: 'https://example.com/docs/about',
      })
      expect(mismatched).toBe(null)
    })

    it('rejects backslash authority bypass against allowedOrigins', () => {
      const output = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="/\\external.example/about">
        </head>
      `, {
        route: '/about',
        canonicalUrl: '/about',
        allowedOrigins: ['https://english-brand.com', 'https://german-brand.de'],
      })
      expect(output).toBe(null)
    })

    it('resolves relative canonical against raw route before trailingSlash normalization', () => {
      const kept = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="about/">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/docs/about',
        canonicalUrl: 'https://example.com/docs/about/',
        trailingSlash: true,
      })
      expect(kept).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it('normalizes query parameter order before comparing canonical URLs', () => {
      const kept = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://example.com/search?b=2&amp;a=1">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/search?a=1&b=2',
        canonicalUrl: 'https://example.com/search?a=1&b=2',
      })
      expect(kept).toEqual({ lastmod: '2024-01-01T00:00:00Z' })

      const mismatched = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://example.com/search?a=1&amp;b=3">
        </head>
      `, {
        route: '/search?a=1&b=2',
        canonicalUrl: 'https://example.com/search?a=1&b=2',
      })
      expect(mismatched).toBe(null)
    })

    it.each([
      'http://localhost:3000/about',
      'http://127.0.0.1:3000/about',
      'http://[::1]:3000/about',
    ])('does not reject production canonical solely for origin when expected URL is %s', (localExpected) => {
      const kept = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://example.com/about">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: localExpected,
      })
      expect(kept).toEqual({ lastmod: '2024-01-01T00:00:00Z' })

      const excludedPath = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://example.com/other">
        </head>
      `, {
        route: '/about',
        canonicalUrl: localExpected,
      })
      expect(excludedPath).toBe(null)
    })

    it('drops unreliable preview or localhost site.url origins in resolvePrerenderCanonicalTarget', () => {
      expect(resolvePrerenderCanonicalTarget(
        { route: '/about' },
        { siteUrl: 'https://my-preview.vercel.app', siteUrlContext: 'vendorEnv', baseURL: '/' },
      )).toEqual({ canonicalUrl: '/about' })

      expect(resolvePrerenderCanonicalTarget(
        { route: '/about' },
        { siteUrl: 'http://localhost:3000', siteUrlContext: 'nuxt-site-config:init', baseURL: '/' },
      )).toEqual({ canonicalUrl: '/about' })

      expect(resolvePrerenderCanonicalTarget(
        { route: '/about' },
        { siteUrl: 'https://example.com', siteUrlContext: 'nuxt-site-config:init', baseURL: '/' },
      )).toEqual({ canonicalUrl: 'https://example.com/about' })
    })

    it('honors relative route._sitemap.loc in resolvePrerenderCanonicalTarget', () => {
      expect(resolvePrerenderCanonicalTarget(
        { route: '/old-slug', _sitemap: { loc: '/new-slug' } },
        { siteUrl: 'https://example.com', siteUrlContext: 'nuxt-site-config:init', baseURL: '/' },
      )).toEqual({ canonicalUrl: 'https://example.com/new-slug' })
    })

    it('invokes onCanonicalMismatch only for canonical mismatches and formats a concise summary', () => {
      const onCanonicalMismatch = vi.fn()
      const canonicalExcluded = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="https://example.com/other">
        </head>
      `, {
        route: '/about',
        canonicalUrl: 'https://example.com/about',
        onCanonicalMismatch,
      })
      expect(canonicalExcluded).toBe(null)
      expect(onCanonicalMismatch).toHaveBeenCalledTimes(1)
      expect(onCanonicalMismatch).toHaveBeenCalledWith({
        canonicalHref: 'https://example.com/other',
        expectedUrl: 'https://example.com/about',
      })

      const onNoindex = vi.fn()
      const noindexExcluded = parseHtmlExtractSitemapMeta(`
        <head>
          <meta name="robots" content="noindex">
          <link rel="canonical" href="https://example.com/other">
        </head>
      `, {
        route: '/about',
        canonicalUrl: 'https://example.com/about',
        onCanonicalMismatch: onNoindex,
      })
      expect(noindexExcluded).toBe(null)
      expect(onNoindex).not.toHaveBeenCalled()

      const summary = formatCanonicalMismatchSummary([
        { route: '/a', canonical: 'https://example.com/x' },
        { route: '/b', canonical: 'https://example.com/y' },
        { route: '/c', canonical: 'https://example.com/z' },
        { route: '/d', canonical: 'https://example.com/w' },
      ])
      expect(summary).toContain('4 prerendered routes')
      expect(summary).toContain('`/a` -> `https://example.com/x`')
      expect(summary).toContain('(+1 more)')
    })

    it('accepts protocol-relative canonical with explicit default port matching allowedOrigins', () => {
      const httpsDefaultPort = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="//example.com:443/about">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: '/about',
        allowedOrigins: ['https://example.com'],
      })
      expect(httpsDefaultPort).toEqual({ lastmod: '2024-01-01T00:00:00Z' })

      const httpDefaultPort = parseHtmlExtractSitemapMeta(`
        <head>
          <link rel="canonical" href="//example.com:80/about">
          <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        </head>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: '/about',
        allowedOrigins: ['http://example.com'],
      })
      expect(httpDefaultPort).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it('ignores nested head elements inside body wrappers or a second head element', () => {
      const nestedHead = parseHtmlExtractSitemapMeta(`
        <div>
          <head>
            <link rel="canonical" href="https://example.com/other">
          </head>
        </div>
        <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: 'https://example.com/about',
      })
      expect(nestedHead).toEqual({ lastmod: '2024-01-01T00:00:00Z' })

      const secondHead = parseHtmlExtractSitemapMeta(`
        <html>
          <head>
            <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
          </head>
          <head>
            <link rel="canonical" href="https://example.com/other">
          </head>
        </html>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: 'https://example.com/about',
      })
      expect(secondHead).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it('ignores top-level canonical links after implicit body content starts', () => {
      const kept = parseHtmlExtractSitemapMeta(`
        <title>About</title>
        <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
        <main>About</main>
        <link rel="canonical" href="/other">
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: 'https://example.com/about',
      })
      expect(kept).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it('ignores canonical links outside head when body tag is omitted', () => {
      const omittedBody = parseHtmlExtractSitemapMeta(`
        <html>
          <head>
            <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
          </head>
          <main>
            <link rel="canonical" href="https://example.com/other">
          </main>
        </html>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: 'https://example.com/about',
      })
      expect(omittedBody).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })

    it('ignores canonical and base links inside body or inert template elements', () => {
      const bodyCanonical = parseHtmlExtractSitemapMeta(`
        <html>
          <head>
            <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
          </head>
          <body>
            <link rel="canonical" href="https://example.com/other">
          </body>
        </html>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: 'https://example.com/about',
      })
      expect(bodyCanonical).toEqual({ lastmod: '2024-01-01T00:00:00Z' })

      const templateCanonical = parseHtmlExtractSitemapMeta(`
        <html>
          <head>
            <template><link rel="canonical" href="https://example.com/other"></template>
            <meta property="article:modified_time" content="2024-01-01T00:00:00Z">
          </head>
          <body></body>
        </html>
      `, {
        lastmod: true,
        route: '/about',
        canonicalUrl: 'https://example.com/about',
      })
      expect(templateCanonical).toEqual({ lastmod: '2024-01-01T00:00:00Z' })
    })
  })

  it('extracts alternatives from hreflang links', () => {
    const output = parseHtmlExtractSitemapMeta(`
    <head>
      <link rel="alternate" hreflang="de-DE" href="https://example.de/about">
      <link rel="alternate" hreflang="fr-FR" href="https://example.fr/about">
    </head>
    `, { alternatives: true })
    expect(output?.alternatives).toEqual([
      { hreflang: 'de-DE', href: '/about' },
      { hreflang: 'fr-FR', href: '/about' },
    ])
  })

  it('skips alternatives when alternatives option is false', () => {
    const output = parseHtmlExtractSitemapMeta(`
    <head>
      <link rel="alternate" hreflang="de-DE" href="https://example.de/about">
      <link rel="alternate" hreflang="fr-FR" href="https://example.fr/about">
    </head>
    `, { alternatives: false })
    expect(output?.alternatives).toBeUndefined()
  })
})
