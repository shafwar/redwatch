# RedWatch · Beyond the Signal

RedWatch is an independent university computer vision study of vehicle movement
at signalized intersections. Its Python pipeline analyzes prerecorded CCTV
footage, and its interactive dashboard lets readers inspect the evidence frame
by frame.

## How it works

1. **Observe.** YOLO11n detects vehicles, ByteTrack associates detections across
   frames, and OpenCV reads lamp colors inside a calibrated signal region.
2. **Measure.** RedWatch estimates each vehicle's ground-contact point and
   records directional crossings of the stop line (A) and virtual intersection
   entry boundary (B).
3. **Validate.** Suspected red-light running requires ordered crossings with
   continuous tracking during the same confirmed red phase. The pipeline can
   also record stop-line encroachment, compliant behavior, or an unknown outcome.

## Preliminary result

The single-line baseline produced **one false alert** and RedWatch produced
**zero** across **three scored episodes**. In the avoided case, a vehicle crossed
the stop line on red and entered the intersection on green. Five episodes were
annotated overall. One was uncertain and one was outside the calibrated approach.
RedWatch abstained on 16 of 19 monitored tracker episodes.

The sample comes from three calibrated excerpts. The annotations await
independent human verification, and there is no held-out camera split. The
result describes this sample. [Evaluation protocol](experiments/phase7/protocol.md)

## Dashboard

| View | What you can inspect |
| --- | --- |
| Overview | A recorded daylight episode from raw observation through the final decision |
| Experiments | Three calibrated clips with frame stepping, a signal timeline, an event inspector, and synchronized stills |
| Evaluation | The avoided false alert, scored metrics, confusion matrices, coverage, and the research report |
| Methodology | Matched raw and annotated frames, calibration geometry, and the recorded decision timeline |

Install Node.js 22.18+ and FFmpeg with FFprobe and libx264, then run:

```sh
cd dashboard
npm ci
npm run prepare:data
npm run dev
```

Open [the local dashboard](http://127.0.0.1:3000). A fresh clone contains the
code, calibration, and annotation records. Playback and the evaluation display
require local footage and generated research outputs. Follow the reproduction
commands below, then prepare the dashboard data again.
[Dashboard setup and controls](dashboard/README.md)

## Releases and source package

Download a versioned source archive from [GitHub Releases](https://github.com/shafwar/redwatch/releases),
or fetch the same research project from GitHub Packages after authenticating to
its npm registry.

```sh
npm pack @shafwar/redwatch@0.1.0 --registry=https://npm.pkg.github.com
tar -xzf shafwar-redwatch-0.1.0.tgz
cd package
mkdir -p data/input models outputs
```

Use the extracted project root for the setup and reproduction commands below.
Source archives contain the code, calibration files, and annotations. Supply
the footage and model checkpoint locally and regenerate the experiment outputs.

## Packages and tools

| Area | Stack |
| --- | --- |
| Inference | Python, Ultralytics YOLO11n, PyTorch, torchvision |
| Tracking and image processing | ByteTrack, lap, OpenCV, NumPy |
| Research interface | Next.js App Router, React, TypeScript, Tailwind CSS, Geist, Lucide, SVG |
| Media preparation | FFmpeg, FFprobe, H.264, WebP |
| Verification | Python unittest, ESLint, TypeScript, Chrome and Playwright for browser checks |

Python requirements are in [requirements.txt](requirements.txt). Dashboard
dependencies and scripts are in [package.json](dashboard/package.json).

```sh
python -m unittest discover -s tests
npm --prefix dashboard run lint
npm --prefix dashboard run typecheck
npm --prefix dashboard run build
```

## Intel macOS setup

Use a native x86_64 Python 3.11 interpreter. From the repository root:

```sh
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install --only-binary=:all: -r requirements.txt
python -m pip check
```

In Cursor, select `.venv/bin/python` as the Python interpreter. PyTorch 2.2.2 is
the last release with official Intel macOS wheels and pairs with torchvision
0.17.2. The installed Python 3.13 is newer than those wheels support.
NumPy 1.x preserves compatibility with PyTorch's NumPy bridge, and OpenCV
4.11 supports NumPy 1.x. Those pins apply only to Intel macOS.
[PyTorch Intel macOS build deprecation](https://github.com/pytorch/pytorch/issues/114602),
[PyTorch wheel instructions](https://docs.pytorch.org/get-started/previous-versions/)

### Inference smoke test

Use the official checkpoint below with the legacy PyTorch build. Download it
once, then run one CPU prediction on
Ultralytics' packaged sample image. The script also checks OpenCV image
decoding and HSV conversion.

```sh
curl --fail --location --output models/yolo11n.pt https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt
python tests/smoke_yolo.py
```

## Google Colab GPU

Copy the project to the Colab runtime or mount a Drive copy, then open a
notebook. Include the project files and directories listed below and download
the checkpoint in Colab. In **Runtime → Change runtime type**, choose a GPU. Use
`%cd` to enter the project root before running these cells. The Intel
pins are skipped on Linux, so pip can reuse Colab's preinstalled CUDA-enabled
PyTorch and torchvision.

```python
%pip install -r requirements.txt
```

```python
!curl --fail --location --output models/yolo11n.pt https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt
!python tests/smoke_yolo.py --device 0
```

The smoke test exits with an error if CUDA is unavailable.
[Google Colab FAQ](https://research.google.com/colaboratory/faq.html)

## Vehicle detection and tracking

Run from the project root with the environment active and the official YOLO11n
checkpoint in `models/`. Install the current requirements to add `lap`, the
linear assignment solver used by ByteTrack. [lap on PyPI](https://pypi.org/project/lap/0.5.14/)

```sh
python -m pip install -r requirements.txt
python -m redwatch --input data/input/traffic.mp4 --output outputs/tracked.mp4 --max-frames 120
```

Omit `--max-frames` for the full video. The CLI defaults to CPU, image size
640, detection confidence `0.1`, and NMS IoU `0.7`. Use `--conf`, `--iou`,
`--imgsz`, and `--tracker` to adjust these settings or supply another ByteTrack
YAML. The confidence default lets ByteTrack consider lower-confidence boxes
for its second matching stage. Use `--device 0` for a CUDA-enabled Colab
runtime. Run `python -m redwatch --help` for all options.

Open the exported MP4 to view the annotated cars, motorcycles, buses, and trucks.
The adjacent `.tracks.jsonl` file contains one record per emitted box, including
a one-based frame number, time in seconds from the first frame (based on source
FPS), an ID, the COCO class, the confidence, and the box and bottom-center
coordinates in source pixels. Boxes awaiting an ID use `null` in JSON and `ID -`
in the video. The summary counts observed unique tracker IDs. Occlusions and
reassociation can cause one physical vehicle to receive multiple IDs.

MP4 export preserves the frame dimensions and reported source FPS for supported
constant-rate footage with even dimensions. The OpenCV export is video-only and
uses a constant frame rate.

```sh
python -m unittest discover -s tests -v
```

## Layout

| Path | Purpose |
| --- | --- |
| `redwatch/` | Video tracking CLI, observations, and annotations |
| `configs/` | Project and camera configuration |
| `experiments/` | Exploratory scripts and notebooks |
| `tests/` | Environment smoke test and tracking regression tests |
| `data/input/` | Locally provided CCTV footage |
| `models/` | Local model weights |
| `outputs/` | Generated artifacts and Ultralytics settings |

Place authorized local video files in `data/input/`. The reference video is
linked for context. [CCTV video reference](https://www.youtube.com/watch?v=TR-C8egkjP8)

## Related academic work

- **Li et al. (2026), CVPR.** OA-SORT addresses association errors caused by
  partial occlusion in multi-object tracking. That reliability problem matters
  for RedWatch because evidence from the stop line and entry boundary must be
  attributable to the same vehicle across frames.
  [Occlusion-Aware SORT: Observing Occlusion for Robust Multi-Object Tracking](https://arxiv.org/abs/2603.06034)
- **Ma et al. (2026), CVPR.** DriveCombo benchmarks how autonomous-driving
  models reason about traffic rules in combination. RedWatch addresses a
  narrower CCTV question by evaluating the ordered crossings in the context of
  the signal phase. A vehicle can cross the stop line on red and enter on green.
  [DriveCombo: Benchmarking Compositional Traffic Rule Reasoning in Autonomous Driving](https://arxiv.org/abs/2603.01637)

### Implemented methods and resources

RedWatch uses YOLO11n detection, ByteTrack tracking, OpenCV HSV segmentation
for signal recognition, dual-line spatial analysis, and a deterministic
finite-state machine for temporal classification. OA-SORT and DriveCombo are
related work outside the implementation and evaluation.

- Model and sample image. [Ultralytics YOLO11](https://docs.ultralytics.com/models/yolo11/)
- Check Ultralytics' AGPL-3.0 and Enterprise licensing terms before distributing
  the project or integrating the model elsewhere. [Ultralytics licensing](https://www.ultralytics.com/license)
- Tracking method. [ByteTrack](https://github.com/ifzhang/ByteTrack)
- Image processing and HSV conversion. [OpenCV color spaces](https://docs.opencv.org/4.x/df/d9d/tutorial_py_colorspaces.html)

## Traffic signal recognition

Extract a source frame as a PNG and open it in an image viewer or editor that
shows pixel coordinates. Choose a tight rectangle around the lamps of the
signal facing the monitored approach. Enter its top-left corner, width, and
height as `roi: [x, y, width, height]` in a copy of the signal YAML.

```sh
python -m redwatch --input "data/input/Red Light Running Compilation.mp4" --inspect-frame 1 --frame-image outputs/phase3-frame1.png
python -m redwatch --input "data/input/Red Light Running Compilation.mp4" --output outputs/phase3-traffic.mp4 --max-frames 90 --signal-config configs/traffic_signal.yaml --show-signal-roi
```

The included calibration is for the central overhead signal in the first
continuous segment of the supplied 1280×720 clip. Recalibrate for camera
changes or cuts. A manual ROI assumes the signal stays inside the rectangle.

Each color score is the fraction of ROI pixels in the configured hue,
saturation, and brightness ranges. The leading color must clear the minimum
coverage and beat the runner-up by the configured margin. Three consecutive
observations confirm a color by default. Uncertain or conflicting observations
immediately produce `UNKNOWN` until a color is confirmed. The adjacent
`.signals.jsonl` records one observation per output frame. Non-null
`transition` fields mark stabilized state changes on the shared video timeline.
Omit `--signal-config` for vehicle-only processing.
[OpenCV HSV reference](https://docs.opencv.org/4.x/df/d9d/tutorial_py_colorspaces.html)

The timing summary separates initialization and the first frame from
steady-state processing. Model inference and ByteTrack times are included in
the model API time. Final MP4 flush and verification contribute to end-to-end
time.

## Directional line crossings

Spatial analysis uses consecutive ByteTrack bottom-center points. A track must
approach from outside a hysteresis band, intersect the finite line in the
monitored direction, and reach the far side of the band before an event is
confirmed. The bottom-center is a 2D estimate of road contact. Tight turns,
occlusion, partial boxes, and vehicle overhang can shift it relative to the
actual tires or bumper. A missing ID, missed frame, or exit from the monitored
polygon clears the track's crossing history. Each track ID can emit one event
per line in a run.

The supplied calibration covers frames 1–255 of the 1280×720 compilation.
The polygon isolates the central through movement from the camera-side
approach, moving up and right in the image. The central overhead signal
face points toward that approach and is visually aligned with the lane.
Line A follows the visible stop bar from approximately (790, 439) to
(1054, 457). Line B from (890, 397) to (1090, 413) is a virtual boundary
near the edge of the cross-traffic path. A later edit changes the scene
time, so the calibration is capped before that edit. Extend the cap only
after checking camera continuity and lane geometry.

Edit a copy of the spatial YAML using normalized points `[x / width, y / height]`.
Keep both lines inside a convex approach polygon at the same camera aspect
ratio, place B downstream of A, and set `direction` to the signed normalized
image displacement along the desired movement. `tolerance` is a fraction of
image height. Use the preview command to inspect alignment and update the
signal ROI separately if the resolution or camera framing changes.

```sh
python -m redwatch --input "data/input/Red Light Running Compilation.mp4" --inspect-frame 15 --signal-config configs/traffic_signal.yaml --spatial-config configs/spatial.yaml --frame-image outputs/phase4-calibration.png
python -m redwatch --input "data/input/Red Light Running Compilation.mp4" --output outputs/phase4-traffic.mp4 --max-frames 255 --signal-config configs/traffic_signal.yaml --show-signal-roi --spatial-config configs/spatial.yaml
```

The annotated MP4 shows the calibrated lines, approach, and tracked
bottom-center points in the polygon. The `.crossings.jsonl` and
`.crossings.csv` sidecars contain spatial events and signal observations.
`frame_number` and `timestamp_seconds` identify the sample at the crossing
and are shared with the tracking and signal records. The estimated
`crossing_timestamp_seconds` is interpolated between adjacent samples and
determines export order. `confirmed_frame_number` records when the point
cleared the hysteresis band.

## Experimental behavior classification

Enable classification on the calibrated segment with the existing spatial and
signal configurations:

```sh
python -m redwatch --input "data/input/Red Light Running Compilation.mp4" --output outputs/phase5-traffic.mp4 --max-frames 255 --signal-config configs/traffic_signal.yaml --show-signal-roi --spatial-config configs/spatial.yaml --classify
```

Each monitored tracker ID starts as UNKNOWN. Crossing A during confirmed red
makes the episode a provisional STOP_LINE_ENCROACHMENT. It becomes
SUSPECTED_RED_LIGHT_RUNNING only after a valid, later B crossing in the same
uninterrupted confirmed red phase. Both samples bracketing the interpolated
crossings must agree with the signal state. Missing track observations,
leaving the approach, or returning upstream invalidate an unfinished episode.
Crossings are compared by their interpolated times even if hysteresis confirms
them on the same frame or delivers them in a different order.

A provisional encroachment can finalize on a confirmed release to green if the
vehicle was continuously tracked after A, remained between the lines, and
never approached the B crossing band. COMPLIANT requires either ordered
crossings within one uninterrupted confirmed green phase or a sustained
upstream stop through a confirmed release to green. For stopping, the
bottom-center must remain within two spatial tolerance distances of its
stationary anchor for at least 0.75 seconds of confirmed red. A release may
include the green recognizer's confirmation delay while raw GREEN is continuous.
An incomplete observation at the clip end stays provisional.

The `.behavior.jsonl`, `.behavior.csv`, and `.behavior.summary.json`
sidecars contain one outcome per monitored tracker ID. An upgrade replaces the
provisional outcome and leaves its transition in the same record. The reports
preserve detection confidence at crossing confirmation separately from the
behavior decision. Finalized experimental outcomes have annotated evidence
PNGs. Box labels show `OK`, `ENC*` for provisional encroachment, `ENC` for
finalized encroachment, `SUS RLR`, or `?` for insufficient evidence. Tracker
IDs can fragment or switch, and the image-space observations are approximate.
These classifications are research observations, not legal determinations.

## Temporal validation and evaluation records

A crossing keeps the signal phase from its original observed frame interval.
It can arrive after spatial hysteresis confirms it, including after the signal
has changed. The classifier checks that the observed sample time, interpolated
time, and confirmation frame agree with the video clock. An uncertain sample
breaks the signal phase. Missing track samples, leaving the approach, or a
position jump exceeding two image heights per second break track continuity.
The jump cutoff is an image-space safeguard. Small identity switches can still
pass it, and unusually fast apparent motion can trigger it.

Behavior exports retain their original fields. The explicit
`*_interpolated_timestamp_seconds`, `*_observed_timestamp_seconds`, and
`*_confirmation_timestamp_seconds` fields distinguish the estimate from the
sample and the later hysteresis decision. The legacy `line_*_timestamp_seconds`
fields still mean interpolated crossing time. `decision_timestamp_seconds`
is the behavior decision time. If a continuously observed vehicle crosses B
after an encroachment has finalized at green release, that crossing is retained
as later context and does not change the decision. Reason codes and separate
approach-exit and missing-ID counts describe insufficient evidence. A missing
ID alone cannot establish that occlusion caused it.

The first calibration is capped at frames 1–255 of the original compilation.
The nighttime experiment uses a different calibration and a 120-frame
lossless excerpt. Local frame 1 maps to original frame 3721, and both clocks
advance at 30 FPS. The right overhead through signal controls the monitored
right through lane. The stop line follows the visible stop bar and Line B is a
virtual boundary. The original daylight calibration does not apply to this
footage. The excerpt can be regenerated with FFmpeg, which is only used for
preparing this experiment.

```sh
ffmpeg -nostdin -v error -i "data/input/Red Light Running Compilation.mp4" -vf 'trim=start_frame=3720:end_frame=3840,setpts=PTS-STARTPTS' -an -c:v libx264 -crf 0 -preset fast outputs/phase6-night-source.mp4
python -m redwatch --input outputs/phase6-night-source.mp4 --output outputs/phase6-night.mp4 --max-frames 120 --signal-config configs/signal_night.yaml --show-signal-roi --spatial-config configs/spatial_night.yaml --classify
```

For Phase 7, use the `evaluation_inputs` section of each behavior summary to
locate the frozen tracking, signal, and crossing records and their calibration
and detector settings. Use the same source frame range and the same records
for both methods. The crossing sidecar contains Line A for the single-line
baseline and both lines for the temporal method. No baseline metrics were
computed in Phase 6.

The analyzer keeps one compact signal tuple per processed frame, one small
episode record per monitored ID for final reporting, and a current-active ID
set. Each episode retains at most two crossing records and state changes
rather than full trajectories. The spatial tracker retains live approach
history and emitted crossing records. Frames and full tracking observations
are streamed to disk. This storage grows with processed frames and monitored
IDs, so the validated scene caps also bound the analysis state in these runs.

## Phase 7 comparative evaluation

Run the offline evaluation from the repository root with the existing Python
environment. It compares a single-line confirmed-red rule and the existing
RedWatch temporal replay against the same frozen observations. See the
[protocol](experiments/phase7/protocol.md) and preliminary
[visual annotations](experiments/phase7/annotations.csv). The annotation CSV
uses original frames and visually identified episodes. It has not been
independently verified.

The first two frozen runs are `outputs/phase6-traffic.*` and
`outputs/phase6-night.*`. The third excerpt covers original frames 3911–4030
and has its own right-through camera calibration. It was selected to include
an observable yellow-to-red change and was calibrated on the excerpt itself.
Create its frozen observations once if needed:

```sh
ffmpeg -nostdin -v error -i "data/input/Red Light Running Compilation.mp4" -vf 'trim=start_frame=3910:end_frame=4030,setpts=PTS-STARTPTS' -an -c:v libx264 -crf 0 -preset fast outputs/phase7-yellow-night-source.mp4
.venv/bin/python -m redwatch --input outputs/phase7-yellow-night-source.mp4 --output outputs/phase7-yellow-night.mp4 --max-frames 120 --signal-config configs/signal_yellow_night.yaml --show-signal-roi --spatial-config configs/spatial_yellow_night.yaml --classify
```

Run both methods without detector inference:

```sh
.venv/bin/python -m redwatch.evaluate --output outputs/phase7
.venv/bin/python -m unittest discover -s tests -q
```

The report, metrics CSVs, original evidence, charts, and exact input hashes
are written beneath `outputs/phase7/`. The comparison includes eligible
annotations even when matching or classification abstains. Whole-scene
tracker coverage is reported independently from scored episode coverage.

## Phase 8 research dashboard

The local frontend lives in [dashboard](dashboard/README.md). It uses the
frozen Phase 6 and Phase 7 records to show annotated playback, synchronized
events, preliminary evaluation, and methodology. The dashboard guide covers
asset preparation, startup, and checks.
