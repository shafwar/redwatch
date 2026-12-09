import Link from "next/link";
import { notFound } from "next/navigation";
import { Explorer } from "@/components/explorer";
import { research } from "@/lib/data";
import { scenes } from "@/lib/scenes";

export function generateStaticParams() {
  return scenes.map(({ id }) => ({ scene: id }));
}

export default async function ExperimentPage({ params }: { params: Promise<{ scene: string }> }) {
  const { scene } = await params;
  const { experiments } = await research();
  const active = experiments.find((item) => item.id === scene);
  if (!active) notFound();
  const index = experiments.indexOf(active) + 1;
  return <div className="experiment-page">
    <header className="experiment-heading">
      <div><p className="eyebrow"><span className="red-rule" />Experiment {String(index).padStart(2, "0")} / {String(experiments.length).padStart(2, "0")}</p><h1>{active.name}</h1></div>
      <p className="experiment-description">{active.description}</p>
    </header>
    <nav className="scene-tabs" aria-label="Select experiment">
      {experiments.map((item, index) => <Link key={item.id} href={`/experiments/${item.id}`} aria-label={item.context} aria-current={item.id === scene ? "page" : undefined}>
        <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{item.context}
      </Link>)}
    </nav>
    <Explorer key={active.id} scene={active} />
  </div>;
}
