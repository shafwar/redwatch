"use client";

import { useState, type CSSProperties } from "react";
import { ChevronsLeftRight } from "lucide-react";
import { Still } from "@/components/surface";
import type { Experiment } from "@/lib/schema";

export function FrameComparison({ frame }: { frame: NonNullable<Experiment["comparisonFrame"]> }) {
  const [split, setSplit] = useState(50);

  return <>
    <div className="comparison-stage" style={{ "--split": `${split}%` } as CSSProperties}>
      <Still src={frame.annotated} alt="RedWatch tracking and crossing overlays on the daylight intersection" />
      <div className="comparison-raw">
        <Still src={frame.raw} alt="Original daylight frame showing the same vehicles at the same instant" />
      </div>
      <span className="comparison-divider" aria-hidden="true"><ChevronsLeftRight size={18} strokeWidth={1.5} /></span>
      <input type="range" min={0} max={100} value={split}
        aria-label="Before and after frame comparison"
        aria-valuetext={`${split}% original, ${100 - split}% annotated`}
        aria-describedby="comparison-instructions"
        onChange={(event) => setSplit(event.currentTarget.valueAsNumber)} />
    </div>
    <div className="comparison-key" id="comparison-instructions">
      <span>Original</span><span>Drag or use arrow keys</span><span>Annotated</span>
    </div>
  </>;
}
