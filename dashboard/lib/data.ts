import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ResearchData } from "./schema";
import { scenes } from "./scenes";

export async function research(): Promise<ResearchData> {
  try {
    return JSON.parse(await readFile(join(process.cwd(), "data", "research.json"), "utf8")) as ResearchData;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return {
      evaluation: null,
      experiments: scenes.map((scene) => ({
        ...scene, limitations: [...scene.limitations], role: null, originalFrames: null, fps: null,
        size: null, frames: null, monitored: null, counts: {}, video: null, poster: null, playbackPoster: null, comparisonFrame: null,
        calibrationImage: null, calibration: null, signals: [], events: [], crossings: [], evidence: [], processing: [],
      })),
    };
  }
}
