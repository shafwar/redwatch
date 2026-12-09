import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Empty, Still } from "@/components/surface";
import { FrameComparison } from "@/components/frame-comparison";
import { PipelineSequence, type PipelineStep } from "@/components/pipeline-sequence";
import { RecordedTrace } from "@/components/recorded-trace";
import { research } from "@/lib/data";
import { classTones, labels, seconds } from "@/lib/presentation";
import type { Experiment, Point, VehicleBox } from "@/lib/schema";
export const metadata = { title: "Methodology" };

const observations = [
  ["Vehicle detection", "YOLO11n", "Locates cars, motorcycles, buses, and trucks in recorded frames."],
  ["Multi-object tracking", "ByteTrack", "Associates vehicle detections across frames with persistent tracker IDs."],
  ["Traffic signal recognition", "OpenCV + RedWatch", "Thresholds HSV colors in the calibrated signal crop and confirms recurring observations."],
];
const decisions = [
  ["Dual-line spatial analysis", "RedWatch", "Checks directional movement of the vehicle’s estimated ground-contact point across each calibrated line."],
  ["Temporal validation", "RedWatch", "Checks that A and B were crossed in order, during the same confirmed red phase, with continuous tracking evidence."],
  ["Context-aware classification", "RedWatch", "Separates compliant behavior, stop-line encroachment, suspected red-light running, and unknown outcomes."],
];

function EvidenceWindow({ src, size, crop, box, label }: {
  src: string; size: Point; crop?: [number, number, number, number]; box?: VehicleBox; label: string;
}) {
  return <svg className="evidence-window" viewBox={(crop ?? [0, 0, ...size]).join(" ")} role="img" aria-label={label}>
    <image href={src} width={size[0]} height={size[1]} />
    {box && <rect x={box[0]} y={box[1]} width={box[2] - box[0]} height={box[3] - box[1]}
      fill="none" stroke="var(--red)" vectorEffect="non-scaling-stroke" strokeWidth="2" />}
  </svg>;
}

function cropBox([left, top, right, bottom]: VehicleBox): [number, number, number, number] {
  const padding = (right - left) * .18;
  return [left - padding, top - padding, right - left + 2 * padding, bottom - top + 2 * padding];
}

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

export default async function MethodologyPage() {
  const { experiments } = await research();
  const scene = experiments.find((item) => item.id === "daylight");
  const frame = scene?.comparisonFrame;
  const entry = scene?.crossings.find((item) => item.line === "B" && item.frame === frame?.excerptFrame);
  const stop = scene?.crossings.find((item) => item.line === "A" && item.trackingId === entry?.trackingId);
  const decision = scene?.events.find((item) => item.trackingId === entry?.trackingId);
  const opening = scene?.openingEvidence;
  const observation = opening?.observation;
  const size = scene?.size;
  const track = scene?.events.find((item) => item.id === opening?.eventId);
  const snapshots = scene?.evidence.filter((item) => item.eventId === track?.id && item.src) ?? [];
  const contact: Point | null = entry && size ? [entry.point[0] / size[0], entry.point[1] / size[1]] : null;
  const missing = <Empty>Recorded evidence for this stage is unavailable.</Empty>;
  const detected = opening && observation && size && opening.boxes[observation.frame]
    ? <figure className="detection-plate">
      <EvidenceWindow src={observation.src} size={size} label="Recorded frame with the saved vehicle detection box" box={opening.boxes[observation.frame]} />
      <div className="detection-fragment"><EvidenceWindow src={observation.src} size={size} label="Detected vehicle detail"
        box={opening.boxes[observation.frame]} crop={cropBox(opening.boxes[observation.frame])} /></div>
      <figcaption className="figure-label">Recorded frame {observation.frame} · saved vehicle box</figcaption>
    </figure> : missing;
  const tracked = opening && observation && size && track ? <figure className="tracked-plate">
    <div>{[observation, ...snapshots].map(({ frame, src }) => {
      const box = opening.boxes[frame];
      return src && box ? <div key={frame}>
        <EvidenceWindow src={src} size={size} crop={cropBox(box)} label={`Recorded position of track ${track.trackingId} at frame ${frame}`} />
        <span className="figure-label">Frame {frame}</span>
      </div> : null;
    })}</div>
    <figcaption className="figure-label">Track {track.trackingId} · saved positions at selected frames</figcaption>
  </figure> : missing;
  const signal = observation && scene?.calibration && size ? <figure className="signal-plate">
    <EvidenceWindow src={observation.src} size={size} label="Original intersection frame" />
    <div><EvidenceWindow src={observation.src} size={size} crop={scene.calibration.roi} label="Calibrated traffic signal crop" />
      <span className="figure-label">Signal crop</span></div>
    <figcaption className="figure-label">Recorded frame {observation.frame} · calibrated region</figcaption>
  </figure> : missing;
  const geometry = scene?.calibration ? <figure className="method-geometry">
    <Geometry calibration={scene.calibration} contact={contact} />
    <figcaption className="figure-label">Spatial schematic · calibrated stop line A / virtual entry boundary B</figcaption>
  </figure> : missing;
  const timing = scene && stop && entry && decision?.decisionTime != null ? <figure className="method-timing">
    <RecordedTrace stop={stop} entry={entry} decision={decision.decisionTime} signals={scene.signals} />
    <dl className="evidence-clock" aria-label="Recorded excerpt times">
      <div><dt className="line-a">Line A · {stop.stabilized.toLowerCase()}</dt><dd>{seconds(stop.observed)}</dd></div>
      <div><dt className="line-b">Line B · {entry.stabilized.toLowerCase()}</dt><dd>{seconds(entry.observed)}</dd></div>
      <div><dt>Final decision</dt><dd>{seconds(decision.decisionTime)}</dd></div>
    </dl>
    <figcaption className="figure-label">Recorded signal and crossing times</figcaption>
  </figure> : missing;
  const classified = track && snapshots.length ? <figure className="classified-plate">
    <div>{snapshots.map((item) => {
      const state = track.transitions.findLast((step) => step.frame <= item.frame);
      const outcome = state?.to ?? "UNKNOWN";
      return <div key={item.frame}>
        <Still src={item.src!} alt={`Annotated daylight excerpt, frame ${item.frame}`} />
        <strong className={`tone-${classTones[outcome]}`}>{labels[outcome]}</strong>
        <span className="figure-label">{state?.status ?? "No recorded classification"} · {seconds(item.time)}</span>
      </div>;
    })}</div>
    <figcaption className="figure-label">Recorded classification sequence · Track {track.trackingId}</figcaption>
  </figure> : missing;
  const visuals = [detected, tracked, signal, geometry, timing, classified];
  const steps: PipelineStep[] = [...observations, ...decisions].map(([title, tool, description], index) => ({
    title, tool, description, figure: visuals[index],
  }));

  return <div className="methodology-page">
    <header className="publication-header method-header">
      <p className="eyebrow">Methodology</p>
      <h1>From pixels<br />to a decision</h1>
      <div className="publication-deck"><p>RedWatch reads the signal, estimates each vehicle’s contact with the road, and checks its movement across two calibrated boundaries.</p></div>
    </header>
    <PipelineSequence steps={steps} />
    <section className="method-demonstration" aria-labelledby="comparison-title">
      <figure className="method-frames">
        <p className="figure-label">Recorded evidence · matched frames</p>
        {frame ? <FrameComparison frame={frame} /> : <Empty>A matched original and annotated frame is unavailable.</Empty>}
        {scene && <figcaption><span>{frame ? `Same frame · original ${frame.originalFrame} / excerpt ${frame.excerptFrame}` : scene.name}</span>
          <Link href={`/experiments/${scene.id}${frame ? `#frame-${frame.excerptFrame}` : ""}`} className="editorial-link">{frame ? "Inspect frame" : "Open experiment"} <ArrowUpRight size={15} /></Link></figcaption>}
      </figure>
      <div className="frame-notes">
        <h2 id="comparison-title">Read the overlays</h2>
        <p>The split view aligns the original frame with the recorded annotations. The vehicle box, road-contact estimate, and calibrated boundaries are visible on the annotated side.</p>
        <dl className="geometry-key">
          <div><dt className="line-a">A</dt><dd>Calibrated stop line</dd></div>
          <div><dt className="line-b">B</dt><dd>Virtual intersection-entry boundary</dd></div>
        </dl>
      </div>
    </section>

    <section className="method-notes">
      <div>
        <div className="section-heading"><h2>Why two lines?</h2></div>
        <p><strong>Line A</strong> marks the stop line. <strong>Line B</strong> marks a virtual entry boundary. The baseline uses A on confirmed red. RedWatch also requires an ordered B crossing and continuous red-phase and tracking evidence.</p>
        <div className="section-heading"><h2>Related academic work</h2></div>
        <p><strong>Li et al. (2026), CVPR.</strong> OA-SORT addresses tracking errors caused by partial occlusion. This matters for RedWatch because the two crossings must be attributable to the same vehicle. <a className="text-link" href="https://arxiv.org/abs/2603.06034">Occlusion-Aware SORT: Observing Occlusion for Robust Multi-Object Tracking</a></p>
        <p><strong>Ma et al. (2026), CVPR.</strong> DriveCombo benchmarks how driving models reason about traffic rules in combination. In RedWatch’s narrower CCTV task, crossing order and signal phase together distinguish a stop-line encroachment from suspected red-light running. <a className="text-link" href="https://arxiv.org/abs/2603.01637">DriveCombo: Benchmarking Compositional Traffic Rule Reasoning in Autonomous Driving</a></p>
        <p>RedWatch implements YOLO11n detection, ByteTrack tracking, OpenCV HSV segmentation, dual-line spatial analysis, and a deterministic finite-state machine for temporal classification. OA-SORT and DriveCombo are research references. The implementation and evaluation use the RedWatch pipeline described above.</p>
      </div>
      <div>
        <div className="section-heading"><h2>Research limits</h2></div>
        <p>Both methods replay the same frozen observations. Original-frame visual anchors identify scored episodes. Unmatched positives remain in the scoring denominator.</p>
        <p>Nighttime bloom, occlusion, perspective, and tracker ID switches can affect the evidence. The boundary is a research convention. The annotations have no independent human verification or held-out camera split.</p>
        <ul className="source-list" aria-label="Implementation and footage sources">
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
