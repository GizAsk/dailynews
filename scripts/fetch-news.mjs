// Google News aramalarını GitHub sunucusunda çekip news.json'a yazar.
// Tarayıcıdan/Cloudflare'den Google News çekilemiyor (Google engelliyor),
// GitHub Actions'tan çekilebiliyor. Site bu dosyayı okur.
//
// Yeni bir Google News kaynağı eklemek için: buraya bir anahtar ekle,
// index.html'deki FEEDS listesinde { name, static: "anahtar" } olarak kullan.

import { writeFile } from "node:fs/promises";

const TR = "&hl=tr&gl=TR&ceid=TR:tr";
const EN = "&hl=en&gl=US&ceid=US:en";
const q = (query, lang = TR) => "https://news.google.com/rss/search?q=" + encodeURIComponent(query) + lang;

const FEEDS = {
  oksijen_siyaset: q("site:gazeteoksijen.com türkiye siyaset"),
  oksijen_dunya:   q("site:gazeteoksijen.com dünya"),
  oksijen_saglik:  q("site:gazeteoksijen.com/saglik"),
  // Dünya çapında önemli sağlık gelişmeleri (DSÖ, salgınlar), Türkçe kaynaklardan
  saglik_dunya:    q('intitle:DSÖ OR intitle:"Dünya Sağlık Örgütü" OR intitle:salgın OR intitle:pandemi OR intitle:Ebola OR intitle:varyant OR intitle:kolera OR intitle:"kuş gribi" when:7d'),
  oksijen_yazarlar: q("site:gazeteoksijen.com yazarlar OR yorum OR analiz"),
  t24_siyaset:     q("site:t24.com.tr siyaset OR meclis OR hükümet OR muhalefet"),
  t24_yazarlar:    q("site:t24.com.tr/yazarlar"),
  reuters_world:   q("site:reuters.com world politics diplomacy", EN),
};

const LIVE_JSON = "https://gizask.github.io/dailynews/news.json";
const MAX_ITEMS = 40;
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36";

const decode = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&amp;/g, "&")
  .trim();

const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]) : ""; };

function parse(xml) {
  // Google sonuçları alaka sırasıyla gelir: tarihe göre sıralayıp en yenileri al.
  // description atlanır: Google'da yalnızca başlığın link'li bir kopyası.
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => ({
    title: tag(it, "title"),
    link: tag(it, "link"),
    pubDate: tag(it, "pubDate"),
  })).filter(i => i.title && i.link)
    .sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate))
    .slice(0, MAX_ITEMS);
}

async function fetchFeed(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.8" }, signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const items = parse(await r.text());
    if (!items.length) throw new Error("boş");
    return items;
  } finally { clearTimeout(t); }
}

// Bir kaynak bu sefer çekilemezse yayındaki eski news.json'daki haberleri koru
let previous = {};
try {
  const r = await fetch(LIVE_JSON + "?t=" + Date.now());
  if (r.ok) previous = (await r.json()).feeds || {};
} catch (e) { /* ilk çalıştırma ya da site kapalı */ }

const out = { generatedAt: new Date().toISOString(), feeds: {} };
let ok = 0;
for (const [key, url] of Object.entries(FEEDS)) {
  try {
    out.feeds[key] = { updatedAt: out.generatedAt, items: await fetchFeed(url) };
    ok++;
    console.log(`✓ ${key}: ${out.feeds[key].items.length}`);
  } catch (e) {
    if (previous[key]) out.feeds[key] = previous[key];
    console.log(`✗ ${key}: ${e.message}${previous[key] ? " (eski veri korundu)" : ""}`);
  }
  await new Promise(r => setTimeout(r, 500)); // Google'a nazik ol
}

await writeFile("news.json", JSON.stringify(out));
console.log(`${ok}/${Object.keys(FEEDS).length} kaynak güncellendi`);
