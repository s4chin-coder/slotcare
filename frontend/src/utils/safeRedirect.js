const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/ // eslint-disable-line no-control-regex

export function getSafeRelativePath(raw, fallback = '/') {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (trimmed.length === 0) return fallback
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback
  if (trimmed.includes('\\') || CONTROL_CHAR_REGEX.test(trimmed)) return fallback
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return fallback
  return trimmed
}

export function isSafeWaitlistLinkPath(raw) {
  const safe = getSafeRelativePath(raw, '')
  if (!safe) return false
  return safe === '/waitlist' || safe.startsWith('/waitlist?') || safe.startsWith('/waitlist/')
}
