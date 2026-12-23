// Keep agent network activity out of breadcrumbs, error reports and replay.
export function isAgentUrl(url: unknown) {
  return typeof url === 'string' && /\/agent(?:[/?#]|$)/i.test(url);
}

export function filterAgentRequest<T extends { name: string }>(request: T) {
  return isAgentUrl(request.name) ? null : request;
}

export function filterAgentBreadcrumb<
  T extends { data?: Record<string, unknown> },
>(breadcrumb: T, hint?: { event?: unknown }) {
  // DOM breadcrumbs can contain title and aria-label, including daily levels.
  if (typeof Event !== 'undefined' && hint?.event instanceof Event) {
    const target = hint.event.target;
    if (
      typeof Element !== 'undefined' &&
      target instanceof Element &&
      target.closest('[data-sentry-block]')
    )
      return null;
  }
  const url = breadcrumb.data?.url;
  if (isAgentUrl(url)) return null;
  if (typeof url === 'string' && /\/telegram\/link\/?(?:[?#]|$)/.test(url))
    return null;
  return breadcrumb;
}
