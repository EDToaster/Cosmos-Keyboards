export function trackPageView(_referrer?: string) {
  return Promise.resolve(true)
}

export function trackEvent(_event: string, _keys: Record<string, string | number>) {
  return Promise.resolve(true)
}

export async function sendError(_error: Error, _area = 'cosmos') {
  return true
}
