// Dawn Publish v1: default-deny publishing. Cloudflare Pages uploads this whole repo, so a path that is
// not on the allowlist answers 404 here. The allowlist is `exclude` in _routes.json: Pages serves those
// paths directly, every other path runs this function. New site file: add it there, or run `sync`.
// Shared, do not edit: https://dawnstudio.app/lib/dawn-publish/v1/dawn-publish.mjs
import routes from '../_routes.json';
import config from '../dawn-publish.json';

const hit = (rules, path) => rules.some((r) => (r.endsWith('*') ? path.startsWith(r.slice(0, -1)) : path === r));

/** True for a published path, or a spelling Pages redirects to one: /apps.html, /apps/, /index.html, /play. */
export function isPublic(path) {
  const clean = path.replace(/\.html$/, '').replace(/\/index$/, '/');
  return [path, clean, clean.replace(/\/$/, '') || '/', clean + '/'].some((p) => hit(routes.exclude, p));
}

export async function publish({ request, env, next }) {
  const url = new URL(request.url);
  if (isPublic(url.pathname) || hit(config.functions, url.pathname)) return next();
  // The site's own not-found page, whatever file sits at the asked-for path.
  const page = await env.ASSETS.fetch(new URL('/404', url));
  return new Response(request.method === 'HEAD' ? null : page.body, {
    status: 404,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' },
  });
}

export const onRequest = publish;
