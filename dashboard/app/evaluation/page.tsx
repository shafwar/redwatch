import Link from "next/link";
import { ArrowRight, ArrowUpRight, Download } from "lucide-react";
import { ComparisonChart } from "@/components/comparison-chart";
import { RecordedTrace } from "@/components/recorded-trace";
import { Empty, Still } from "@/components/surface";
import { research } from "@/lib/data";
import { human, methodNames, percent, seconds } from "@/lib/presentation";
import type { Metrics } from "@/lib/schema";
export const metadata = { title: "Comparative evaluation" };

function Matrix({ row }: { row: Metrics }) {
  return <div className="matrix">
    <h3>{methodNames[row.method]}</h3>
    <table aria-label={`${methodNames[row.method]} confusion matrix`}>
      <thead><tr><th scope="col">Visual reference</th><th scope="col">No alert</th><th scope="col">Alert</th></tr></thead>
      <tbody>
        <tr><th scope="row">Negative</th><td className="matrix-correct"><strong>{row.tn}</strong><small>TN</small></td><td className={row.fp ? "matrix-error" : ""}><strong>{row.fp}</strong><small>FP</small></td></tr>
        <tr><th scope="row">Positive</th><td className={row.fn ? "matrix-error" : ""}><strong>{row.fn}</strong><small>FN</small></td><td className="matrix-correct"><strong>{row.tp}</strong><small>TP</small></td></tr>
      </tbody>
    </table>
  </div>;
}

export default async function EvaluationPage() {
  const { evaluation, experiments } = await research();
  const baseline = evaluation?.comparison.find((row) => row.method === "single_line");
  const redwatch = evaluation?.comparison.find((row) => row.method === "redwatch");
  const coverage = evaluation?.coverage.find((row) => row.method === "redwatch");
  const difference = baseline && redwatch ? baseline.fp - redwatch.fp : null;
  const avoided = evaluation?.episodes.find((row) => row.baseline === "FP" && row.redwatch === "TN");
  const scene = experiments.find((item) => item.id === avoided?.scene);
  const event = scene?.events.find((item) => item.classification === "STOP_LINE_ENCROACHMENT" && item.status === "finalized");
  const contrast = scene?.evidence.filter((item) => item.src && item.eventId === event?.id &&
    (item.title.startsWith("Line A") || item.title.startsWith("Line B"))) ?? [];

  const stop = scene?.crossings.find((item) => item.trackingId === event?.trackingId && item.line === "A");
  const entry = scene?.crossings.find((item) => item.trackingId === event?.trackingId && item.line === "B");
  const release = stop && entry ? scene?.signals.find((span) => span.stabilized === "GREEN" && span.start > stop.observed && span.start <= entry.observed) : undefined;

  return <div className="evaluation-page">
    <header className="publication-header outcome-header">
      <p className="eyebrow"><span className="red-rule" />Comparative evaluation</p>
      <h1>{difference === 1 ? "One false alert avoided" : "Comparative evaluation"}</h1>
      <div className="publication-deck">
        <p>{baseline ? `${baseline.evaluated} scored episodes, using the same recorded observations for both methods.` : "A preliminary comparison on the same recorded observations."}</p>
        {evaluation?.report && <a href={evaluation.report} className="editorial-link" download><Download size={16} /> Download research report</a>}
      </div>
    </header>
    {!evaluation ? <Empty>The Phase 7 evaluation records are unavailable. Prepare the local data to view results.</Empty> : <>
      <section className="evaluation-lead outcome-plate" aria-label="Finding and evidence">
        <div className="finding-note computational-grid">
          <p className="figure-label">Figure 01 · Scored sample</p>
          <h2>False alerts</h2>
          <dl className="comparison-counts">
            {baseline && <div><dt>{methodNames[baseline.method]}</dt><dd>{baseline.fp}</dd></div>}
            {baseline && redwatch && <ArrowRight className="counts-arrow" size={36} strokeWidth={1.4} aria-hidden="true" />}
            {redwatch && <div><dt>{methodNames[redwatch.method]}</dt><dd>{redwatch.fp}</dd></div>}
          </dl>
        </div>
        {scene && contrast.length > 0 && <figure className="case-study">
          <p className="figure-label">Figure 02 · Recorded crossings · {avoided?.id}</p>
          <h2>{release ? "Crossed on red. Entered on green." : scene.name}</h2>
          <div className="case-frames">
            {contrast.map((item) => {
              const line = item.title.startsWith("Line A") ? "A" : "B";
              const crossing = line === "A" ? stop : entry;
              return <Link key={item.frame} href={`/experiments/${scene.id}#frame-${item.frame}`} aria-label={`Inspect ${item.title} in ${scene.name}`}>
                <Still src={item.src!} alt={`${scene.name}, ${item.title}`} />
                <span className="case-time">
                  <span><strong className={`line-${line.toLowerCase()}`}>Line {line} confirmed</strong><time>{seconds(item.time)}</time></span>
                  <span className={crossing?.stabilized.toLowerCase()}>{crossing ? human(crossing.stabilized) : "Unavailable"}</span>
                </span>
              </Link>;
            })}
          </div>
          {stop && entry && <div className="case-trace">
            <p className="figure-label">Observed crossings · stabilized traffic signal</p>
            <RecordedTrace stop={stop} entry={entry} decision={event?.decisionTime ?? null} signals={scene.signals} />
            <dl className="case-timestamps">
              <div><dt className="line-a">A observed</dt><dd>{seconds(stop.observed)}</dd></div>
              {release && <div><dt className="green">Green confirmed</dt><dd>{seconds(release.start)}</dd></div>}
              <div><dt className="line-b">B observed</dt><dd>{seconds(entry.observed)}</dd></div>
            </dl>
          </div>}
          <figcaption><span>{scene.name}</span><Link href={`/experiments/${scene.id}`} className="editorial-link">Inspect footage <ArrowUpRight size={14} /></Link></figcaption>
        </figure>}
          {release && <div className="case-logic">
            <div><strong>Single-line baseline</strong><p>Alerts when the vehicle crosses A on red.</p></div>
            <div><strong>RedWatch</strong><p>Records stop-line encroachment because the vehicle was tracked through the green release before entering.</p></div>
          </div>}
      </section>

      <aside className="sample-note">
        <h2>Sample &amp; uncertainty</h2>
        <dl className="sample-ledger">
          <div><dt>Scored / annotated</dt><dd>{evaluation.annotations.eligible ?? 0} / {evaluation.annotationCount}</dd></div>
          <div><dt>Uncertain annotation</dt><dd>{evaluation.annotations.uncertain ?? 0}</dd></div>
          <div><dt>Outside approach</dt><dd>{evaluation.annotations.excluded ?? 0}</dd></div>
          {coverage && <div><dt>Abstained / monitored</dt><dd>{coverage.abstentions} / {coverage.monitored}</dd></div>}
        </dl>
        <p>The preliminary annotations await independent human verification. General system accuracy remains unestablished.</p>
      </aside>

      <div className="evaluation-grid">
        <section>
          <div className="section-heading"><h2>Method performance</h2><p>Figure 03 · {evaluation.comparison[0]?.evaluated ?? 0} scored episodes</p></div>
          <div className="chart-legend"><span><i className="baseline-key" /> Single-line baseline</span><span><i className="redwatch-key" /> RedWatch</span></div>
          <ComparisonChart rows={evaluation.comparison} />
          <div className="table-wrap metrics-table">
            <table><thead><tr><th scope="col">Method</th><th scope="col">Precision</th><th scope="col">Recall</th><th scope="col">F1</th><th scope="col">Accuracy</th></tr></thead>
              <tbody>{evaluation.comparison.map((row) => <tr key={row.method}><th scope="row">{methodNames[row.method]}</th>
                {[row.precision, row.recall, row.f1, row.accuracy].map((value, index) => <td key={index}>{percent(value)}</td>)}</tr>)}</tbody></table>
          </div>
        </section>
        <section>
          <div className="section-heading"><h2>Confusion matrices</h2><p>Figure 04</p></div>
          <div className="matrix-list">{evaluation.comparison.map((method) => <Matrix row={method} key={method.method} />)}</div>
        </section>
      </div>

      <section className="coverage-panel">
        <div className="section-heading"><h2>Decision coverage</h2><p>Figure 05 · All monitored tracker episodes</p></div>
        <div className="coverage-rows">{evaluation.coverage.map((row) => <div className="coverage-row" key={row.method}>
          <div><strong>{methodNames[row.method]}</strong><span>{row.decisions} decisions · {row.abstentions} abstained · {row.monitored} monitored</span></div>
          <div className="coverage-track" role="meter" aria-label={`${methodNames[row.method]} decision coverage`}
            aria-valuemin={0} aria-valuemax={row.monitored || 1} aria-valuenow={row.decisions}><span style={{ width: `${(row.coverage ?? 0) * 100}%` }} /></div>
          <strong>{percent(row.coverage)}</strong>
        </div>)}</div>
        <p className="panel-note">Monitored tracker episodes include unscored evidence. An abstention on a scored positive is counted as a missed detection.</p>
      </section>

      <section className="episode-review">
        <div className="section-heading"><h2>Episode comparison</h2><p>Preliminary annotations</p></div>
        {evaluation.episodes.length ? <><div className="table-wrap episode-table"><table>
          <thead><tr><th scope="col">Episode</th><th scope="col">Visual reference</th><th scope="col">Single-line</th><th scope="col">RedWatch</th><th scope="col">Review notes</th></tr></thead>
          <tbody>{evaluation.episodes.map((entry) => <tr key={entry.id}><th scope="row">{entry.id}<small>{human(entry.scene)}</small></th>
            <td>{human(entry.groundTruth)}<small>{entry.visualIdentity}</small></td><td className={entry.baseline === "FP" ? "red" : ""}>{entry.baseline || "—"}</td>
            <td>{entry.redwatch || "—"}</td><td>{entry.status === "eligible" ? entry.uncertainty : `${entry.status}: ${entry.uncertainty}`}</td></tr>)}</tbody>
        </table></div>
        <div className="episode-list">{evaluation.episodes.map((entry) => <article key={entry.id}>
          <h3><span>{entry.id} / {human(entry.scene)}</span>{human(entry.groundTruth)}</h3>
          <p>{entry.visualIdentity}</p>
          <dl><div><dt>Single-line</dt><dd className={entry.baseline === "FP" ? "red" : ""}>{entry.baseline || "—"}</dd></div>
            <div><dt>RedWatch</dt><dd>{entry.redwatch || "—"}</dd></div></dl>
          <p>{entry.status === "eligible" ? entry.uncertainty : `${entry.status}: ${entry.uncertainty}`}</p>
        </article>)}</div></> : <Empty>Per-episode records are unavailable.</Empty>}
      </section>
    </>}
  </div>;
}
