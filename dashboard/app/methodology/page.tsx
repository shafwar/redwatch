import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Empty } from "@/components/surface";
import { FrameComparison } from "@/components/frame-comparison";
import { research } from "@/lib/data";
import { seconds } from "@/lib/presentation";
import type { Crossing, Experiment, Point } from "@/lib/schema";
export const metadata = { title: "Methodology" };

const observations = [
  ["Vehicle detection", "YOLO11n", "Locates cars, motorcycles, buses, and trucks in recorded frames."],
  ["Multi-object tracking", "ByteTrack", "Associates vehicle detections across frames with persistent tracker IDs."],
  ["Traffic signal recognition", "OpenCV + RedWatch", "Thresholds HSV colors in the calibrated signal crop and confirms recurring observations."],
];
const decisions = [
  ["Dual-line spatial analysis", "RedWatch", "Checks directional movement of the vehicle’s estimated ground-contact point across each calibrated line."],
  ["Temporal validation", "RedWatch", "Checks the ordered crossings against the original signal samples and continuous tracking evidence."],
  ["Context-aware classification", "RedWatch", "Separates compliant behavior, stop-line encroachment, suspected red-light running, and unknown outcomes."],
];

const groups = [
  { title: "Shared observations", steps: observations },
  { title: "RedWatch decision logic", steps: decisions },
];

function Geometry({ calibration, contact }: { calibration: NonNullable<Experiment["calibration"]>; contact: Point | null }) {
  const { approach, lines } = calibration;
  const all = [...approach, ...lines.A, ...lines.B];
  const minX = Math.min(...all.map(([x]) => x));
  const minY = Math.min(...all.map(([, y]) => y));
  const spanX = Math.max(...all.map(([x]) => x)) - minX || 1;
  const spanY = Math.max(...all.map(([, y]) => y)) - minY || 1;
  const point = ([x, y]: Point) => [(x - minX) / spanX * 233 + 21, (y - minY) / spanY * 65 + 14];
  const shape = approach.map((p) => point(p).join(",")).join(" ");
  const sample = contact && point(contact);
  return <svg className="geometry" viewBox="0 0 350 222" role="img" aria-label="Exploded schematic of the calibrated approach, Lines A and B, and the contact point at the observed entry crossing">
    {[...approach, ...(contact ? [contact] : [])].map((p, index) => {
      const [x, y] = point(p);
      return <line key={index} x1={x} x2={x} y1={y + 14} y2={y + 128} stroke="var(--control-border)" strokeDasharray="3 4" />;
    })}
    <g transform="translate(0 128)">
      <polygon points={shape} fill="var(--muted)" stroke="var(--quiet)" />
      <path d="M246 57H276" stroke="var(--quiet)" />
      <text x="280" y="54" fill="var(--quiet)">Approach<tspan x="280" dy="12">polygon</tspan></text>
    </g>
    <g transform="translate(0 70)">
      <polygon points={shape} fill="none" stroke="var(--control-border)" />
      {(["A", "B"] as const).map((line) => {
        const [[x1, y1], [x2, y2]] = lines[line].map(point);
        return <g key={line} className={`line-${line.toLowerCase()}`} fill="currentColor">
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth="2"/>
          <circle cx={x1} cy={y1} r="2.5"/><circle cx={x2} cy={y2} r="2.5"/>
          <text x={Math.max(x1, x2) + 7} y={(x1 > x2 ? y1 : y2) + 3}>{line}</text>
        </g>;
      })}
      <path d="M256 48H276" stroke="var(--quiet)" />
      <text x="280" y="45" fill="var(--quiet)">Calibrated<tspan x="280" dy="12">lines</tspan></text>
    </g>
    {sample && <g transform="translate(0 14)">
      <polygon points={shape} fill="none" stroke="var(--control-border)" />
      <path d={`M${sample[0]} ${sample[1]}H276`} stroke="var(--red)" strokeDasharray="3 4" />
      <circle cx={sample[0]} cy={sample[1]} r="6" fill="var(--background)" stroke="var(--red)" />
      <circle cx={sample[0]} cy={sample[1]} r="2" fill="var(--red)" />
      <text x="280" y={sample[1] - 3} fill="var(--red)">Contact<tspan x="280" dy="12">point</tspan></text>
    </g>}
  </svg>;
}

function DecisionTrace({ stop, entry, decision, signals }: {
  stop: Crossing; entry: Crossing; decision: number; signals: Experiment["signals"];
}) {
  const start = Math.max(0, stop.observed - 0.25);
  const end = decision + 0.25;
  const x = (time: number) => 12 + (time - start) / (end - start) * 296;
  return <figure className="decision-trace">
    <svg viewBox="0 0 320 82" role="img" aria-label="Data-derived timeline of observed crossings and the later final decision">
      <path d="M12 42H308" stroke="var(--control-border)" />
      {signals.filter((span) => span.start < end && span.end > start).map((span) => {
        const left = x(Math.max(start, span.start));
        return <rect key={span.start} x={left} y={39} width={x(Math.min(end, span.end)) - left} height={6}
          className={`phase-fill phase-${span.stabilized.toLowerCase()}`} />;
      })}
      {[stop, entry].map((crossing) => <g key={crossing.line} transform={`translate(${x(crossing.observed)}, 0)`}
        className={`line-${crossing.line.toLowerCase()}`}>
        <line x1="0" y1="25" x2="0" y2="42" stroke="currentColor" />
        <circle cy="42" r="4" fill="var(--background)" stroke="currentColor" strokeWidth="2" />
        <text y="19" textAnchor="middle" fill="currentColor">{crossing.line}</text>
      </g>)}
      <g transform={`translate(${x(decision)}, 42)`}>
        <path d="M0 -5 5 0 0 5 -5 0Z" fill="var(--foreground)" />
        <path d="M0 5V15" stroke="var(--foreground)" />
        <text y="30" textAnchor="middle" fill="var(--foreground)">Decision</text>
      </g>
    </svg>
    <figcaption>Daylight excerpt · stabilized signal and recorded milestones</figcaption>
  </figure>;
}

export default async function MethodologyPage() {
  const { experiments } = await research();
  const scene = experiments.find((item) => item.id === "daylight");
  const frame = scene?.comparisonFrame;
  const entry = scene?.crossings.find((item) => item.line === "B" && item.frame === frame?.excerptFrame);
  const stop = scene?.crossings.find((item) => item.line === "A" && item.trackingId === entry?.trackingId);
  const decision = scene?.events.find((item) => item.trackingId === entry?.trackingId);
  return <div className="methodology-page">
    <header className="publication-header method-header">
      <p className="eyebrow">Methodology</p>
      <h1>From pixels<br />to a decision</h1>
      <div className="publication-deck"><p>RedWatch reads the signal, estimates each vehicle’s contact with the road, and checks its movement across two calibrated boundaries.</p></div>
    </header>
    <div className="method-demonstration">
      <figure className="method-frames">
        <p className="figure-label">Figure 01 · Recorded evidence</p>
        {frame ? <FrameComparison frame={frame} /> : <Empty>A matched original and annotated frame is unavailable.</Empty>}
        {scene && <figcaption><span>{frame ? `Same frame · original ${frame.originalFrame} / excerpt ${frame.excerptFrame}` : scene.name}</span>
          <Link href={`/experiments/${scene.id}${frame ? `#frame-${frame.excerptFrame}` : ""}`} className="editorial-link">{frame ? "Inspect frame" : "Open experiment"} <ArrowUpRight size={15} /></Link></figcaption>}
      </figure>
      <section className="frame-notes" aria-labelledby="read-frame-title">
        <p className="figure-label">Figure 02 · Spatial schematic</p>
        <h2 id="read-frame-title">Two boundaries</h2>
        {scene?.calibration && <figure>
          <Geometry calibration={scene.calibration}
            contact={entry && scene.size ? [entry.point[0] / scene.size[0], entry.point[1] / scene.size[1]] : null} />
          <figcaption className="geometry-caption">Daylight calibration · layers separated for clarity</figcaption>
        </figure>}
        <dl className="geometry-key">
          <div><dt className="line-a">A</dt><dd>Calibrated stop line</dd></div>
          <div><dt className="line-b">B</dt><dd>Virtual intersection-entry boundary</dd></div>
        </dl>
      </section>
    </div>

    {scene && stop && entry && decision?.decisionTime != null && <section className="temporal-plate" aria-labelledby="temporal-title">
      <div className="temporal-intro">
        <p className="figure-label">Figure 03 · Recorded timeline</p>
        <h2 id="temporal-title">One confirmed red phase</h2>
        <p>The tracker’s ground-contact estimate crosses A, then B. The final classification is recorded after Line B is confirmed.</p>
      </div>
      <div className="temporal-data">
        <DecisionTrace stop={stop} entry={entry} decision={decision.decisionTime} signals={scene.signals} />
        <dl className="evidence-clock" aria-label="Recorded excerpt times">
          <div><dt><span className="line-a">Line A</span> · {stop.stabilized.toLowerCase()}</dt><dd>{seconds(stop.observed)}</dd></div>
          <div><dt><span className="line-b">Line B</span> · {entry.stabilized.toLowerCase()}</dt><dd>{seconds(entry.observed)}</dd></div>
          <div><dt>Final decision</dt><dd>{seconds(decision.decisionTime)}</dd></div>
        </dl>
      </div>
    </section>}

    <section className="pipeline-section" aria-labelledby="pipeline-title">
      <div className="section-heading"><h2 id="pipeline-title">Processing pipeline</h2><p>Observation → decision</p></div>
      <div className="pipeline-flow">
        {groups.map(({ title, steps }, group) =>
          <div className={`pipeline-group ${group ? "decision-group" : ""}`} key={title}>
            <h3>{title}</h3>
            <ol className="pipeline" start={group * 3 + 1}>
              {steps.map(([name, tool, description], index) => <li key={name}>
                <span className="pipeline-index" aria-hidden="true">{String(group * 3 + index + 1).padStart(2, "0")}</span>
                <div><h4>{name}</h4><span className="tool-label">{tool}</span><p>{description}</p></div>
              </li>)}
            </ol>
          </div>
        )}
      </div>
    </section>

    <section className="method-notes">
      <div>
        <div className="section-heading"><h2>Why two lines?</h2></div>
        <p><strong>Line A</strong> marks the stop line. <strong>Line B</strong> marks a virtual entry boundary. The baseline uses A on confirmed red. RedWatch also requires an ordered B crossing and continuous red-phase and tracking evidence.</p>
      </div>
      <div>
        <div className="section-heading"><h2>Research limits</h2></div>
        <p>Both methods replay the same frozen observations. Original-frame visual anchors identify scored episodes. Unmatched positives remain in the scoring denominator.</p>
        <p>Nighttime bloom, occlusion, perspective, and tracker ID switches can affect the evidence. The boundary is a research convention. The annotations have no independent human verification or held-out camera split.</p>
        <ul className="source-list" aria-label="Source attribution">
          {[
            ["Ultralytics YOLO11", "https://docs.ultralytics.com/models/yolo11/"],
            ["ByteTrack", "https://github.com/ifzhang/ByteTrack"],
            ["OpenCV color spaces", "https://docs.opencv.org/4.x/df/d9d/tutorial_py_colorspaces.html"],
            ["Original footage reference", "https://www.youtube.com/watch?v=TR-C8egkjP8"],
          ].map(([name, href]) => <li key={href}><a href={href} target="_blank" rel="noreferrer">{name}<ArrowUpRight size={14} /></a></li>)}
        </ul>
      </div>
    </section>
  </div>;
}
