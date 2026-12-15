// Cloudflare module Worker. Only read the first redirect, never fetch its target.
function readVideoId(location) {
  const url = new URL(location);
  if (url.protocol !== "https:" || url.port || url.username || url.password) {
    return null;
  }
  if (["www.iesdouyin.com", "iesdouyin.com"].includes(url.hostname)) {
    return url.pathname.match(/^\/share\/video\/(\d{15,22})\/?$/)?.[1];
  }
  if (["www.douyin.com", "douyin.com"].includes(url.hostname)) {
    return url.pathname.match(/^\/video\/(\d{15,22})\/?$/)?.[1];
  }
  return null;
}

async function lookup(code) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`https://v.douyin.com/${code}/`, {
      redirect: "manual",
      signal: controller.signal,
      headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0" },
    });
    await response.body?.cancel();
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      return null;
    }
    const location = response.headers.get("Location");
    return location ? readVideoId(location) : null;
  } finally {
    clearTimeout(timer);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((item) => item.trim());
    if (url.pathname !== "/resolve") {
      return new Response(null, { status: 404 });
    }
    if (!origin || origin === "null" || !allowed.includes(origin)) {
      return new Response(null, { status: 403 });
    }
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Vary": "Origin",
      "Cache-Control": "no-store",
    };
    if (request.method === "OPTIONS") {
      return new Response(null, { headers, status: 204 });
    }
    if (request.method !== "GET") {
      return new Response(null, { headers, status: 405 });
    }
    const code = url.searchParams.get("code");
    if (!code || !/^[A-Za-z0-9_-]{4,64}$/.test(code) || url.searchParams.size !== 1) {
      return new Response(null, { headers, status: 400 });
    }

    // Cache only the video ID, not per-origin CORS headers.
    const key = new Request(`${url.origin}/_cache/video-v1/${code}`);
    const cache = caches.default;
    const hit = await cache.match(key).catch(() => null);
    try {
      const id = hit ? await hit.text() : await lookup(code);
      if (!id) {
        return Response.json({ error: "unresolved" }, { headers, status: 422 });
      }
      if (!hit) {
        const entry = new Response(id, { headers: { "Cache-Control": "public, max-age=3600" } });
        ctx.waitUntil(cache.put(key, entry).catch(() => {}));
      }
      return Response.json({ id }, { headers });
    } catch {
      return Response.json({ error: "upstream" }, { headers, status: 502 });
    }
  },
};
