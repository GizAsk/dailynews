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
  "arstechnica.com",
  "blog.google",
  "feeds.arstechnica.com",
  "feeds.bbci.co.uk",
  "feeds.feedburner.com",
  "feeds.kottke.org",
  "fs.blog",
  "hnrss.org",
  "medyascope.tv",
  "openai.com",
  "seths.blog",
  "shiftdelete.net",
  "stratechery.com",
  "techcrunch.com",
  "tim.blog",
  "webrazzi.com",
  "www.aljazeera.com",
  "www.aspor.com.tr",
  "www.birgun.net",
  "www.cbssports.com",
  "www.cnnturk.com",
  "www.cumhuriyet.com.tr",
  "www.diken.com.tr",
  "www.eurohoops.net",
  "www.foreignaffairs.com",
  "www.haberturk.com",
  "www.motorsport.com",
  "www.ntv.com.tr",
  "www.sciencedaily.com",
  "www.skysports.com",
  "www.sporx.com",
  "www.statnews.com",
  "www.technologyreview.com",
  "www.theguardian.com",
  "www.theverge.com",
  "www.trthaber.com",
  "www.voleybolplus.com",
  "www.wired.com",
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
      const buf = await upstream.arrayBuffer();
      if (buf.byteLength > MAX_BYTES) return text("Feed too large", 413, origin);
      const body = decodeFeed(buf, upstream.headers.get("content-type"));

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

// Feed'in bildirdiği karakter kodlamasıyla çözer. Bazı Türk siteleri (ör. Sporx)
// hâlâ ISO-8859-9 / Windows-1254 kullanıyor; UTF-8 sanılırsa "ş, ğ, ı" bozuk çıkar.
const TR_BYTES = { 0xD0: "\u011E", 0xDD: "\u0130", 0xDE: "\u015E", 0xF0: "\u011F", 0xFD: "\u0131", 0xFE: "\u015F" }; // Ğ İ Ş ğ ı ş
function decodeFeed(buf, contentType) {
  const bytes = new Uint8Array(buf);
  let charset = (/charset=["']?([\w-]+)/i.exec(contentType || "") || [])[1];
  if (!charset) {
    let head = "";
    for (let i = 0; i < Math.min(200, bytes.length); i++) head += String.fromCharCode(bytes[i]);
    charset = (/encoding=["']([\w-]+)["']/i.exec(head) || [])[1];
  }
  charset = (charset || "utf-8").toLowerCase();
  if (["iso-8859-9", "windows-1254", "latin5", "cp1254"].includes(charset)) {
    let out = "";
    for (const b of bytes) out += b < 0x80 ? String.fromCharCode(b) : (TR_BYTES[b] || String.fromCharCode(b));
    return out;
  }
  return new TextDecoder("utf-8").decode(bytes);
}
