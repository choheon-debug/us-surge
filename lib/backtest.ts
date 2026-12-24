// 🧪 거래정지 백테스트: 정지가 풀리면(재개) 시장가로 산 것으로 보고, 목표·손절·시간·장 마감 중 먼저 오는 때 판다
// 자료: data/halts/YYYY-MM.json (scripts/halt-collect.mjs가 모음). 5분봉이라 "재개 뒤 첫 5분봉 시가"에 산 것으로 계산 (최대 5분 늦음)
import fs from "node:fs/promises";
import path from "node:path";
import { getJson } from "./http";
import { etDate, etHm, shiftTradingDay, lastTradingDay } from "./time";

type B = [number, number, number, number, number, number];   // 초, 시가, 고가, 저가, 종가, 거래량
export type HRec = { t: string; n: string; x: string; pc: number | null; h: [string, number, number | null][]; b: B[]; nr?: [number, number] | null };   // nr: 다음 날 시가·종가 ÷ 그날 종가

const RAW = "https://raw.githubusercontent.com/choheon-debug/us-surge/main/data/halts";
async function month(m: string): Promise<Record<string, HRec[]>> {
  const j = await getJson<Record<string, HRec[]>>(`${RAW}/${m}.json`, { revalidate: 600, timeout: 15_000 });
  if (j) return j;
  try { return JSON.parse(await fs.readFile(path.join(process.cwd(), "data", "halts", `${m}.json`), "utf8")); } catch { return {}; }
}

export type Params = {
  days: number;                    // 최근 몇 거래일
  kind: "luld" | "news" | "all";   // 변동성 정지만 / 뉴스·규제 정지만 / 모두
  which: "first" | "all";          // 그날 첫 정지만 / 정지마다
  dir: "up" | "down" | "any";      // 정지 직전 오르다 멈춤 / 내리다 멈춤
  gain: number;                    // 정지 때 그날 상승률이 이 % 이상
  price: number;                   // 산 값이 $ 이상
  slip: number;                    // 미끄러짐 % (시장가라 불리하게 체결)
  tp: number; sl: number;          // 목표 +% / 손절 −% (0이면 없음)
  hold: number;                    // 최대 보유 분 (0이면 시간 제한 없음)
  exit: "close" | "nextOpen" | "nextClose";   // 위 조건이 안 오면: 그날 종가 / 다음 날 시가 / 다음 날 종가
};
export const DEFAULTS: Params = { days: 60, kind: "luld", which: "first", dir: "up", gain: 0, price: 1, slip: 0.5, tp: 10, sl: 5, hold: 0, exit: "close" };

const isLuld = (c: string) => /^(LUDP|LUDS|T5|M|M1|M2)$/.test(c);
const isNews = (c: string) => /^(T1|T2|T3|T12|H10|H11)$/.test(c);

export type Trade = { date: string; t: string; n: string; code: string; no: number; gain: number | null; at: string; entry: number; exit: number; why: "목표" | "손절" | "시간" | "장 마감" | "다음 날 시가" | "다음 날 종가"; ret: number };

export async function backtest(p: Params) {
  const end = lastTradingDay(), dates: string[] = [];
  let d = end;
  while (dates.length < p.days) { dates.unshift(d); d = shiftTradingDay(d, -1); }
  const months = [...new Set(dates.map(x => x.slice(0, 7)))];
  const data = Object.assign({}, ...(await Promise.all(months.map(month)))) as Record<string, HRec[]>;
  const have = dates.filter(x => data[x]);
  const trades: Trade[] = [];
  let skipped = 0;
  for (const date of have) {
    for (const o of data[date]) {
      if (!o.b.length) continue;
      let busyUntil = 0;   // 들고 있는 동안은 새로 사지 않음
      const hs = o.h.filter(([c]) => p.kind === "all" ? true : p.kind === "luld" ? isLuld(c) : isNews(c));
      for (const [k, [code, ht, rt]] of hs.entries()) {
        if (p.which === "first" && k > 0) break;
        if (!rt || rt <= ht) { skipped++; continue; }
        if (rt < busyUntil) continue;
        // 정지 직전 흐름: 정지 전까지 거래된 마지막 봉 종가 vs 그 10분 전 시가 (장 시작 직후 정지면 전날 종가와 비교)
        const pre = o.b.filter(b => b[0] <= ht && b[0] + 300 <= rt), last = pre.at(-1);
        const ref = pre.length >= 3 ? pre.at(-3)![1] : o.pc ?? pre[0]?.[1];
        const haltPx = last?.[4] ?? null;
        if (p.dir !== "any") {
          if (!last || !ref) { skipped++; continue; }
          if ((p.dir === "up") !== (last[4] >= ref)) continue;
        }
        const gain = haltPx && o.pc ? (haltPx / o.pc - 1) * 100 : null;
        if (p.gain > 0 && (gain == null || gain < p.gain)) continue;
        const i0 = o.b.findIndex(b => b[0] >= rt);
        if (i0 < 0) { skipped++; continue; }
        const entry = o.b[i0][1] * (1 + p.slip / 100);
        if (entry < p.price) continue;
        const tpPx = p.tp > 0 ? entry * (1 + p.tp / 100) : Infinity, slPx = p.sl > 0 ? entry * (1 - p.sl / 100) : -Infinity;
        const limitT = p.hold > 0 ? o.b[i0][0] + p.hold * 60 : Infinity;
        let exit = 0, why: Trade["why"] | null = null, outT = 0;
        for (let i = i0; i < o.b.length; i++) {
          const [t0, op, hi, lo, cl] = o.b[i];
          if (t0 >= limitT) { exit = op; why = "시간"; outT = t0; break; }
          // 같은 봉에 목표·손절이 다 있으면 손절 먼저 (보수적으로)
          if (lo <= slPx) { exit = Math.min(op, slPx); why = "손절"; outT = t0; break; }
          if (hi >= tpPx) { exit = i > i0 ? Math.max(op, tpPx) : tpPx; why = "목표"; outT = t0; break; }
          if (i === o.b.length - 1) { exit = cl; outT = t0 + 300; why = "장 마감"; }
        }
        if (why === "장 마감" && p.exit !== "close") {
          if (!o.nr) { skipped++; continue; }   // 다음 날 값이 아직 없음
          exit = o.b.at(-1)![4] * (p.exit === "nextOpen" ? o.nr[0] : o.nr[1]); why = p.exit === "nextOpen" ? "다음 날 시가" : "다음 날 종가"; outT = Infinity;
        }
        if (!why) continue;
        exit *= 1 - p.slip / 100;
        busyUntil = outT;
        trades.push({ date, t: o.t, n: o.n, code, no: k + 1, gain: gain == null ? null : Math.round(gain), at: etHm(o.b[i0][0] * 1000), entry: Math.round(entry * 10000) / 10000, exit: Math.round(exit * 10000) / 10000, why, ret: Math.round((exit / entry - 1) * 1000) / 10 });
      }
    }
  }
  trades.sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));
  return { from: have[0] ?? dates[0], to: have.at(-1) ?? end, days: have.length, want: p.days, skipped, ...summary(trades), trades: trades.slice(-300).reverse() };
}

function summary(l: Trade[]) {
  const rets = l.map(x => x.ret), wins = rets.filter(r => r > 0), losses = rets.filter(r => r < 0);
  const sum = (a: number[]) => a.reduce((s, x) => s + x, 0), avg = (a: number[]) => (a.length ? sum(a) / a.length : 0);
  const sorted = [...rets].sort((a, b) => a - b), med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  // 한 번에 같은 금액을 넣었을 때 누적 손익(% 합)과 가장 크게 빠진 폭
  let cum = 0, peak = 0, mdd = 0;
  const curve = rets.map(r => { cum += r; peak = Math.max(peak, cum); mdd = Math.min(mdd, cum - peak); return Math.round(cum * 10) / 10; });
  const by = (name: string, f: (x: Trade) => boolean) => { const s = l.filter(f).map(x => x.ret); return { name, n: s.length, win: s.length ? s.filter(r => r > 0).length / s.length : 0, avg: Math.round(avg(s) * 10) / 10 }; };
  const whys = [...new Set(l.map(x => x.why))].map(w => by(w, x => x.why === w));
  return {
    n: l.length, win: l.length ? wins.length / l.length : 0, avg: Math.round(avg(rets) * 10) / 10, med, total: Math.round(sum(rets) * 10) / 10,
    avgWin: Math.round(avg(wins) * 10) / 10, avgLoss: Math.round(avg(losses) * 10) / 10, pf: losses.length ? Math.round((sum(wins) / Math.abs(sum(losses))) * 100) / 100 : null,
    best: sorted.at(-1) ?? 0, worst: sorted[0] ?? 0, mdd: Math.round(mdd * 10) / 10,
    curve: curve.length > 120 ? curve.filter((_, i) => i % Math.ceil(curve.length / 120) === 0 || i === curve.length - 1) : curve,
    groups: [by("첫 정지 뒤", x => x.no === 1), by("두 번째 정지 뒤", x => x.no === 2), by("세 번째 이후", x => x.no >= 3),
      by("정지 때 +50% 이상", x => (x.gain ?? 0) >= 50), by("정지 때 +20~50%", x => (x.gain ?? 0) >= 20 && (x.gain ?? 0) < 50), by("정지 때 +20% 미만", x => (x.gain ?? 0) < 20)].filter(g => g.n),
    whys,
  };
}
export const _etDate = etDate;
