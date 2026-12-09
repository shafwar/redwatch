import Link from "next/link";
import { ArrowUpRight, Download } from "lucide-react";
import { ComparisonChart } from "@/components/comparison-chart";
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

  return <div className="evaluation-page">
    <header className="publication-header">
      <p className="eyebrow">Comparative evaluation</p>
      <h1>{difference === 1 ? <>One false alert<br />avoided</> : "Comparative evaluation"}</h1>
      <div className="publication-deck">
        <p>A preliminary comparison of single-line alerts and RedWatch decisions on the same recorded observations.</p>
        {evaluation?.report && <a href={evaluation.report} className="editorial-link" download><Download size={16} /> Download research report</a>}
      </div>
    </header>
    {!evaluation ? <Empty>The Phase 7 evaluation records are unavailable. Prepare the local data to view results.</Empty> : <>
      <section className="evaluation-lead" aria-label="Finding and evidence">
        <div className="finding-note">
          <p className="figure-label">Figure 01 · Scored sample</p>
          <h2>False alerts</h2>
          <dl className="comparison-counts">
            {evaluation.comparison.map((method) => <div key={method.method}>
              <dt>{methodNames[method.method]}</dt><dd>{method.fp}</dd>
            </div>)}
          </dl>
          <p>{avoided ? `Episode ${avoided.id} crossed Line A on red and entered on green. RedWatch recorded stop-line encroachment.` : "See the episode comparison for the available evidence."}</p>
        </div>
        {scene && contrast.length > 0 && <figure className="case-study">
          <div className="figure-label">Figure 02 · Recorded crossings</div>
          <div className="case-frames">
            {contrast.map((item) => {
              const line = item.title.startsWith("Line A") ? "A" : "B";
              const crossing = scene.crossings.find((entry) => entry.trackingId === event?.trackingId && entry.line === line);
              return <Link key={item.frame} href={`/experiments/${scene.id}#frame-${item.frame}`} aria-label={`Inspect ${item.title} in ${scene.name}`}>
                <Still src={item.src!} alt={`${scene.name}, ${item.title}`} />
                <span className="case-time">
                  <span><strong>Line {line} confirmed</strong><time>{seconds(item.time)}</time></span>
                  <span className={crossing?.stabilized.toLowerCase()}>{crossing ? human(crossing.stabilized) : "Unavailable"}</span>
                </span>
              </Link>;
            })}
          </div>
          <figcaption><span>{scene.name}{avoided && ` · ${avoided.id}`}</span><Link href={`/experiments/${scene.id}`} className="editorial-link">Inspect footage <ArrowUpRight size={14} /></Link></figcaption>
        </figure>}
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
