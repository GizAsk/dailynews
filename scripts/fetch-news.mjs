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
  // Dünya çapında önemli sağlık gelişmeleri (DSÖ, salgınlar), yalnızca güvenilir Türkçe kaynaklardan
  saglik_dunya:    q('(intitle:DSÖ OR intitle:"Dünya Sağlık Örgütü" OR intitle:salgın OR intitle:pandemi OR intitle:Ebola OR intitle:varyant OR intitle:kolera OR intitle:"kuş gribi") (site:aa.com.tr OR site:trthaber.com OR site:bbc.com OR site:ntv.com.tr OR site:gazeteoksijen.com OR site:euronews.com OR site:dw.com OR site:indyturk.com OR site:medyascope.tv OR site:t24.com.tr OR site:cumhuriyet.com.tr OR site:diken.com.tr OR site:haberturk.com) when:7d'),
  oksijen_yazarlar: q("site:gazeteoksijen.com yazarlar OR yorum OR analiz"),
  t24_siyaset:     q("site:t24.com.tr siyaset OR meclis OR hükümet OR muhalefet"),
  t24_yazarlar:    q("site:t24.com.tr/yazarlar"),
  reuters_world:   q("site:reuters.com world politics diplomacy", EN),
};

// Substack GitHub sunucularını 403 ile engelliyor: orada Google News yedeği devreye girer.
// Yazarlarım sekmesi: her yazarın yazdığı yer. Google News'te yazar sayfası yolu
// (site:gazeteoksijen.com/yazarlar/...) en isabetli sonucu veriyor; blogu olanlar doğrudan RSS.
const g = (query, lang = TR, extra = {}) => ({ url: q(query, lang), google: true, ...extra });
const AUTHORS = {
  "Ece Temelkuran":   [g("site:gazeteoksijen.com/yazarlar/ece-temelkuran")],
  "Gündüz Vasaf":     [g('"Gündüz Vassaf"')],
  "Ezgi Başaran":     [g("site:10haber.net/yazarlar/ezgi-basaran")],
  "Elif Şafak":       [g('site:theguardian.com "| Elif Shafak"', EN, { must: /\| Elif Shafak/i })],
  "Zeynep Tufekci":   [g('site:nytimes.com intitle:Opinion "Zeynep Tufekci"', EN)],
  "Can Dündar":       [g('site:wdr.de "Can Dündar"')],
  "Daron Acemoğlu":   [g('site:project-syndicate.org intitle:"Daron Acemoglu"', EN)],
  "Zülfü Livaneli":   [g("site:gazeteoksijen.com/yazarlar/zulfu-livaneli")],
  "Cem Say":          [g("site:gazeteoksijen.com/yazarlar/cem-say")],
  "Selçuk Şirin":     [g("site:gazeteoksijen.com/yazarlar/selcuk-sirin")],
  "Hasan Cemal":      [g("site:t24.com.tr/yazarlar/hasan-cemal")],
  "Nuray Mert":       [g('site:medyascope.tv intitle:"Nuray Mert yazdı"')],
  "Ahmet Şerif İzgören": [g('"Ahmet Şerif İzgören"')],
  "Özge Üner":        [g('"Özge Üner"')],
  "Paul Krugman":     [{ url: "https://paulkrugman.substack.com/feed", outlet: "Substack" }, g("site:paulkrugman.substack.com", EN)],
  "Thomas Friedman":  [g('site:nytimes.com intitle:Opinion "Thomas L. Friedman"', EN)],
  "Fareed Zakaria":   [g('site:washingtonpost.com intitle:Opinion "Fareed Zakaria"', EN)],
  "Nassim Nicholas Taleb": [{ url: "https://medium.com/feed/@nntaleb", outlet: "Medium" }],
  "Adam Grant":       [{ url: "https://adamgrant.substack.com/feed", outlet: "Granted (Substack)" }, g("site:adamgrant.substack.com", EN)],
  "Brené Brown":      [{ url: "https://brenebrown.com/feed/", outlet: "brenebrown.com" }],
};
const AUTHOR_ITEMS = 15;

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

// Yazar başlıklarındaki tekrarları temizle: "Hasan Cemal | ...", "Nuray Mert yazdı: ...", "Opinion | ...", "... by Daron Acemoglu"
function cleanAuthorTitle(t, name) {
  const first = name.split(" ")[0];
  return t
    .replace(/^»\s*/, "")
    .replace(/^\(Yayın Tarihi:[^)]*\)\s*\|?\s*/, "")
    .replace(/^Opinion \|\s*/i, "")
    .replace(new RegExp("^" + first + "[^|:]*?(\\||:| yazdı:)\\s*"), "")
    .replace(/\s*\|\s*[^|]+$/, m => (m.includes(first) || /shafak/i.test(m) ? "" : m))
    .replace(/\s+by [A-Z][^]*$/, "")
    .replace(/\s*\(Published \d{4}\)/, "")
    .trim();
}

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

// Yazarlar: her yazarın son yazıları (tarihe göre). Hata olursa eski veri korunur.
let previousAuthors = {};
try {
  const r = await fetch(LIVE_JSON + "?t=" + Date.now());
  if (r.ok) previousAuthors = (await r.json()).authors || {};
} catch (e) { /* yok */ }
out.authors = {};
for (const [name, sources] of Object.entries(AUTHORS)) {
  const items = [];
  for (const src of sources) {
    try {
      for (const it of await fetchFeed(src.url)) {
        if (src.must && !src.must.test(it.title)) continue;
        let title = it.title, outlet = src.outlet || "";
        if (src.google) { const m = title.match(/^(.*) - ([^-]+)$/); if (m) { title = m[1]; outlet = m[2].trim(); } }
        title = cleanAuthorTitle(title, name);
        if (title.length > 3) items.push({ title, link: it.link, pubDate: it.pubDate, outlet });
      }
    } catch (e) { console.log(`✗ yazar ${name}: ${e.message}`); }
    await new Promise(r => setTimeout(r, 400));
  }
  const seen = new Set();
  const norm = t => t.toLocaleLowerCase("tr").replace(/[^a-zçğıöşü0-9]/g, "").slice(0, 40);
  const list = items.filter(i => !seen.has(norm(i.title)) && seen.add(norm(i.title)))
    .sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate)).slice(0, AUTHOR_ITEMS);
  out.authors[name] = list.length ? { updatedAt: out.generatedAt, items: list } : (previousAuthors[name] || { items: [] });
  console.log(`${list.length ? "✓" : "✗"} yazar ${name}: ${list.length}`);
}

await writeFile("news.json", JSON.stringify(out));
console.log(`${ok}/${Object.keys(FEEDS).length} kaynak güncellendi`);
