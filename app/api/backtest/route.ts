// GET /api/backtest?days=40&kind=luld&which=first&dir=up&gain=0&price=1&slip=0.5&tp=10&sl=5&hold=0&exit=close → 거래정지 재개 매수 백테스트
import { backtest, DEFAULTS, type Params } from "@/lib/backtest";
export const maxDuration = 60;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams, n = (k: string, lo: number, hi: number, def: number) => { const v = Number(q.get(k)); return Number.isFinite(v) && q.get(k) !== null ? Math.min(hi, Math.max(lo, v)) : def; };
  const pick = <T extends string>(k: string, ok: readonly T[], def: T): T => (ok as readonly string[]).includes(q.get(k) ?? "") ? (q.get(k) as T) : def;
  const p: Params = {
    days: n("days", 5, 60, DEFAULTS.days), kind: pick("kind", ["luld", "news", "all"], DEFAULTS.kind), which: pick("which", ["first", "all"], DEFAULTS.which),
    dir: pick("dir", ["up", "down", "any"], DEFAULTS.dir), gain: n("gain", 0, 1000, DEFAULTS.gain), price: n("price", 0, 1000, DEFAULTS.price), slip: n("slip", 0, 10, DEFAULTS.slip),
    tp: n("tp", 0, 500, DEFAULTS.tp), sl: n("sl", 0, 100, DEFAULTS.sl), hold: n("hold", 0, 390, DEFAULTS.hold), exit: pick("exit", ["close", "nextOpen", "nextClose"], DEFAULTS.exit),
  };
  try { return Response.json({ params: p, ...(await backtest(p)) }); }
  catch (e) { console.error(e); return Response.json({ error: "백테스트 중 문제가 생겼어요." }, { status: 500 }); }
}
