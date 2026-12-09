export type Classification = "SUSPECTED_RED_LIGHT_RUNNING" | "STOP_LINE_ENCROACHMENT" | "COMPLIANT" | "UNKNOWN";
export type Signal = "RED" | "YELLOW" | "GREEN" | "UNKNOWN";
export type Method = "single_line" | "redwatch";
export type Point = [number, number];

export interface Crossing {
  trackingId: number;
  vehicleClass: string;
  line: "A" | "B";
  frame: number;
  observed: number;
  interpolated: number;
  confirmationFrame: number;
  confirmed: number;
  raw: Signal;
  stabilized: Signal;
  direction: string;
  point: Point;
}

export interface Behavior {
  id: string;
  trackingId: number;
  vehicleClass: string;
  classification: Classification;
  status: "finalized" | "provisional";
  firstFrame: number;
  lastFrame: number;
  reason: string;
  reasonCode: string;
  limitations: string[];
  decisionFrame: number | null;
  decisionTime: number | null;
  interval: number | null;
  phases: { A: string | null; B: string | null };
  transitions: { frame: number; time: number; to: Classification; status: string; reason: string }[];
}

export interface SignalSpan { start: number; end: number; raw: Signal; stabilized: Signal }
export interface Evidence { title: string; frame: number; time: number; src: string | null; eventId: string | null }
export type VehicleBox = [left: number, top: number, right: number, bottom: number];
export interface OpeningEvidence {
  eventId: string;
  observation: { frame: number; time: number; src: string };
  boxes: Record<number, VehicleBox>;
}
export interface Processing { scene: string; method: Method; frames: number; repeats: number; median_clip_ms: number; median_ms_per_frame: number }
export interface Metrics {
  method: Method;
  evaluated: number;
  tp: number; fp: number; tn: number; fn: number;
  precision: number | null; recall: number | null; f1: number | null; accuracy: number | null;
  coverage: number | null;
  abstentions: number;
}
export interface Evaluation {
  annotationCount: number;
  annotations: Record<string, number>;
  comparison: Metrics[];
  coverage: { method: Method; monitored: number; decisions: number; abstentions: number; coverage: number | null }[];
  errors: Record<Method, { FP: string[]; FN: string[] }>;
  performance: Processing[];
  episodes: { id: string; scene: string; visualIdentity: string; groundTruth: string; status: string; baseline: string; redwatch: string; uncertainty: string }[];
  report: string | null;
}

export interface Experiment {
  id: string;
  name: string;
  context: string;
  description: string;
  role: string | null;
  originalFrames: Point | null;
  fps: number | null;
  size: Point | null;
  frames: number | null;
  monitored: number | null;
  counts: Partial<Record<"finalized" | "provisional", Partial<Record<Classification, number>>>>;
  video: string | null;
  poster: string | null;
  playbackPoster: string | null;
  comparisonFrame: { raw: string; annotated: string; originalFrame: number; excerptFrame: number } | null;
  openingEvidence?: OpeningEvidence;
  calibrationImage: string | null;
  calibration: { roi: [number, number, number, number]; lines: Record<"A" | "B", [Point, Point]>; approach: Point[] } | null;
  signals: SignalSpan[];
  events: Behavior[];
  crossings: Crossing[];
  evidence: Evidence[];
  processing: Processing[];
  limitations: string[];
}
export interface ResearchData { experiments: Experiment[]; evaluation: Evaluation | null }
