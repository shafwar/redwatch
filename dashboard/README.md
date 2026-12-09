# RedWatch dashboard

Local Next.js App Router dashboard for the calibrated RedWatch experiments.
The interface uses Geist, Tailwind CSS, Lucide, custom SVG figures, and
HTML video with frame controls and a native-controls fallback.

## Run locally

Use Node.js 22.18 or newer and npm. Preparing playback requires FFmpeg with
libx264 and FFprobe. Run from the dashboard directory.

```sh
npm ci
npm run prepare:data
npm run dev
```

Open [localhost:3000](http://127.0.0.1:3000). For the production build, run
`npm run build` and `npm start` after preparing the assets.

## Views

| Route | Purpose |
| --- | --- |
| `/` | Interactive evidence sequence and experiment register |
| `/experiments` | Redirect to the daylight experiment |
| `/experiments/daylight` | Daylight playback, timeline, calibration, and evidence |
| `/experiments/night_release` | Nighttime red-to-green excerpt |
| `/experiments/night_yellow` | Nighttime yellow-to-red excerpt |
| `/evaluation` | Comparative evidence, sample metrics, matrices, and episode review |
| `/methodology` | Frame comparison, calibration geometry, temporal validation, and research limits |

`scripts/prepare-data.ts` reads the Phase 6 behavior summaries and sidecars,
the Phase 7 supplemental scene, and the Phase 7 evaluation CSV and JSON. It
writes a local typed projection to `data/research.json`. It coalesces
consecutive signal observations and omits frame-level vehicle tracks. It
retains provisional and unknown outcomes. It derives video seeks from
excerpt-relative timestamps. Original-video positions use the scene's frame
offset. The replay timings shown on the dashboard come from the Phase 7
offline experiment, which excludes detection and video processing.

Browser copies use H.264 with fast-start MP4. Data preparation checks every
frame's presentation timestamp against the original annotated clip.
Calibration stills and evidence are copied locally. If a source artifact is
missing, the dashboard displays an unavailable state. Prepare the data again
after changing the frozen experiment outputs, and rebuild for production use.

Generated data and media are Git-ignored. Both start commands bind only to
loopback. Keep the original footage and its derivatives local unless you
have permission to share them.

## Checks

```sh
npm run lint
npm run typecheck
npm run build
```

### Frame inspection

Focus the playback workspace to use `K` for play or pause, `,` and `.`
for adjacent frames, and `A` and `B` to seek to the selected episode's
crossings. The frame scrubber supports arrow keys, Home, and End. The native
controls toggle exposes the browser's own media controls. Evidence links with
`#frame-N` open the corresponding excerpt frame.

The signal timeline uses interpolated crossing estimates. The Line A and Line B
buttons in the inspector seek to observed frames. The playhead classification
uses the last transition recorded by that time. The inspector shows the saved
episode outcome separately.

The methodology slider uses original and annotated copies of the same frame.
Data preparation maps the recorded entry crossing to the original evidence
archive and extracts that same excerpt frame from the frozen annotated clip.

The overview sequence uses the first frozen observation of the selected daylight
track, its saved bounding box, and its recorded classification transitions. The
original source clip supplies the raw frame. Stage links open the annotated
excerpt on the corresponding frame.
