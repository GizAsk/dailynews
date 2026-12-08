// Günlük Bülten RSS proxy'si.
// Açık proxy değildir: yalnızca izinli sitelerden (Origin) gelen ve izinli feed
// alan adlarına giden istekleri iletir. Yeni bir feed eklediğinde alan adını
// ALLOWED_HOSTS listesine de eklemeyi unutma.

const ALLOWED_ORIGINS = [
  "https://gizask.github.io",
];
// Yerel test için (http://localhost:xxxx, http://127.0.0.1:xxxx)
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const ALLOWED_HOSTS = new Set([
  "news.google.com",
  "feeds.arstechnica.com",
  "feeds.bbci.co.uk",
  "feeds.feedburner.com",
  "feeds.kottke.org",
  "fs.blog",
  "hnrss.org",
  "seths.blog",
  "stratechery.com",
  "t24.com.tr",
  "techcrunch.com",
  "tim.blog",
  "webrazzi.com",
  "www.aaronswartz.com",
  "www.aljazeera.com",
  "www.diken.com.tr",
  "www.espn.com",
  "www.fanatik.com.tr",
  "www.technologyreview.com",
  "www.theguardian.com",
  "www.theverge.com",
  "www.wired.com",
  // Yapay Zeka sekmesi (doğrudan RSS)
  "shiftdelete.net",
  "arstechnica.com",
  "openai.com",
  "blog.google",
]);

const MAX_BYTES = 3 * 1024 * 1024; // 3 MB üstü feed'i reddet

export default {
  async fetch(request) {
    const origin = request.headers.get("Origin") || "";
    const originOk = ALLOWED_ORIGINS.includes(origin) || LOCAL_ORIGIN.test(origin);

    if (!originOk) return text("Forbidden origin", 403, "");
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    if (request.method !== "GET") return text("Method not allowed", 405, origin);

    const target = new URL(request.url).searchParams.get("url");
    if (!target) return text("Missing url param", 400, origin);

    let targetUrl;
    try { targetUrl = new URL(target); } catch (e) { return text("Bad url", 400, origin); }
    if (targetUrl.protocol !== "https:" && targetUrl.protocol !== "http:") return text("Bad protocol", 400, origin);
    if (!ALLOWED_HOSTS.has(targetUrl.hostname)) return text("Host not allowed", 403, origin);

    try {
      const upstream = await fetch(targetUrl.href, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
          "Accept": "application/rss+xml, application/xml;q=0.9, text/html;q=0.8, */*;q=0.7",
          "Accept-Language": "tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        cf: { cacheTtl: 300, cacheEverything: true },
      });
      const len = Number(upstream.headers.get("content-length") || 0);
      if (len > MAX_BYTES) return text("Feed too large", 413, origin);
      const body = await upstream.text();
      if (body.length > MAX_BYTES) return text("Feed too large", 413, origin);

      return new Response(body, {
        status: upstream.status,
        headers: {
          ...cors(origin),
          // Düz metin olarak döner: worker adresi tarayıcıda açılsa bile HTML olarak çalışmaz
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=300",
        },
      });
    } catch (e) {
      return text("Upstream fetch failed", 502, origin);
    }
  },
};

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "*",
    "Vary": "Origin",
  };
}

function text(msg, status, origin) {
  return new Response(msg, {
    status,
    headers: { ...(origin ? cors(origin) : {}), "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
  });
}
