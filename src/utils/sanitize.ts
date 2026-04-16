import xss from 'xss'

/** Strip HTML tags from free-text fields before persistence. */
export function sanitizeString(val: string): string {
  return xss(val, {
    whiteList: {},
    stripIgnoreTag: true,
    stripIgnoreTagBody: ['script', 'style'],
  }).trim()
}
