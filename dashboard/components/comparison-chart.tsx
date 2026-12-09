"use client";

import { useState } from "react";
import type { Metrics } from "@/lib/schema";
import { methodNames, percent } from "@/lib/presentation";

const metrics = [
  ["precision", "Precision"],
  ["recall", "Recall"],
  ["f1", "F1 score"],
  ["accuracy", "Accuracy"],
] as const;

export function ComparisonChart({ rows }: { rows: Metrics[] }) {
  const baseline = rows.find((row) => row.method === "single_line");
  const redwatch = rows.find((row) => row.method === "redwatch");
  const [selected, setSelected] = useState<(typeof metrics)[number][0]>("precision");

  return <div className="metric-profile">
    <div className="profile-scale" aria-hidden="true"><span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span></div>
    <div role="group" aria-label="Inspect a comparison metric">
      {metrics.map(([key, name]) => {
        const from = baseline?.[key];
        const to = redwatch?.[key];
        return <button type="button" key={key} className="profile-row" aria-pressed={selected === key} onClick={() => setSelected(key)}>
          <span>{name}</span>
          <svg viewBox="0 0 408 28" preserveAspectRatio="none" aria-hidden="true">
            <path d="M4 9H404M4 19H404" stroke="var(--border)" />
            <path d="M4 0V28M104 0V28M204 0V28M304 0V28M404 0V28" stroke="var(--border)" />
            {from != null && to != null && <path d={`M${from * 400 + 4} 9 ${to * 400 + 4} 19`} stroke="var(--control-border)" />}
            {from != null && <rect x={from * 400} y="5" width="8" height="8" fill="var(--chart-baseline)" />}
            {to != null && <circle cx={to * 400 + 4} cy="19" r="4" fill="var(--chart-redwatch)" />}
          </svg>
        </button>;
      })}
    </div>
    <dl className="profile-values" aria-live="polite">
      {[baseline, redwatch].map((row, index) => <div key={index}>
        <dt>{methodNames[index === 0 ? "single_line" : "redwatch"]}</dt><dd>{percent(row?.[selected])}</dd>
      </div>)}
    </dl>
  </div>;
}
