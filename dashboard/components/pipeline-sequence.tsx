"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";

export interface PipelineStep {
  title: string;
  tool: string;
  description: string;
  figure: ReactNode;
}

export function PipelineSequence({ steps }: { steps: PipelineStep[] }) {
  const [index, setIndex] = useState(0);
  const step = steps[index];

  return <section className="method-sequence" aria-labelledby="pipeline-title">
    <div className="plate-rail"><h2 id="pipeline-title">Processing pipeline</h2><p>Daylight excerpt</p></div>
    <div className="pipeline-nav" role="group" aria-label="Pipeline stages">
      {steps.map(({ title }, position) => <button key={title} aria-controls="pipeline-plate" aria-pressed={position === index} type="button" onClick={() => setIndex(position)}>
        <span aria-hidden="true">{String(position + 1).padStart(2, "0")}</span>{title}
      </button>)}
    </div>
    <span className="sr-only" role="status">Stage {index + 1} of {steps.length}. {step.title}.</span>
    <div className="pipeline-plate" id="pipeline-plate">
      <div className="pipeline-image computational-grid" key={step.title}>{step.figure}</div>
      <div className="pipeline-text">
        <div className="pipeline-step-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}<span> / {String(steps.length).padStart(2, "0")}</span></div>
        <div>
          <p className="figure-label">{step.tool}</p>
          <h3>{step.title}</h3>
          <p>{step.description}</p>
        </div>
      </div>
    </div>
    <div className="pipeline-transport">
      <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}><ArrowLeft aria-hidden="true" size={17} /> Previous stage</button>
      <button type="button" disabled={index === steps.length - 1} onClick={() => setIndex(index + 1)}>Next stage <ArrowRight aria-hidden="true" size={17} /></button>
    </div>
  </section>;
}
