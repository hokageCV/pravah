// Keep agent network activity out of breadcrumbs, error reports and replay.
export function isAgentUrl(url: unknown) {
  return typeof url === 'string' && /\/agent(?:[/?#]|$)/i.test(url);
}

export function filterAgentRequest<T extends { url: string }>(request: T) {
  return isAgentUrl(request.url) ? null : request;
}

export function filterAgentBreadcrumb<
  T extends { data?: Record<string, unknown> },
>(breadcrumb: T) {
  const url = breadcrumb.data?.url;
  if (isAgentUrl(url)) return null;
  if (typeof url === 'string' && /\/telegram\/link\/?(?:[?#]|$)/.test(url))
    return null;
  return breadcrumb;
}
