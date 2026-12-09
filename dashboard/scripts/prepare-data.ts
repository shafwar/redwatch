import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { scenes } from "../lib/scenes.ts";
import type { Behavior, Classification, Crossing, Evaluation, Evidence, Experiment, Metrics, OpeningEvidence, Point, Processing, ResearchData, Signal, SignalSpan, VehicleBox } from "../lib/schema.ts";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const build = join(repo, "dashboard");
const output = join(repo, "outputs");
const media = join(build, "public", "research");

interface SceneFile {
  processed_frames: number;
  monitored_episode_count: number;
  classification_counts: Experiment["counts"];
  evidence_images: { frame_number: number; path: string }[];
  evaluation_inputs: {
    fps: number; frame_size: Point; signal_calibration: { roi: [number, number, number, number] };
    spatial_calibration: { lines: NonNullable<Experiment["calibration"]>["lines"]; approach: Point[] };
  };
}
interface EvaluationFile {
  annotation_count: number;
  annotation_status_counts: Evaluation["annotations"];
  comparison: Metrics[];
  tracker_episode_coverage: Evaluation["coverage"];
  error_episodes: Evaluation["errors"];
  performance: Processing[];
  evidence: string[];
  scenes: { scene: string; role: string; original_frames: Point }[];
}
interface BehaviorRow {
  event_id: string; tracking_id: number; vehicle_class: string; classification: Classification;
  status: Behavior["status"]; first_monitored_frame: number; last_monitored_frame: number;
  classification_reason: string; reason_code: string; evidence_limitations: string[];
  decision_frame: number | null; decision_timestamp_seconds: number | null;
  crossing_interval_seconds: number | null; line_a_signal_phase: string | null; line_b_signal_phase: string | null;
  transitions: { frame_number: number; timestamp_seconds: number; to: Classification; status: string; reason: string }[];
}
interface CrossingRow {
  tracking_id: number; vehicle_class: string; line: "A" | "B"; frame_number: number;
  timestamp_seconds: number; crossing_timestamp_seconds: number; confirmed_frame_number: number;
  raw_signal_state: Signal; stabilized_signal_state: Signal; direction: string; crossing_position: Point;
}
interface SignalRow { frame_number: number; raw_state: Signal; stabilized_state: Signal }
interface TrackRow { frame_number: number; tracking_id: number; bbox_xyxy: VehicleBox }

function read(path: string) {
  if (existsSync(path)) return readFileSync(path, "utf8");
  process.stderr.write(`Unavailable: ${basename(path)}\n`);
  return null;
}

function json<T>(path: string): T | null {
  const value = read(path);
  return value ? JSON.parse(value) as T : null;
}

function jsonl<T>(path: string): T[] {
  return (read(path) ?? "").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T);
}

function csv(path: string) {
  const lines: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const content = read(path) ?? "";
  for (let index = 0; index < content.length; index++) {
    const char = content[index];
    if (char === '"') {
      if (quoted && content[index + 1] === '"') {
        field += '"';
        index++;
      } else quoted = !quoted;
    } else if (!quoted && (char === "," || char === "\n" || char === "\r")) {
      row.push(field);
      field = "";
      if (char !== ",") {
        lines.push(row);
        row = [];
        if (char === "\r" && content[index + 1] === "\n") index++;
      }
    } else field += char;
  }
  if (quoted) throw new Error(`Unclosed quoted field in ${basename(path)}`);
  if (row.length || field) lines.push([...row, field]);
  const [headers = [], ...rows] = lines;
  return rows.filter((values) => values.some(Boolean))
    .map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
}

function copy(source: string, name: string) {
  if (!existsSync(source)) return null;
  const destination = join(media, name);
  if (!existsSync(destination) || statSync(source).mtimeMs > statSync(destination).mtimeMs) {
    copyFileSync(source, destination);
  }
  return `/research/${name}`;
}

function timestamps(path: string) {
  return execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0",
    "-show_entries", "frame=best_effort_timestamp_time", "-of", "csv=p=0", path],
  { encoding: "utf8" }).split("\n").map((line) => line.split(",")[0].trim()).filter(Boolean);
}

function video(source: string, name: string) {
  if (!existsSync(source)) return null;
  const destination = join(media, name);
  if (existsSync(destination) && statSync(destination).mtimeMs >= statSync(source).mtimeMs) {
    return `/research/${name}`;
  }
  const staging = join(media, `tmp-${name}`);
  try {
    execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", "-i", source, "-map", "0:v:0",
      "-an", "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "20",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", staging], { stdio: "pipe" });
    const expected = timestamps(source);
    const actual = timestamps(staging);
    if (!expected.length || expected.join("|") !== actual.join("|")) {
      throw new Error("Frame presentation timestamps changed during conversion.");
    }
    renameSync(staging, destination);
    return `/research/${name}`;
  } catch (error) {
    rmSync(staging, { force: true });
    process.stderr.write(`Playback unavailable for ${basename(source)}: ${error instanceof Error ? error.message.split("\n")[0] : "conversion failed"}\n`);
    return null;
  }
}

function image(source: string, name: string, frame = 1) {
  if (!existsSync(source)) return null;
  const destination = join(media, `${name}.webp`);
  try {
    if (!existsSync(destination) || statSync(source).mtimeMs > statSync(destination).mtimeMs) {
      execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", "-i", source,
        ...(frame === 1 ? [] : ["-vf", `select=eq(n\\,${frame - 1})`]),
        "-frames:v", "1", "-c:v", "libwebp", "-quality", "86", destination], { stdio: "pipe" });
    }
    return existsSync(destination) ? `/research/${name}.webp` : null;
  } catch {
    return source.endsWith(".png") ? copy(source, `${name}.png`) : null;
  }
}

function signalSpans(rows: SignalRow[], fps: number): SignalSpan[] {
  const spans: SignalSpan[] = [];
  for (const row of rows) {
    const start = (row.frame_number - 1) / fps;
    const end = row.frame_number / fps;
    const last = spans.at(-1);
    if (last && last.raw === row.raw_state && last.stabilized === row.stabilized_state && last.end === start) {
      last.end = end;
    } else spans.push({ start, end, raw: row.raw_state, stabilized: row.stabilized_state });
  }
  return spans;
}

function behavior(row: BehaviorRow): Behavior {
  return {
    id: row.event_id, trackingId: row.tracking_id, vehicleClass: row.vehicle_class,
    classification: row.classification, status: row.status, firstFrame: row.first_monitored_frame,
    lastFrame: row.last_monitored_frame, reason: row.classification_reason, reasonCode: row.reason_code,
    limitations: row.evidence_limitations ?? [], decisionFrame: row.decision_frame,
    decisionTime: row.decision_timestamp_seconds, interval: row.crossing_interval_seconds,
    phases: { A: row.line_a_signal_phase, B: row.line_b_signal_phase },
    transitions: row.transitions.map((step) => ({ frame: step.frame_number, time: step.timestamp_seconds,
      to: step.to, status: step.status, reason: step.reason })),
  };
}

function crossing(row: CrossingRow, fps: number): Crossing {
  return {
    trackingId: row.tracking_id, vehicleClass: row.vehicle_class, line: row.line,
    frame: row.frame_number, observed: row.timestamp_seconds, interpolated: row.crossing_timestamp_seconds,
    confirmationFrame: row.confirmed_frame_number, confirmed: (row.confirmed_frame_number - 1) / fps,
    raw: row.raw_signal_state, stabilized: row.stabilized_signal_state,
    direction: row.direction, point: row.crossing_position,
  };
}

function openingEvidence(prefix: string, events: Behavior[], fps: number, firstOriginalFrame: number): OpeningEvidence | undefined {
  const event = events.find((row) => row.status === "finalized" && row.classification === "SUSPECTED_RED_LIGHT_RUNNING");
  if (!event) return;
  const wanted = new Set([event.firstFrame, ...event.transitions.map((step) => step.frame)]);
  const boxes = Object.fromEntries(jsonl<TrackRow>(`${prefix}.tracks.jsonl`)
    .filter((row) => row.tracking_id === event.trackingId && wanted.has(row.frame_number))
    .map((row) => [row.frame_number, row.bbox_xyxy]));
  if (!boxes[event.firstFrame]) return;
  const original = firstOriginalFrame + event.firstFrame - 1;
  const source = join(repo, "data", "input", "Red Light Running Compilation.mp4");
  const src = image(source, `daylight-observation-${original}`, original);
  if (src) return { eventId: event.id, observation: { frame: event.firstFrame, time: (event.firstFrame - 1) / fps, src }, boxes };
}

mkdirSync(media, { recursive: true });
const evaluation = json<EvaluationFile>(join(output, "phase7", "summary.json"));
const scenesFile = json<{ scene: string; role: string; original_frames: Point }[]>(join(repo, "experiments", "phase7", "scenes.json"));
const experiments: Experiment[] = scenes.map((scene) => {
  const prefix = join(output, scene.summary);
  const summary = json<SceneFile>(`${prefix}.behavior.summary.json`);
  const settings = summary?.evaluation_inputs;
  const fps = settings?.fps ?? null;
  const evaluationScene = evaluation?.scenes.find((item) => item.scene === scene.id);
  const mapped = evaluationScene ?? scenesFile?.find((item) => item.scene === scene.id);
  const evidence: Evidence[] = (summary?.evidence_images ?? []).map((item) => {
    const match = item.path.match(/evidence-(E\d+)-(a|b|decision)\.png$/);
    const kind = match?.[2];
    return {
      title: kind === "a" ? "Line A confirmation" : kind === "b" ? "Line B confirmation" : "Behavior decision",
      frame: item.frame_number, time: fps ? (item.frame_number - 1) / fps : 0,
      src: image(join(output, basename(item.path)), `${scene.id}-${match?.[1] ?? item.frame_number}-${kind ?? "frame"}`),
      eventId: match?.[1] ?? null,
    };
  });
  const calibrationImage = image(join(output, scene.calibration), `${scene.id}-calibration`);
  const crossings = fps ? jsonl<CrossingRow>(`${prefix}.crossings.jsonl`).map((row) => crossing(row, fps)) : [];
  const entry = crossings.find((row) => row.line === "B");
  const originalFrame = entry && mapped ? mapped.original_frames[0] + entry.frame - 1 : null;
  const originalPath = evaluation?.evidence.find((path) =>
    originalFrame && basename(path) === `original-${String(originalFrame).padStart(4, "0")}.png`);
  const originalSrc = originalPath && image(join(output, "phase7", "evidence", basename(originalPath)), `${scene.id}-original-${originalFrame}`);
  const annotatedSrc = originalSrc && entry && image(`${prefix}.mp4`, `${scene.id}-annotated-${entry.frame}`, entry.frame);
  const events = jsonl<BehaviorRow>(`${prefix}.behavior.jsonl`).map(behavior);
  return {
    id: scene.id, name: scene.name, context: scene.context, description: scene.description,
    role: mapped?.role ?? null, originalFrames: mapped?.original_frames ?? null,
    fps, size: settings?.frame_size ?? null, frames: summary?.processed_frames ?? null,
    monitored: summary?.monitored_episode_count ?? null, counts: summary?.classification_counts ?? {},
    video: video(`${prefix}.mp4`, `${scene.id}.mp4`),
    poster: evidence.findLast((item) => item.src)?.src ?? calibrationImage,
    playbackPoster: image(`${prefix}.mp4`, `${scene.id}-first-frame`),
    comparisonFrame: originalSrc && annotatedSrc && originalFrame && entry ? {
      raw: originalSrc, annotated: annotatedSrc, originalFrame, excerptFrame: entry.frame,
    } : null,
    openingEvidence: scene.id === "daylight" && fps && mapped
      ? openingEvidence(prefix, events, fps, mapped.original_frames[0]) : undefined,
    calibrationImage, calibration: settings ? {
      roi: settings.signal_calibration.roi,
      lines: settings.spatial_calibration.lines, approach: settings.spatial_calibration.approach,
    } : null,
    signals: fps ? signalSpans(jsonl<SignalRow>(`${prefix}.signals.jsonl`), fps) : [],
    events,
    crossings,
    evidence, processing: evaluation?.performance.filter((row) => row.scene === scene.id) ?? [],
    limitations: [...scene.limitations],
  };
});

const data: ResearchData = {
  experiments,
  evaluation: evaluation ? {
    annotationCount: evaluation.annotation_count, annotations: evaluation.annotation_status_counts,
    comparison: evaluation.comparison, coverage: evaluation.tracker_episode_coverage,
    errors: evaluation.error_episodes, performance: evaluation.performance,
    episodes: csv(join(output, "phase7", "episode-comparison.csv")).map((row) => ({
      id: row.episode_id, scene: row.scene, visualIdentity: row.visual_identity, groundTruth: row.ground_truth,
      status: row.score_status, baseline: row.single_line_outcome, redwatch: row.redwatch_outcome,
      uncertainty: row.uncertainty,
    })),
    report: copy(join(output, "phase7", "report.md"), "phase7-report.md"),
  } : null,
};

const destination = join(build, "data", "research.json");
mkdirSync(dirname(destination), { recursive: true });
writeFileSync(`${destination}.tmp`, JSON.stringify(data, null, 2) + "\n");
renameSync(`${destination}.tmp`, destination);
process.stdout.write(`Prepared ${data.experiments.length} experiments, ${data.experiments.filter((item) => item.video).length} playable assets, and ${data.evaluation ? "the frozen evaluation" : "no evaluation records"}.\n`);
