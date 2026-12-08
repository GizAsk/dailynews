// Günün Spor Özeti: spor RSS kaynaklarından son 24 saatin haberlerini toplar,
// Claude'a en önemli 5 hikâyeyi seçtirip Türkçe özetletir ve news.json'a
// "sportsDigest" olarak ekler. fetch-news.mjs'ten SONRA çalışır.
//
// - ANTHROPIC_API_KEY yoksa hiçbir şey yapmaz (site özeti göstermez).
// - Özet en fazla 6 saatte bir yenilenir; arada yayındaki eski özet korunur.
// - Kaynak listesi ve gereksiz başlık filtresi index.html'den okunur: tek yerde tutulur.
// - Model sadece verilen haberlerin numaralarını döner; linkler bizim verimizden gelir.

import { readFile, writeFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

const MODEL = process.env.DIGEST_MODEL || "claude-opus-5-5";
const REFRESH_HOURS = Number(process.env.DIGEST_REFRESH_HOURS || 6);
const LIVE_JSON = "https://gizask.github.io/dailynews/news.json";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36";
const HOURS = 24;

const news = JSON.parse(await readFile("news.json", "utf8"));

// 1) Yayındaki özet hâlâ tazeyse onu koru
let previous = null;
try {
  const r = await fetch(LIVE_JSON + "?t=" + Date.now());
  if (r.ok) previous = (await r.json()).sportsDigest || null;
} catch { /* site kapalı ya da ilk çalıştırma */ }

const ageH = previous ? (Date.now() - new Date(previous.generatedAt)) / 36e5 : Infinity;
const force = process.env.DIGEST_FORCE === "1";
if (!force && ageH < REFRESH_HOURS) {
  news.sportsDigest = previous;
  await writeFile("news.json", JSON.stringify(news));
  console.log(`Özet ${ageH.toFixed(1)} saatlik, yeniden üretilmedi.`);
  process.exit(0);
}
if (!process.env.ANTHROPIC_API_KEY) {
  if (previous) news.sportsDigest = previous;
  await writeFile("news.json", JSON.stringify(news));
  console.log("ANTHROPIC_API_KEY yok: özet atlandı.");
  process.exit(0);
}

// 2) Kaynakları ve filtreyi index.html'den oku
const html = await readFile("index.html", "utf8");
const block = html.match(/\n  sports: \[([\s\S]*?)\n  \],/)[1];
const FEEDS = [...block.matchAll(/name:\s*"([^"]+)",\s*url:\s*"([^"]+)"/g)].map(m => ({ name: m[1], url: m[2] }));
const junkSrc = html.match(/const SPORTS_JUNK = \/(.+)\/i;/)[1];
const JUNK = new RegExp(junkSrc, "i");

const decodeEntities = s => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .replace(/\s+/g, " ").trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? decodeEntities(m[1]) : ""; };

function decodeBody(buf, contentType) {
  // Sporx gibi bazı Türk siteleri windows-1254 kullanıyor
  const head = Buffer.from(buf.slice(0, 200)).toString("latin1");
  const cs = (contentType.match(/charset=([\w-]+)/i) || head.match(/encoding=["']([\w-]+)/i) || [])[1] || "utf-8";
  try { return new TextDecoder(cs.toLowerCase()).decode(buf); } catch { return new TextDecoder("utf-8").decode(buf); }
}

async function fetchFeed(f) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(f.url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const xml = decodeBody(await r.arrayBuffer(), r.headers.get("content-type") || "");
    return [...xml.matchAll(/<(item|entry)[\s>]([\s\S]*?)<\/\1>/g)].map(([, , it]) => ({
      source: f.name,
      title: tag(it, "title"),
      link: tag(it, "link") || (it.match(/<link[^>]*href="([^"]+)"/) || [])[1] || "",
      summary: (tag(it, "description") || tag(it, "summary")).slice(0, 300),
      pubDate: tag(it, "pubDate") || tag(it, "published") || tag(it, "updated") || tag(it, "dc:date"),
    }));
  } finally { clearTimeout(t); }
}

const results = await Promise.allSettled(FEEDS.map(fetchFeed));
const cutoff = Date.now() - HOURS * 36e5;
const seen = new Set();
const items = results.flatMap((r, i) => {
  if (r.status === "rejected") { console.log(`✗ ${FEEDS[i].name}: ${r.reason?.message}`); return []; }
  return r.value;
}).filter(it => {
  const t = new Date(it.pubDate).getTime();
  if (!it.title || !/^https?:\/\//.test(it.link) || JUNK.test(it.title) || !(t > cutoff)) return false;
  const key = it.title.toLowerCase();
  if (seen.has(key)) return false;
  seen.add(key); return true;
}).sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate)).slice(0, 250);

console.log(`${items.length} haber (${FEEDS.length} kaynak, son ${HOURS} saat)`);
if (items.length < 10) {
  if (previous) news.sportsDigest = previous;
  await writeFile("news.json", JSON.stringify(news));
  console.log("Yeterli haber yok: özet atlandı.");
  process.exit(0);
}

// 3) Claude'a seçtir ve özetlet
const list = items.map((it, i) => `[${i}] (${it.source}) ${it.title}${it.summary ? " — " + it.summary : ""}`).join("\n");

const Digest = z.object({
  stories: z.array(z.object({
    emoji: z.string().describe("Branşı gösteren tek emoji: ⚽ 🏀 🏐 🎾 🏎️ vb."),
    title: z.string().describe("Kısa, bilgi veren Türkçe başlık"),
    summary: z.string().describe("2-3 cümlelik Türkçe özet; yalnızca verilen haberlerdeki bilgiler"),
    item_ids: z.array(z.number().int()).describe("Bu hikâyeyi anlatan haberlerin numaraları, en iyi kaynak ilk sırada"),
  })),
});

const prompt = `Aşağıda son ${HOURS} saatin spor haberleri var (numara, kaynak, başlık, kısa özet).
Türk bir spor okuru için "Günün Spor Özeti" hazırla: en önemli 5 hikâyeyi seç.

Seçim ölçütleri:
- Türk sporcular, Türk takımları ve millî takımlar önceliklidir (Avrupa kupaları, NBA'deki Türk oyuncular, voleybol, Süper Lig).
- Branş çeşitliliği olsun: aynı branştan en fazla 2 hikâye; futbol dışında en az 2 hikâye.
- Gerçek gelişmeleri seç (maç sonucu, transfer, ödül, sakatlık, rekor, şampiyonluk). Dedikodu, tıklama tuzağı, yayın saati ve tahmin haberlerini atla.
- Aynı olayı anlatan birden çok haberi tek hikâyede birleştir ve hepsinin numarasını item_ids'e yaz.

Yazım:
- Başlık ve özet Türkçe olsun; İngilizce haberleri Türkçeye çevirerek özetle.
- Özet 2-3 cümle: ne oldu, neden önemli. Skor, istatistik, tarih gibi somut bilgileri yalnızca haberlerde geçiyorsa yaz; bilgi uydurma.
- Hikâyeleri önem sırasına göre diz.

Haberler:
${list}`;

const client = new Anthropic();
let response;
try {
  response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "low", format: zodOutputFormat(Digest) },
    messages: [{ role: "user", content: prompt }],
  });
} catch (e) {
  if (previous) news.sportsDigest = previous;
  await writeFile("news.json", JSON.stringify(news));
  if (e instanceof Anthropic.APIError) console.log(`Claude API hatası (${e.status}): ${e.message}`);
  else console.log("Özet üretilemedi:", e.message);
  process.exit(0);
}

if (response.stop_reason === "refusal" || !response.parsed_output) {
  if (previous) news.sportsDigest = previous;
  await writeFile("news.json", JSON.stringify(news));
  console.log(`Özet alınamadı (stop_reason: ${response.stop_reason}).`);
  process.exit(0);
}

// 4) Numaraları gerçek kaynak ve linklere çevir
const stories = response.parsed_output.stories.map(s => {
  const sources = [];
  for (const id of s.item_ids) {
    const it = items[id];
    if (it && !sources.some(x => x.name === it.source)) sources.push({ name: it.source, url: it.link });
  }
  return { emoji: s.emoji, title: s.title, summary: s.summary, sources: sources.slice(0, 3) };
}).filter(s => s.sources.length).slice(0, 5);

news.sportsDigest = { generatedAt: new Date().toISOString(), model: MODEL, stories };
await writeFile("news.json", JSON.stringify(news));
const u = response.usage;
console.log(`✓ ${stories.length} hikâye (${MODEL}; giriş ${u.input_tokens}, çıkış ${u.output_tokens} token)`);
stories.forEach(s => console.log(`  ${s.emoji} ${s.title} — ${s.sources.map(x => x.name).join(", ")}`));
