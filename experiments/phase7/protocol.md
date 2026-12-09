# Phase 7 evaluation protocol

The task is to detect an operational red-light-running episode in a calibrated
camera approach. A positive requires the visually followed vehicle to pass
the stop line and then the virtual intersection-entry boundary during the
same visible red phase. A red stop-line crossing followed by a green entry is
a negative for this binary task. The boundary and visually estimated vehicle
footprint are research conventions. Camera perspective and bloom limit
single-frame precision.

Annotations use original, unannotated footage, a visual description of each
vehicle, and manually estimated crossing brackets. The CSV uses one-based
original frames and original-video seconds, with frame 1 at zero. The
annotation is a preliminary assistant visual review without independent
human verification. The two Phase 6 excerpts were used during development.
The added yellow-to-red excerpt was selected for signal diversity. Its
calibration was prepared on the same excerpt, so it is supplementary rather
than a blinded or held-out test. Reference examples were selected for
visibility and scenario diversity. This is not an exhaustive vehicle census.
No distinct in-scope compliant stop through release or stand-alone green
traversal was confidently identified for scoring in these excerpts.

## Related work and design rationale

- **Li et al. (2026), CVPR.** OA-SORT studies association errors when objects
  are partially occluded. Gaps and ID switches make it harder to establish
  whether the same vehicle crossed both boundaries.
  The protocol keeps fragmented IDs separate and records ambiguous matches.
  [Occlusion-Aware SORT: Observing Occlusion for Robust Multi-Object Tracking](https://arxiv.org/abs/2603.06034)
- **Ma et al. (2026), CVPR.** DriveCombo benchmarks compositional traffic-rule
  reasoning in autonomous driving. It provides context for RedWatch's narrower
  test of whether an ordered pair of crossings occurred during the same
  confirmed red phase. A red stop-line crossing followed by green entry is a
  negative under this protocol.
  [DriveCombo: Benchmarking Compositional Traffic Rule Reasoning in Autonomous Driving](https://arxiv.org/abs/2603.01637)

The implemented pipeline uses YOLO11n, ByteTrack, OpenCV HSV segmentation,
dual-line spatial analysis, and a deterministic finite-state machine for
temporal classification. The comparison below uses RedWatch's frozen
observations. Neither OA-SORT nor DriveCombo is implemented or evaluated here.

## Shared data and matching

- Read the frozen tracks, signal samples, and directional crossings listed
  by each run summary. Both methods use the same frame range and detections.
- At each eligible annotation's exact anchor frame, find tracker bottom-center
  points within 6% of image height of the manually marked lower vehicle point.
  Frame references are converted from original to clip-local coordinates.
- One candidate is required. Zero or multiple candidates produce an unmatched
  or ambiguous annotation. If one tracker matches two eligible annotations,
  both matches are rejected as ambiguous. Matching does not use predicted
  class, crossing outcome, or ground-truth behavior.
- Each method gives at most one alert per tracker episode. Fragmented IDs
  are kept separate. Unassigned alerts are disclosed separately because their
  error status cannot be inferred from this annotation set.
- Only annotations marked eligible contribute to binary metrics. Out-of-scope
  and uncertain annotations are reported with reasons. Eligible annotations
  remain in the denominator even when identity matching fails.

## Methods and scoring

Method A alerts on the first valid directional Line A crossing when both
samples bracketing it agree on confirmed red. A known non-red bracket is a
no-alert decision. Missing or ambiguous A evidence is an abstention.
This deliberately simple baseline does not use Line B, downstream
tracking, or signal continuity after A. It represents this experiment's
single-line rule.

Method B replays the existing RedWatch temporal classifier on the same frozen
records. Only finalized suspected red-light running emits a positive alert.
Finalized compliant or encroachment decisions are negatives. An unresolved
or unknown episode is counted as an abstention.

Binary scoring treats any eligible episode without a positive alert as a
negative prediction. Therefore an abstention on a positive is a false
negative, and an abstention on a negative contributes a binary true negative
while remaining visible in coverage. Report decisions and abstentions
separately. Undefined metrics remain null. Results are descriptive, with no
significance claim or population-level estimate.

Timing uses the median of nine offline CPU classification passes. Shared
JSON parsing, approach filtering, detector inference, frame handling, and
artifact generation are excluded. Method A scans crossing events. Method B
replays per-frame signal and tracking evidence, so the measurements reflect
different algorithmic workloads over the same prepared observations.

The analyst knew the earlier Phase 6 findings. Annotation brackets are an
additional timing check on matched episodes. They do not change the frozen
identity-matching rule or binary score.
