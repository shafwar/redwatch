"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, RotateCcw } from "lucide-react";
import { Still } from "@/components/surface";
import { seconds } from "@/lib/presentation";
import type { Signal, SignalSpan, VehicleBox } from "@/lib/schema";

export interface EvidenceStage {
  title: string;
  description: string;
  src: string;
  frame: number;
  time: number;
  box?: VehicleBox;
}

interface Props {
  sceneId: string;
  sceneName: string;
  track: number | null;
  size: [number, number];
  stages: EvidenceStage[];
  signals: SignalSpan[];
}

const number = (value: number) => String(value).padStart(2, "0");

function VehicleCrop({ stage, size }: { stage: EvidenceStage; size: Props["size"] }) {
  if (!stage.box) return null;
  const [left, top, right, bottom] = stage.box;
  const pad = (right - left) * .18;
  return <figure className="exhibition-crop">
    <svg viewBox={`${left - pad} ${top - pad} ${right - left + 2 * pad} ${bottom - top + 2 * pad}`}
      preserveAspectRatio="xMidYMid slice" role="img" aria-label={`Vehicle detail from excerpt frame ${stage.frame}`}>
      <image href={stage.src} width={size[0]} height={size[1]} />
    </svg>
    <figcaption>Vehicle detail <span>F{String(stage.frame).padStart(3, "0")}</span></figcaption>
  </figure>;
}

function SignalTrace({ stages, stage, signals }: Pick<Props, "stages" | "signals"> & { stage: EvidenceStage }) {
  const end = (stages.at(-1)?.time ?? 0) + .24;
  const start = Math.max(0, stages[0].time - .24);
  const position = (time: number) => 8 + (time - start) / (end - start) * 164;
  const signal: Signal | undefined = signals.find(({ start, end }) => stage.time >= start && stage.time < end)?.stabilized;
  return <figure className="exhibition-trace">
    <figcaption>Stabilized signal</figcaption>
    <svg viewBox="0 0 180 50" role="img" aria-label={`Stabilized signal ${signal?.toLowerCase() ?? "unavailable"} at ${seconds(stage.time)}`}>
      <path d="M8 11H172M8 23H172M8 35H172" stroke="#353535" strokeWidth="1" />
      {signals.filter((span) => span.start < end && span.end > start).map((span) => {
        const left = position(Math.max(start, span.start));
        return <rect key={span.start} x={left} y="21" height="4" width={position(Math.min(end, span.end)) - left}
          className={`phase-${span.stabilized.toLowerCase()}`} />;
      })}
      {Array.from(new Set(stages.map(({ time }) => time))).map((time) =>
        <circle key={time} cx={position(time)} cy="23" r="2.5" fill="#000" stroke="#fff" />)}
      <path d={`M${position(stage.time)} 6V40`} stroke="#fff" />
      <path d="M8 40v4m41-4v4m41-4v4m41-4v4m41-4v4" stroke="#777" />
    </svg>
    <div><span className={signal?.toLowerCase()}>{signal ?? "Unavailable"}</span><time>{seconds(stage.time)}</time></div>
  </figure>;
}

export function EvidenceSequence({ sceneId, sceneName, track, size, stages, signals }: Props) {
  const [index, setIndex] = useState(0);
  const stage = stages[index];
  const last = index === stages.length - 1;
  const inspect = `/experiments/${sceneId}${stage ? `#frame-${stage.frame}` : ""}`;

  return <section className="exhibition" aria-labelledby="overview-title">
    <div className="exhibition-index">
      <p>Independent computer vision study</p>
      <span>{sceneName}</span>
    </div>
    <div className="exhibition-stage">
      <div className="exhibition-field" aria-hidden="true" />
      {stage && <div className="exhibition-shot" key={stage.src}>
        <Still src={stage.src} alt={`${stage.title} in ${sceneName}, excerpt frame ${stage.frame}`} eager />
      </div>}
      {stage && index === 1 && stage.box && <svg className="exhibition-detection" viewBox={`0 0 ${size.join(" ")}`}
        preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <rect x={stage.box[0]} y={stage.box[1]} width={stage.box[2] - stage.box[0]} height={stage.box[3] - stage.box[1]}
          fill="none" stroke="var(--red)" strokeWidth="3" />
      </svg>}
      <h1 className="exhibition-title" id="overview-title"><span>Beyond</span>{" "}<span>The</span>{" "}<span>Signal</span></h1>
      {stage && <VehicleCrop stage={stage} size={size} />}
      {stage && <SignalTrace stages={stages} stage={stage} signals={signals} />}
      {stages.length > 1 && <button className="exhibition-dial" type="button"
        aria-label={last ? "Restart evidence sequence" : `Advance to ${stages[index + 1].title}`}
        onClick={() => setIndex(last ? 0 : index + 1)}>
        <svg viewBox="0 0 160 160" aria-hidden="true">
          <circle cx="80" cy="80" r="78" fill="#000" stroke="#3a3a3a" />
          <circle cx="80" cy="80" r="63" fill="none" stroke="#777" />
          <circle cx="80" cy="80" r="53" fill="none" stroke="#3a3a3a" />
          {Array.from({ length: 48 }, (_, tick) => <line key={tick} x1="80" y1="6" x2="80" y2={tick % 4 === 0 ? 16 : 11}
            transform={`rotate(${tick * 7.5} 80 80)`} stroke={tick < (index + 1) / stages.length * 48 ? "var(--red)" : "#777"}
            strokeWidth={tick % 4 === 0 ? 2 : 1} />)}
          <circle className="dial-arc" cx="80" cy="80" r="63" fill="none" stroke="var(--red)" strokeWidth="2"
            pathLength="100" strokeDasharray={`${(index + 1) / stages.length * 100} 100`} transform="rotate(-90 80 80)" />
        </svg>
        <span className="dial-center">{last ? <RotateCcw aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
          <span>{number(index + 1)} / {number(stages.length)}</span>
        </span>
        <span className="dial-caption">{last ? "Replay sequence" : "Advance sequence"}</span>
      </button>}
    </div>
    {stage && <div className="exhibition-controls">
      {stages.length > 1 && <div className="exhibition-steps" role="group" aria-label="Evidence sequence">
        {stages.map(({ title }, step) => <button type="button" key={title} aria-pressed={step === index} onClick={() => setIndex(step)}>
          <span aria-hidden="true">{number(step + 1)}</span>{title}
        </button>)}
      </div>}
      <div className="exhibition-readout">
        <div role="status" aria-atomic="true">
          <p className="exhibition-clock">{track !== null && `Track ${track} / `}Excerpt f{stage.frame} / {seconds(stage.time)}</p>
          <p>{stage.description}</p>
        </div>
        <Link href={inspect} className="exhibition-entry">Inspect frame <ArrowUpRight size={18} aria-hidden="true" /></Link>
      </div>
    </div>}
    {!stage && <div className="exhibition-readout"><p>The recorded evidence is unavailable.</p>
      <Link href={inspect} className="exhibition-entry">Open experiment <ArrowUpRight size={18} aria-hidden="true" /></Link></div>}
  </section>;
}
