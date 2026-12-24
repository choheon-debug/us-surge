// 거래정지 백테스트용 기록 모으기 (키 없음): 나스닥 거래정지 목록 + Yahoo 5분봉(정규장)·일봉(전날 종가·다음 날 시가/종가)
//   node scripts/halt-collect.mjs backfill 60   → 최근 60거래일 중 Yahoo 5분봉이 있는 약 58일 안쪽(약 40거래일)
//   node scripts/halt-collect.mjs recent        → 최근 3거래일 (매일 장 마감 뒤, 다음 날 결과도 채움)
// 저장: data/halts/YYYY-MM.json = { 날짜: [{ t, n, x, pc, h:[[코드, 정지초, 재개초|null]], b:[[초,시,고,저,종,량]], nr:[다음날 시가÷그날 종가, 다음날 종가÷그날 종가]|null }] }
// (다음 날 값은 같은 일봉끼리 나눈 비율로 저장: 일봉은 액면분할·병합이 반영되고 5분봉은 안 돼서 값을 바로 비교하면 틀림)
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DIR = path.join(ROOT, "data", "halts");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HOL = new Set(["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"]);
const wd = d => new Date(`${d}T12:00:00Z`).getUTCDay();
const isTD = d => ![0, 6].includes(wd(d)) && !HOL.has(d);
const shift = (d, n) => { let t = Date.parse(`${d}T12:00:00Z`); for (;;) { t += n * 86400e3; const s = new Date(t).toISOString().slice(0, 10); if (isTD(s)) return s; } };
const etDate = t => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(t));
const etHm = t => new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(t));

async function get(url, json = true, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: AbortSignal.timeout(20000) });
      if (r.ok) return json ? await r.json() : await r.text();
      if (r.status === 404) return null;
      if (r.status === 429) await sleep(5000 * (i + 1));
    } catch {}
    await sleep(1000 * (i + 1));
  }
  return null;
}
async function pool(items, n, f) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await f(items[k]); } })); }

/** "10:32:15" (ET, 그 날짜) → 초 */
function etSec(date, hms) {
  const m = String(hms).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const t = `${m[1].padStart(2, "0")}:${m[2]}:${m[3] ?? "00"}`;
  for (const off of ["-04:00", "-05:00"]) { const d = new Date(`${date}T${t}${off}`); if (etDate(d) === date && etHm(d) === t.slice(0, 5)) return Math.floor(d.getTime() / 1000); }
  return null;
}
const tag = (item, name) => item.match(new RegExp(`<ndaq:${name}>(?:<!\\[CDATA\\[)?([^<\\]]*)(?:\\]\\]>)?</ndaq:${name}>`, "i"))?.[1]?.trim() ?? "";
const ymd = mdy => { const [m, d, y] = mdy.split("/"); return y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : ""; };

async function haltsOn(date) {
  const [y, m, d] = date.split("-");
  const xml = await get(`https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts&haltdate=${m}${d}${y}`, false);
  if (xml == null) return null;
  const by = new Map(), seen = new Set();
  for (const item of xml.split(/<item>/i).slice(1)) {
    if (ymd(tag(item, "HaltDate")) !== date) continue;
    const t = tag(item, "IssueSymbol").toUpperCase(), code = tag(item, "ReasonCode").toUpperCase(), h = etSec(date, tag(item, "HaltTime"));
    if (!t || !h || seen.has(t + h)) continue;
    seen.add(t + h);
    const rd = ymd(tag(item, "ResumptionDate")), rt = tag(item, "ResumptionTradeTime"), r = rd && rt ? etSec(rd, rt) : null;
    const o = by.get(t) ?? { t, n: tag(item, "IssueName"), x: tag(item, "Market") || tag(item, "Mkt"), h: [] };
    o.h.push([code, h, r]); by.set(t, o);
  }
  for (const o of by.values()) o.h.sort((a, b) => a[1] - b[1]);
  return [...by.values()];
}

const r4 = v => v == null ? null : v >= 10 ? Math.round(v * 100) / 100 : Math.round(v * 10000) / 10000;
async function chart(t, q) {
  const j = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t)}?${q}`);
  const r = j?.chart?.result?.[0];
  if (!r) return null;
  const k = r.indicators?.quote?.[0] ?? {};
  return { meta: r.meta, bars: (r.timestamp ?? []).flatMap((ts, i) => k.close?.[i] == null ? [] : [[ts, r4(k.open[i] ?? k.close[i]), r4(k.high[i] ?? k.close[i]), r4(k.low[i] ?? k.close[i]), r4(k.close[i]), k.volume?.[i] ?? 0]]) };
}
const sec = (d, add = 0) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000) + add * 86400;

async function fillDay(date, rows, today) {
  await pool(rows, 4, async o => {
    if (!o.b) {
      const c = await chart(o.t, `interval=5m&period1=${sec(date)}&period2=${sec(date, 1)}`);
      // 정규장(09:30~16:00 ET) 봉만
      if (c) o.b = c.bars.filter(b => { const hm = etHm(b[0] * 1000); return etDate(b[0] * 1000) === date && hm >= "09:30" && hm < "16:00"; });
    }
    delete o.nx;
    if (o.pc == null || !o.nd) {
      const c = await chart(o.t, `interval=1d&period1=${sec(date, -8)}&period2=${sec(date, 8)}`);
      const i = c?.bars.findIndex(b => etDate(b[0] * 1000) === date) ?? -1;
      if (i >= 0) {
        if (o.pc == null && i > 0) o.pc = c.bars[i - 1][4];
        const n = c.bars[i + 1];
        const c0 = c.bars[i][4];
        if (n && c0 && (etDate(n[0] * 1000) < today || (etDate(n[0] * 1000) === today && etHm(Date.now()) >= "16:30"))) {
          const r = [n[1] / c0, n[4] / c0];
          o.nr = r.every(x => x > 0.2 && x < 5) ? r.map(x => Math.round(x * 10000) / 10000) : null;   // 너무 큰 변화는 자료 오류로 보고 뺌
          o.nd = 1;   // 다음 날 확인 끝
        }
      }
    }
    o.pc ??= null; o.nr ??= null;
  });
}

const monthFile = m => path.join(DIR, `${m}.json`);
const readMonth = m => { try { return JSON.parse(fs.readFileSync(monthFile(m), "utf8")); } catch { return {}; } };
function writeMonth(m, o) {
  fs.mkdirSync(DIR, { recursive: true });
  const s = Object.keys(o).sort().map(d => `${JSON.stringify(d)}:${JSON.stringify(o[d])}`).join(",\n");
  fs.writeFileSync(monthFile(m), `{${s}}\n`);
}

async function run(days) {
  const today = etDate(Date.now());
  let d = isTD(today) && etHm(Date.now()) >= "16:30" ? today : shift(today, -1);
  const list = [];
  for (let i = 0; i < days; i++) { list.push(d); d = shift(d, -1); }
  const oldest = new Date(Date.now() - 58 * 86400e3).toISOString().slice(0, 10);   // Yahoo 5분봉은 약 60일 전까지만
  for (const date of list.reverse()) {
    if (date < oldest) continue;
    const m = date.slice(0, 7), mon = readMonth(m);
    let rows = mon[date];
    if (!rows) {
      const hs = await haltsOn(date);
      if (!hs) { console.log(date, "정지 목록 못 가져옴"); continue; }
      rows = hs;
    }
    if (rows.every(o => o.b && o.nd)) { console.log(date, "이미 다 있음"); continue; }
    await fillDay(date, rows, today);
    mon[date] = rows.filter(o => o.b?.length);
    writeMonth(m, mon);
    console.log(date, "종목", mon[date].length, "정지", mon[date].reduce((a, o) => a + o.h.length, 0));
  }
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === "backfill") await run(Math.min(Number(arg) || 60, 60));
else if (cmd === "recent") await run(3);
else console.log("사용법: node scripts/halt-collect.mjs backfill 60 | recent");
