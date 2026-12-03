const releaseApi = 'https://api.github.com/repos/xinyang20/Uttervia/releases/latest'
const cacheKey = 'uttervia-latest-dmg-release'
const english = document.documentElement.lang.startsWith('en')

async function latestRelease() {
  const cached = sessionStorage.getItem(cacheKey)
  if (cached) return JSON.parse(cached)
  const response = await fetch(releaseApi, { headers: { Accept: 'application/vnd.github+json' } })
  if (!response.ok) return null
  const { tag_name, html_url, published_at, assets } = await response.json()
  const dmg = assets.find((asset) => asset.name === 'Uttervia.dmg')
  const release = { tag: tag_name, url: html_url, date: published_at, size: dmg?.size }
  sessionStorage.setItem(cacheKey, JSON.stringify(release))
  return release
}

latestRelease()
  .then((release) => {
    if (!release?.tag) return
    document.querySelector('[data-release-version]').textContent = release.tag
    document.querySelector('[data-release-link]').href = release.url
    if (release.date) {
      const date = new Intl.DateTimeFormat(english ? 'en-US' : 'zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(release.date))
      document.querySelector('[data-release-date]').textContent = english ? ', released ' + date : '，' + date + '发布'
    }
    document.querySelector('[data-release]').hidden = false
    if (release.size) {
      const size = (english ? 'about ' : '约 ') + Math.round(release.size / 1e6) + ' MB'
      for (const element of document.querySelectorAll('[data-dmg-size]')) element.textContent = size
    }
  })
  .catch(() => {})
