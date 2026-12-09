import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Explorer } from "@/components/explorer";
import { Still } from "@/components/surface";
import { research } from "@/lib/data";
import { scenes } from "@/lib/scenes";
import "./workspace.css";

export function generateStaticParams() {
  return scenes.map(({ id }) => ({ scene: id }));
}

export default async function ExperimentPage({ params }: { params: Promise<{ scene: string }> }) {
  const { scene } = await params;
  const { experiments } = await research();
  const active = experiments.find((item) => item.id === scene);
  if (!active) notFound();
  return <div className="experiment-page">
    <h1 className="sr-only">{active.name}</h1>
    <nav className="scene-selector" aria-label="Select experiment">
      <div className="scene-filmstrip">{experiments.map((item, index) => {
        const known = item.signals.filter((span) => span.stabilized !== "UNKNOWN");
        const first = known[0]?.stabilized;
        const last = known.at(-1)?.stabilized;
        const thumbnail = item.poster ?? item.playbackPoster;
        return <Link className="scene-preview" key={item.id} href={`/experiments/${item.id}`}
          aria-label={item.name} aria-current={item.id === scene ? "page" : undefined}>
          <span className="scene-thumbnail">
            {thumbnail ? <Still src={thumbnail} alt="" /> : <span className="scene-thumbnail-fallback">Still unavailable</span>}
            <span className="scene-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
          </span>
          <span className="scene-preview-copy">
            <strong>{item.context === "Daylight" ? "Daylight" : "Nighttime"}</strong>
            {first && first === last ? <span className="scene-phase continuous-phase">
              <i className={`signal-${first.toLowerCase()}`} />Continuous {first.toLowerCase()}
            </span> : first && last ? <span className="scene-phase" role="img" aria-label={`${first.toLowerCase()} to ${last.toLowerCase()}`}>
              <i className={`signal-${first.toLowerCase()}`} /><span>{first.toLowerCase()}</span>
              <ArrowRight size={13} aria-hidden="true" />
              <i className={`signal-${last.toLowerCase()}`} /><span>{last.toLowerCase()}</span>
            </span> : <span className="scene-phase">Signal unavailable</span>}
          </span>
        </Link>;
      })}</div>
    </nav>
    <Explorer key={active.id} scene={active} />
  </div>;
}
