import type { Crossing, SignalSpan } from "@/lib/schema";

export function RecordedTrace({ stop, entry, decision, signals }: {
  stop: Crossing;
  entry: Crossing;
  decision: number | null;
  signals: SignalSpan[];
}) {
  const start = Math.max(0, Math.min(stop.observed, entry.observed) - .28);
  const end = Math.max(stop.observed, entry.observed, decision ?? 0) + .28;
  const x = (time: number) => 22 + (time - start) / (end - start) * 456;
  return <svg className="recorded-trace" viewBox="0 0 500 94" role="img"
    aria-label="Recorded timeline of the stabilized traffic signal, observed Line A and B crossings, and final decision">
    <path d="M22 19V72M98 19V72M174 19V72M250 19V72M326 19V72M402 19V72M478 19V72M22 30H478M22 48H478M22 66H478" stroke="var(--border)" fill="none" />
    {signals.filter((span) => span.start < end && span.end > start).map((span) => {
      const left = x(Math.max(start, span.start));
      return <rect key={span.start} x={left} y="43" width={x(Math.min(end, span.end)) - left} height="10"
        className={`phase-${span.stabilized.toLowerCase()}`} />;
    })}
    {[stop, entry].map((crossing) => <g key={crossing.line} transform={`translate(${x(crossing.observed)} 0)`}
      className={`line-${crossing.line.toLowerCase()}`}>
      <path d="M0 28V48" stroke="currentColor" />
      <circle cy="48" r="5.5" fill="#000" stroke="currentColor" strokeWidth="2" />
      <text y="23" textAnchor="middle" fill="currentColor">{crossing.line}</text>
    </g>)}
    {decision !== null && <g transform={`translate(${x(decision)} 48)`} fill="var(--foreground)">
      <path d="M0 -6 6 0 0 6 -6 0Z" />
      <path d="M0 7V20" stroke="var(--foreground)" />
      <text y="37" x="0" textAnchor="middle">Decision</text>
    </g>}
  </svg>;
}
