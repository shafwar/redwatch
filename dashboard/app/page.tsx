import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { EvidenceSequence, type EvidenceStage } from "@/components/evidence-sequence";
import { research } from "@/lib/data";

export default async function Overview() {
  const { experiments, evaluation } = await research();
  const scene = experiments.find((item) => item.id === "daylight") ?? experiments[0];
  const opening = scene.openingEvidence;
  const event = scene.events.find((entry) => entry.id === opening?.eventId);
  const stages: EvidenceStage[] = [];
  if (opening && event) {
    const { observation, boxes } = opening;
    stages.push(
      { ...observation, box: boxes[observation.frame], title: "Raw observation", description: "Original footage of the vehicle approaching the stop line." },
      { ...observation, box: boxes[observation.frame], title: "Vehicle detection", description: `The recorded vehicle box identifies the car followed as Track ${event.trackingId}.` },
    );
    for (const step of event.transitions) {
      const evidence = scene.evidence.find((item) => item.eventId === event.id && item.frame === step.frame && item.src);
      if (!evidence?.src) continue;
      if (step.to === "STOP_LINE_ENCROACHMENT" || step.to === "SUSPECTED_RED_LIGHT_RUNNING") {
        stages.push({
          frame: step.frame, time: step.time, src: evidence.src, box: boxes[step.frame],
          title: step.to === "STOP_LINE_ENCROACHMENT" ? "Stop-line encroachment" : "Temporal validation",
          description: step.to === "STOP_LINE_ENCROACHMENT" ? `Provisional stop-line encroachment. ${step.reason}`
            : `Suspected red-light running. ${step.reason}`,
        });
      }
    }
  }
  const still = scene.evidence.find((item) => item.src && item.src === scene.poster);
  if (!stages.length && still?.src) stages.push({
    ...still, src: still.src, title: "Recorded evidence",
    description: "Annotated footage from the calibrated intersection.",
  });
  const ready = experiments.filter(({ monitored }) => monitored !== null);
  const monitored = ready.reduce((sum, item) => sum + (item.monitored ?? 0), 0);
  const finalized = (key: "SUSPECTED_RED_LIGHT_RUNNING" | "STOP_LINE_ENCROACHMENT") =>
    ready.reduce((sum, item) => sum + (item.counts.finalized?.[key] ?? 0), 0);
  const abstentions = ready.reduce((sum, item) => sum + (item.counts.provisional?.UNKNOWN ?? 0), 0);
  const baseline = evaluation?.comparison.find((item) => item.method === "single_line");
  const redwatch = evaluation?.comparison.find((item) => item.method === "redwatch");
  const stats = [
    ["Monitored tracker episodes", ready.length ? monitored : "—"],
    ["Suspected red-light runs", ready.length ? finalized("SUSPECTED_RED_LIGHT_RUNNING") : "—"],
    ["Stop-line encroachments", ready.length ? finalized("STOP_LINE_ENCROACHMENT") : "—"],
    ["Scored visual annotations", evaluation ? `${evaluation.annotations.eligible} / ${evaluation.annotationCount}` : "—"],
  ];

  return <div className="overview">
    <EvidenceSequence sceneId={scene.id} sceneName={scene.name} track={event?.trackingId ?? null}
      size={scene.size ?? [1280, 720]} stages={stages} signals={scene.signals} />

    <div className="overview-intro">
      <p>Crossing the stop line on red tells only part of the story. RedWatch follows vehicles to a second boundary and checks whether both crossings occurred in the same confirmed red phase.</p>
      <Link href="/methodology" className="editorial-link">See how it works <ArrowUpRight size={16} aria-hidden="true" /></Link>
    </div>

    <section className="study-ledger" aria-label="Experiment totals">
      <dl>
        {stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {ready.length > 0 && <p>{abstentions} monitored episodes remained unknown. Tracker episodes describe observations rather than verified vehicle identities.</p>}
    </section>

    <section className="finding-strip" aria-labelledby="overview-finding">
      <div className="finding-readout">
        <span>{baseline && redwatch ? `${baseline.fp} → ${redwatch.fp}` : "—"}</span>
        <small>False alerts / scored sample</small>
      </div>
      <div>
        <p className="eyebrow">Comparative finding</p>
        <h2 id="overview-finding">{baseline && redwatch && baseline.fp - redwatch.fp === 1 ? "One false alert avoided." : "What the comparison shows"}</h2>
        <p>{baseline && redwatch ? `Both methods used the same observations across ${baseline.evaluated} preliminarily annotated episodes. The result applies to this scored sample.` : "Prepare the Phase 7 records to view the comparison."}</p>
        <Link className="editorial-link" href="/evaluation">Read the evaluation <ArrowRight size={17} aria-hidden="true" /></Link>
      </div>
    </section>

    <section className="scene-register" aria-labelledby="recordings-title">
      <div className="section-heading"><h2 id="recordings-title">Recorded experiments</h2><p>{experiments.length} calibrated scenes</p></div>
      {experiments.map((item, index) => <Link className="register-row" key={item.id} href={`/experiments/${item.id}`}>
        <span className="record-number">{String(index + 1).padStart(2, "0")}</span>
        <span className="register-name">{item.name}</span>
        <span className="register-frames">{item.originalFrames ? `SOURCE FRAMES ${item.originalFrames[0]}–${item.originalFrames[1]}` : "Frames unavailable"}</span>
        <ArrowUpRight size={18} strokeWidth={1.5} aria-hidden="true" />
      </Link>)}
    </section>
    <p className="creator-credit">Designed &amp; engineered by <strong>Naufal Shafi Anwar</strong></p>
  </div>;
}
