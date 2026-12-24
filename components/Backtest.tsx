"use client";
// 🧪 백테스트: 거래정지가 풀리면(재개) 시장가로 샀다면? 조건을 바꿔 가며 지난 결과를 본다
import { useState } from "react";
import { useStored } from "@/lib/store";
import { prettyDate, signed } from "@/lib/time";
import type { Params, Trade } from "@/lib/backtest";

const DEF: Params = { days: 60, kind: "luld", which: "first", dir: "up", gain: 0, price: 1, slip: 0.5, tp: 10, sl: 5, hold: 0, exit: "close" };
type G = { name: string; n: number; win: number; avg: number };
type R = { from: string; to: string; days: number; want: number; skipped: number; n: number; win: number; avg: number; med: number; total: number; avgWin: number; avgLoss: number;
  pf: number | null; best: number; worst: number; mdd: number; curve: number[]; groups: G[]; whys: G[]; trades: Trade[] };
const cls = (x: number) => (x > 0 ? "up" : x < 0 ? "dn" : "");

function Chips<T extends string | number>({ label, v, set, opts }: { label: string; v: T; set: (x: T) => void; opts: [T, string][] }) {
  return <div><span className="mb-1 block text-sm font-bold">{label}</span>
    <div className="flex flex-wrap gap-1.5">{opts.map(([k, l]) => <button key={String(k)} onClick={() => set(k)} className={`rounded-full px-3 py-1.5 text-sm font-bold ${v === k ? "bg-[var(--acc)] text-white" : "bg-[#f1f2f4] muted"}`}>{l}</button>)}</div></div>;
}
function Num({ label, v, set, unit, hint }: { label: string; v: number; set: (x: number) => void; unit: string; hint?: string }) {
  const [s, setS] = useState(String(v));
  return <label className="block"><span className="mb-1 block text-sm font-bold">{label}</span>
    <span className="flex items-center rounded-xl border border-[var(--line)] bg-white px-3"><input className="min-w-0 flex-1 bg-transparent py-2 font-bold outline-none" inputMode="decimal" value={s}
      onChange={e => { setS(e.target.value); const x = parseFloat(e.target.value); set(Number.isFinite(x) ? x : 0); }} /><span className="shrink-0 text-sm muted">{unit}</span></span>
    {hint && <span className="mt-0.5 block text-xs muted">{hint}</span>}</label>;
}

export default function Backtest({ onOpen }: { onOpen: (t: string, date: string) => void }) {
  const [p0, setP] = useStored<Params>("us.bt", DEF);
  const p = { ...DEF, ...p0 }, set = <K extends keyof Params>(k: K) => (v: Params[K]) => setP({ ...p, [k]: v });
  const [r, setR] = useState<R | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [all, setAll] = useState(false);
  const run = async () => {
    setBusy(true); setErr("");
    try {
      const res = await fetch(`/api/backtest?${new URLSearchParams(Object.entries(p).map(([k, v]) => [k, String(v)]))}`), j = await res.json();
      if (!res.ok) throw new Error(j.error); setR(j);
    } catch (e) { setErr((e as Error).message || "백테스트를 하지 못했어요."); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <section className="card space-y-3">
        <div><b className="text-lg">🧪 거래정지 백테스트</b>
          <p className="text-sm leading-relaxed muted">정지가 풀리는 순간 <b>시장가로 샀다면</b>, 아래 조건으로 팔았을 때 결과예요. 5분봉으로 계산해서 <b>재개 뒤 첫 5분봉 시가</b>에 산 것으로 봐요(최대 5분 늦게).</p></div>
        <Chips label="어떤 정지" v={p.kind} set={set("kind")} opts={[["luld", "변동성 정지 (LULD)"], ["news", "뉴스·규제 정지"], ["all", "모두"]]} />
        <Chips label="정지 직전 흐름" v={p.dir} set={set("dir")} opts={[["up", "📈 오르다 멈춤"], ["down", "📉 내리다 멈춤"], ["any", "상관없음"]]} />
        <Chips label="몇 번째 정지" v={p.which} set={set("which")} opts={[["first", "그날 첫 정지만"], ["all", "정지 풀릴 때마다"]]} />
        <Chips label="정지 때 그날 상승률" v={p.gain} set={set("gain")} opts={[[0, "상관없음"], [20, "+20% 이상"], [50, "+50% 이상"], [100, "+100% 이상"]]} />
        <div className="grid grid-cols-2 gap-2">
          <Num label="목표 (익절)" v={p.tp} set={set("tp")} unit="+%" hint="0이면 목표 없음" />
          <Num label="손절" v={p.sl} set={set("sl")} unit="−%" hint="0이면 손절 없음" />
        </div>
        <Chips label="최대 보유 시간" v={p.hold} set={set("hold")} opts={[[0, "제한 없음"], [5, "5분"], [15, "15분"], [30, "30분"], [60, "1시간"]]} />
        <Chips label="그때까지 안 팔렸으면" v={p.exit} set={set("exit")} opts={[["close", "그날 종가"], ["nextOpen", "다음 날 시가"], ["nextClose", "다음 날 종가"]]} />
        <div className="grid grid-cols-2 gap-2">
          <Num label="미끄러짐 (살 때·팔 때)" v={p.slip} set={set("slip")} unit="%" hint="시장가라 불리하게 체결되는 만큼" />
          <Num label="최소 주가" v={p.price} set={set("price")} unit="$" hint="이보다 싼 종목은 빼요" />
        </div>
        <Chips label="기간" v={p.days} set={set("days")} opts={[[20, "최근 20거래일"], [40, "40거래일"], [60, "모두"]]} />
        <button className="btn btn-fill w-full" disabled={busy} onClick={run}>{busy ? "계산 중…" : "▶ 백테스트 돌리기"}</button>
        {err && <p className="text-sm text-[var(--red)]">{err}</p>}
      </section>

      {r && <>
        <section className="card">
          <div className="flex items-baseline justify-between"><b>결과</b><span className="text-xs muted">{prettyDate(r.from)} ~ {prettyDate(r.to)} · {r.days}거래일</span></div>
          {!r.n ? <p className="mt-2 text-sm muted">조건에 맞는 거래가 없어요. 조건을 넓혀 보세요.</p> : <>
            <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
              {[["거래", `${r.n}번`, ""], ["승률", `${Math.round(r.win * 100)}%`, ""], ["평균", signed(r.avg), cls(r.avg)], ["합계", signed(r.total, 0), cls(r.total)]].map(([k, v, c]) =>
                <div key={k} className="rounded-xl bg-[#f4f5f7] py-1.5"><div className="text-[0.7rem] muted">{k}</div><b className={`num ${c}`}>{v}</b></div>)}
            </div>
            <Curve c={r.curve} />
            <div className="mt-1 text-sm">
              {[["평균 이익 / 손실", `${signed(r.avgWin)} / ${signed(r.avgLoss)}`], ["손익비 (번 돈 ÷ 잃은 돈)", r.pf == null ? "–" : r.pf.toFixed(2)], ["가운데 값 (중앙값)", signed(r.med)],
                ["가장 좋은 / 나쁜 거래", `${signed(r.best)} / ${signed(r.worst)}`], ["가장 크게 빠진 폭 (누적)", signed(r.mdd, 0)]].map(([k, v]) =>
                <div key={k} className="flex justify-between gap-3 border-t border-[var(--line)] py-1.5"><span className="muted">{k}</span><b className="num text-right">{v}</b></div>)}
            </div>
            <p className="mt-1 text-xs muted">매번 같은 금액을 넣었다고 보고 % 를 더했어요. 수수료는 빠져 있어요.{r.skipped ? ` 장 마감 뒤 재개되는 등 계산할 수 없는 정지 ${r.skipped}건은 뺐어요.` : ""}</p>
          </>}
        </section>
        {r.n > 0 && <section className="card">
          <b>나눠 보기</b>
          <Table rows={[...r.whys.map(g => ({ ...g, name: `판 이유: ${g.name}` })), ...r.groups]} />
        </section>}
        {r.n > 0 && <section className="card">
          <div className="flex items-baseline justify-between"><b>거래 {r.trades.length < r.n ? `최근 ${r.trades.length}건` : `${r.n}건`}</b><span className="text-xs muted">누르면 그날 차트</span></div>
          {(all ? r.trades : r.trades.slice(0, 30)).map((t, i) => <button key={i} onClick={() => onOpen(t.t, t.date)} className="flex w-full items-center justify-between gap-2 border-t border-[var(--line)] py-1.5 text-left text-sm first-of-type:border-0">
            <span className="min-w-0"><b>{t.t}</b> <span className="text-xs muted">{t.date.slice(5).replace("-", "/")} {t.at} · {t.code} {t.no}번째{t.gain != null ? ` · 그날 ${t.gain > 0 ? "+" : ""}${t.gain}%` : ""}</span>
              <span className="block text-xs muted">${t.entry} → ${t.exit} · {t.why}</span></span>
            <b className={`shrink-0 num ${cls(t.ret)}`}>{signed(t.ret)}</b></button>)}
          {!all && r.trades.length > 30 && <button className="mt-1 w-full text-sm font-bold text-[var(--acc)]" onClick={() => setAll(true)}>더 보기 ({r.trades.length - 30}건)</button>}
        </section>}
      </>}
      <p className="card !bg-[var(--amber2)] text-sm leading-relaxed text-[#7a5413]">⚠️ 지난 결과일 뿐 앞날을 알려 주지 않아요. 5분봉이라 실제 체결값과 다를 수 있고, 재개 직후엔 호가가 크게 벌어져 미끄러짐이 훨씬 클 수 있어요. 무료 분봉 자료는 최근 약 2달치만 있어서, 그보다 앞은 볼 수 없어요(매일 밤 기록이 쌓여요).</p>
    </div>
  );
}

function Table({ rows }: { rows: G[] }) {
  return <table className="mt-1 w-full text-center text-sm num [&_td]:border-t [&_td]:border-[var(--line)] [&_td]:py-1.5 [&_td:first-child]:text-left">
    <thead><tr className="text-xs muted"><th className="text-left font-bold" /><th className="font-bold">거래</th><th className="font-bold">승률</th><th className="font-bold">평균</th></tr></thead>
    <tbody>{rows.map(g => <tr key={g.name}><td>{g.name}</td><td>{g.n}</td><td>{Math.round(g.win * 100)}%</td><td className={cls(g.avg)}>{signed(g.avg)}</td></tr>)}</tbody>
  </table>;
}

/** 누적 손익(% 합) 선 */
function Curve({ c }: { c: number[] }) {
  if (c.length < 2) return null;
  const W = 340, H = 90, lo = Math.min(0, ...c), hi = Math.max(0, ...c), Y = (v: number) => 6 + ((H - 12) * (hi - v)) / (hi - lo || 1), X = (i: number) => (W * i) / (c.length - 1);
  return <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full" role="img" aria-label="누적 손익 선">
    <line x1={0} x2={W} y1={Y(0)} y2={Y(0)} stroke="#c9ced6" strokeDasharray="3 3" />
    <polyline fill="none" stroke={c.at(-1)! >= 0 ? "var(--up)" : "var(--dn)"} strokeWidth={2} points={c.map((v, i) => `${X(i)},${Y(v)}`).join(" ")} />
    <text x={2} y={12} fontSize={10} fill="#6b7280">누적 {c.at(-1)! > 0 ? "+" : ""}{c.at(-1)}%</text>
  </svg>;
}
