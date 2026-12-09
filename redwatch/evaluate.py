"""Compare single-line and RedWatch decisions using frozen scene records."""

import argparse
from collections import Counter, defaultdict
import csv
import hashlib
from importlib.metadata import version
import json
import math
from pathlib import Path
import platform
from statistics import median
import sys
from time import perf_counter

import cv2

from .behavior import BehaviorAnalyzer, SUSPECTED
from .spatial import SpatialAnalyzer
from .tracking import VehicleObservation

METHODS = ("single_line", "redwatch")
POSITIVE = "ALERT"
NEGATIVE = "NO_ALERT"
ABSTAIN = "ABSTAIN"


def baseline(crossings, signals, monitored_ids):
    decisions = dict.fromkeys(monitored_ids, ABSTAIN)
    relevant = (c for c in crossings if c["line"] == "A" and c["direction"] == "toward_intersection")
    seen = set()
    for crossing in sorted(relevant, key=lambda c: c["crossing_timestamp_seconds"]):
        tid, frame = crossing["tracking_id"], crossing["frame_number"]
        if tid not in decisions or tid in seen:
            continue
        seen.add(tid)
        if not 2 <= frame <= len(signals):
            continue
        before, current = signals[frame - 2:frame]
        states = (current["raw_state"], current["stabilized_state"])
        if (
            states[0] == states[1] and states[0] in ("RED", "YELLOW", "GREEN")
            and states == (before["raw_state"], before["stabilized_state"])
            and states == (crossing["raw_signal_state"], crossing["stabilized_signal_state"])
        ):
            decisions[tid] = POSITIVE if states[0] == "RED" else NEGATIVE
    return decisions


def proposed(source, spatial, fps, inputs):
    analyzer = BehaviorAnalyzer(source, spatial, fps)
    for frame, monitored, signal, confirmed, visible in inputs:
        analyzer.observe(frame, monitored, signal, confirmed, visible_vehicles=visible)
    return analyzer


def match_episodes(annotations, inputs, original_start, radius):
    matches = {}
    counts = Counter()
    for row in annotations:
        episode = row["episode_id"]
        if row["score_status"] != "eligible":
            matches[episode] = (row["score_status"], None)
            continue
        index = int(row["anchor_frame"]) - original_start
        if not 0 <= index < len(inputs):
            raise ValueError(f"Anchor outside the scene for {episode}.")
        point = (float(row["anchor_x"]), float(row["anchor_y"]))
        if not all(math.isfinite(axis) for axis in point):
            raise ValueError(f"Invalid visual anchor for {episode}.")
        candidates = {
            v.tracking_id for v in inputs[index][1] if math.dist(v.bottom_center, point) <= radius
        }
        if len(candidates) == 1:
            tid = candidates.pop()
            counts[tid] += 1
            matches[episode] = ("matched", tid)
        else:
            matches[episode] = ("no_anchor_match" if not candidates else "ambiguous_anchor", None)
    return {
        episode: ("shared_track_match", None) if tid is not None and counts[tid] > 1 else (status, tid)
        for episode, (status, tid) in matches.items()
    }


def metrics(pairs):
    counts = Counter()
    for truth, prediction in pairs:
        if truth:
            counts["tp" if prediction == POSITIVE else "fn"] += 1
        else:
            counts["fp" if prediction == POSITIVE else "tn"] += 1
        if prediction == ABSTAIN:
            counts["abstentions"] += 1
    tp, fp, tn, fn, abstain = (counts[key] for key in ("tp", "fp", "tn", "fn", "abstentions"))
    n = tp + fp + tn + fn

    def ratio(a, b):
        return a / b if b else None

    return dict(evaluated=n, tp=tp, fp=fp, tn=tn, fn=fn,
                precision=ratio(tp, tp + fp), recall=ratio(tp, tp + fn),
                f1=ratio(2 * tp, 2 * tp + fp + fn), accuracy=ratio(tp + tn, n),
                abstentions=abstain, coverage=ratio(n - abstain, n))


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_jsonl(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream]


def load_scene(spec):
    summary = Path(spec["summary"])
    archive = json.loads(summary.read_text())
    meta = archive["evaluation_inputs"]
    files = {name: summary.parent / meta[name] for name in ("tracks", "signals", "crossings")}
    signals, crossings = (read_jsonl(files[name]) for name in ("signals", "crossings"))
    start, end = spec["original_frames"]
    size = meta["frame_size"]
    if (
        meta["local_frame_range"] != [1, len(signals)]
        or len(signals) != end - start + 1
        or any(row["frame_number"] != i or not math.isclose(
            row["timestamp_seconds"], (i - 1) / meta["fps"], abs_tol=1e-9
        ) for i, row in enumerate(signals, 1))
    ):
        raise ValueError(f"Frame ranges disagree for {spec['scene']}.")
    spatial = SpatialAnalyzer(meta["spatial_calibration"], size)
    provenance = meta["spatial_calibration"].get("provenance", {})
    if provenance.get("original_frames", [1, len(signals)]) != spec["original_frames"]:
        raise ValueError(f"Source frame mapping disagrees for {spec['scene']}.")
    by_frame, events = defaultdict(list), defaultdict(list)
    for row in read_jsonl(files["tracks"]):
        frame = row["frame_number"]
        if not 1 <= frame <= len(signals) or row["timestamp_seconds"] != signals[frame - 1]["timestamp_seconds"]:
            raise ValueError(f"Track timeline disagrees for {spec['scene']}.")
        row["bottom_center"] = tuple(row["bottom_center"])
        by_frame[frame].append(VehicleObservation(**row))
    for crossing in crossings:
        if not 2 <= crossing["frame_number"] <= crossing["confirmed_frame_number"] <= len(signals):
            raise ValueError(f"Crossing frame range disagrees for {spec['scene']}.")
        events[crossing["confirmed_frame_number"]].append(crossing)
    inputs = []
    for signal in signals:
        i = signal["frame_number"]
        visible = by_frame[i]
        monitored = [v for v in visible if v.tracking_id is not None and spatial.inside(v.bottom_center)]
        inputs.append((i, monitored, signal, events[i], visible))
    provenance = {
        "scene": spec["scene"], "role": spec["role"], "original_frames": spec["original_frames"],
        "frozen_source": archive["source_video"],
        "archive": str(summary), "archive_sha256": digest(summary), "configuration": meta,
        "records": {name: {"path": str(path), "sha256": digest(path)} for name, path in files.items()},
    }
    return spatial, meta, provenance, inputs, crossings, signals


def measure(action, repeats):
    times = []
    for _ in range(repeats):
        start = perf_counter()
        value = action()
        times.append((perf_counter() - start) * 1000)
    return value, median(times)


def compare_scene(spec, annotations, repeats):
    spatial, meta, provenance, inputs, events, signals = load_scene(spec)
    ids = {vehicle.tracking_id for _, vehicles, *_ in inputs for vehicle in vehicles}
    decisions_a, a_ms = measure(lambda: baseline(events, signals, ids), repeats)
    replay, b_ms = measure(lambda: proposed(provenance["frozen_source"], spatial, meta["fps"], inputs), repeats)
    classifications = {r["tracking_id"]: r for r in replay.report()}
    decisions_b = {
        tid: (POSITIVE if row["classification"] == SUSPECTED else NEGATIVE)
        if row["status"] == "finalized" else ABSTAIN
        for tid, row in classifications.items()
    }
    start, end = spec["original_frames"]
    for row in annotations:
        if [int(row["original_start"]), int(row["original_end"])] != [start, end]:
            raise ValueError(f"Annotation scene bounds disagree for {row['episode_id']}.")
    matches = match_episodes(annotations, inputs, start, 0.06 * meta["frame_size"][1])
    observed_crossings = {(event["tracking_id"], event["line"]): event for event in events}
    rows = []
    for row in annotations:
        episode = row["episode_id"]
        status, tid = matches[episode]
        eligible = row["score_status"] == "eligible"
        truth = row["behavior"]
        if eligible and truth not in (SUSPECTED, "STOP_LINE_ENCROACHMENT", "COMPLIANT"):
            raise ValueError(f"Invalid eligible ground truth for {episode}.")
        entry = {
            "scene": spec["scene"], "episode_id": episode, "visual_identity": row["visual_identity"],
            "ground_truth": truth, "score_status": row["score_status"], "match_status": status,
            "matched_tracker_id": tid, "uncertainty": row["uncertainty"],
            "single_line": decisions_a.get(tid, ABSTAIN) if eligible else None,
            "redwatch": decisions_b.get(tid, ABSTAIN) if eligible else None,
            "redwatch_classification": classifications[tid]["classification"] if tid is not None else None,
        }
        for method in METHODS:
            p = entry[method]
            entry[f"{method}_outcome"] = (
                ("TP" if p == POSITIVE else "FN") if truth == SUSPECTED
                else ("FP" if p == POSITIVE else "TN")
            ) if eligible else None
        for line in ("A", "B"):
            crossing = observed_crossings.get((tid, line))
            observed = start - 1 + crossing["frame_number"] if crossing else None
            field = f"line_{line.lower()}"
            lo, hi = row[f"{field}_start_frame"], row[f"{field}_end_frame"]
            entry[f"{field}_observed_original_frame"] = observed
            entry[f"{field}_within_manual_bracket"] = int(lo) <= observed <= int(hi) if observed and lo and hi else None
        rows.append(entry)
    matched_ids = {tid for _, tid in matches.values() if tid is not None}
    distribution = [
        {"scene": spec["scene"], "method": "redwatch", "classification": label, "status": status, "count": count}
        for (label, status), count in sorted(Counter(
            (row["classification"], row["status"]) for row in classifications.values()
        ).items())
    ] + [
        {"scene": spec["scene"], "method": "single_line", "classification": label,
         "status": "abstained" if label == ABSTAIN else "decision", "count": count}
        for label, count in sorted(Counter(decisions_a.values()).items())
    ]
    performance = [
        {"scene": spec["scene"], "method": method, "frames": len(inputs), "repeats": repeats,
         "median_clip_ms": elapsed, "median_ms_per_frame": elapsed / len(inputs)}
        for method, elapsed in zip(METHODS, (a_ms, b_ms), strict=True)
    ]
    provenance.update({
        "monitored_tracker_ids": len(ids),
        "unassigned_alert_ids": {
            method: sorted(tid for tid, decision in predicted.items() if decision == POSITIVE and tid not in matched_ids)
            for method, predicted in zip(METHODS, (decisions_a, decisions_b), strict=True)
        },
    })
    return rows, distribution, performance, provenance


def write_csv(path, rows, empty_fields=()):
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]) if rows else empty_fields)
        writer.writeheader()
        writer.writerows(rows)


def compare_metrics(rows):
    return [
        {"method": method, **metrics((row["ground_truth"] == SUSPECTED, row[method])
                                      for row in rows if row["score_status"] == "eligible")}
        for method in METHODS
    ]


def evidence(original, rows, directory):
    directory.mkdir(parents=True, exist_ok=True)
    frames = sorted({int(n) for row in rows for n in row["evidence_frames"].split("|") if n})
    capture = cv2.VideoCapture(str(original))
    try:
        for index in frames:
            if not capture.set(cv2.CAP_PROP_POS_FRAMES, index - 1):
                raise RuntimeError(f"Could not seek original frame {index}.")
            ok, frame = capture.read()
            if not ok or not cv2.imwrite(str(directory / f"original-{index:04}.png"), frame):
                raise RuntimeError(f"Could not export original frame {index}.")
    finally:
        capture.release()
    return [f"evidence/original-{index:04}.png" for index in frames]


def charts(directory, comparison, distribution):
    import os
    os.environ.setdefault("MPLCONFIGDIR", str(directory / ".matplotlib"))
    cache = directory.resolve() / ".cache"
    cache.mkdir(exist_ok=True)
    os.environ.setdefault("XDG_CACHE_HOME", str(cache))
    import matplotlib
    matplotlib.use("Agg")
    from matplotlib import pyplot as plt

    fig, axes = plt.subplots(1, 2, figsize=(9, 4), layout="constrained")
    for ax, row, title in zip(axes, comparison, ("Single-line baseline", "RedWatch"), strict=True):
        matrix = [[row["tn"], row["fp"]], [row["fn"], row["tp"]]]
        ax.imshow(matrix, cmap="Blues", vmin=0, vmax=max(r["evaluated"] for r in comparison) or 1)
        for y in range(2):
            for x in range(2):
                ax.text(x, y, str(matrix[y][x]), ha="center", va="center", fontsize=16)
        ax.set(xticks=[0, 1], yticks=[0, 1], xticklabels=["No alert", "Alert"],
               yticklabels=["Negative", "Positive"], xlabel="Prediction", ylabel="Visual reference",
               title=f"{title}\nn = {row['evaluated']} preliminary episodes")
    fig.savefig(directory / "confusion-matrices.png", dpi=180, facecolor="white")
    plt.close(fig)

    labels = ["COMPLIANT", "STOP_LINE_ENCROACHMENT", SUSPECTED, "UNKNOWN"]
    redwatch = [row for row in distribution if row["method"] == "redwatch"]
    if not redwatch:
        return
    scenes = list(dict.fromkeys(row["scene"] for row in redwatch))
    fig, ax = plt.subplots(figsize=(8, 4))
    fig.subplots_adjust(left=0.2, bottom=0.28, right=0.97, top=0.87)
    left = [0] * len(scenes)
    for label, color in zip(labels, ("#3b8960", "#c7832d", "#b14e57", "#8b99a9"), strict=True):
        counts = [sum(r["count"] for r in redwatch if r["scene"] == s and r["classification"] == label)
                  for s in scenes]
        ax.barh(scenes, counts, left=left, color=color, label=label.replace("_", " ").title())
        left = [a + b for a, b in zip(left, counts, strict=True)]
    ax.set(xlabel="Monitored tracker episodes", title="RedWatch outcomes by calibrated excerpt")
    ax.invert_yaxis()
    ax.legend(loc="lower center", bbox_to_anchor=(0.5, -0.42), ncols=2, frameon=False)
    fig.savefig(directory / "classification-distribution.png", dpi=180, facecolor="white", bbox_inches="tight")
    plt.close(fig)


def report(directory, comparison, rows, summary):
    lines = [
        "# Phase 7 comparative evaluation", "",
        "RedWatch studies whether a second spatial boundary and temporal evidence help distinguish",
        "stop-line encroachment from an intersection entry on red. YOLO11n, ByteTrack, and OpenCV",
        "supply the shared observations. The project contribution is the calibrated dual-line,",
        "signal-context, and continuity logic. The single-line rule is a simplified comparator.",
        "", "## Preliminary visual reference", "",
        f"{summary['annotation_count']} visual annotations were recorded. "
        f"{comparison[0]['evaluated']} were eligible, and the others are listed below. "
        "Annotations were made from original frames by the assistant and lack independent human verification.",
        "", "| Scene | Original frames | Role | Monitored tracker IDs |",
        "| --- | --- | --- | ---: |",
    ]
    for scene in summary["scenes"]:
        start, end = scene["original_frames"]
        lines.append(f"| {scene['scene']} | {start}–{end} | {scene['role']} | {scene['monitored_tracker_ids']} |")
    lines += ["", "| Method | TP | FP | TN | FN | Precision | Recall | F1 | Accuracy | Coverage | Abstentions |",
              "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for row in comparison:
        values = [row[key] for key in ("method", "tp", "fp", "tn", "fn", "precision", "recall", "f1",
                                      "accuracy", "coverage", "abstentions")]
        lines.append("| " + " | ".join("undefined" if v is None else f"{v:.3f}" if isinstance(v, float)
                                       else str(v) for v in values) + " |")
    lines += ["", "## Episode review", ""]
    for row in rows:
        if row["score_status"] != "eligible":
            result = f"excluded from scoring ({row['score_status']}). {row['uncertainty']}"
        else:
            result = (f"{row['ground_truth']}. Single-line {row['single_line_outcome']}, "
                      f"RedWatch {row['redwatch_outcome']}. Match {row['match_status']}.")
        lines.append(f"- **{row['episode_id']}** {row['visual_identity']}. {result}")
    lines += ["", "## Coverage and timing", ""]
    for row in summary["tracker_episode_coverage"]:
        lines.append(f"- **{row['method']}** produced {row['decisions']} decisions and "
                     f"{row['abstentions']} abstentions across {row['monitored']} monitored tracker episodes. "
                     f"{row['unassigned_alerts']} alerts lacked an assigned eligible annotation.")
    lines += ["", "| Scene | Method | Median offline clip time (ms) |", "| --- | --- | ---: |"]
    for row in summary["performance"]:
        lines.append(f"| {row['scene']} | {row['method']} | {row['median_clip_ms']:.4f} |")
    lines += ["", "The benchmark excludes shared input loading and all detector and video work.",
              "", "## Interpretation and limitations", ""]
    for row in rows:
        if row["single_line_outcome"] == "FP" and row["redwatch_outcome"] == "TN":
            lines.append(f"- In {row['episode_id']}, the single-line alert was a false positive for the binary "
                         "task while the temporal replay produced no alert. A Line A alert alone cannot "
                         "separate a stop-line crossing on red from entry during green.")
    lines += [
        "- Development excerpts informed calibration. The supplementary excerpt was also calibrated on",
        "  the footage being scored. These episodes are descriptive examples and support no statistical",
        "  significance or population-level claim.",
        "- Perspective, partial occlusion, light bloom, identity switches, and missed tracking can change",
        "  crossing or matching decisions. Unassigned alerts lack evaluation labels and are reported separately.",
        "- Broader evaluation would require independently reviewed annotations, complete episode sampling,",
        "  and held-out cameras with stop, green, yellow, occlusion, and violations represented.",
        "", "## Reproduction", "",
        "The exported summary records input hashes, scene calibrations, commands, and software versions.",
        "See the experiment protocol, comparison tables, and original evidence alongside this report.",
        "", "[YOLO11](https://docs.ultralytics.com/models/yolo11/) · "
        "[ByteTrack](https://github.com/ifzhang/ByteTrack) · "
        "[OpenCV HSV](https://docs.opencv.org/4.x/df/d9d/tutorial_py_colorspaces.html) · "
        "[Original video reference](https://www.youtube.com/watch?v=TR-C8egkjP8)",
    ]
    (directory / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenes", type=Path, default=Path("experiments/phase7/scenes.json"))
    parser.add_argument("--annotations", type=Path, default=Path("experiments/phase7/annotations.csv"))
    parser.add_argument("--original", type=Path, default=Path("data/input/Red Light Running Compilation.mp4"))
    parser.add_argument("--output", type=Path, default=Path("outputs/phase7"))
    parser.add_argument("--repeats", type=int, default=9)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("--repeats must be positive.")
    specs = json.loads(args.scenes.read_text())
    with args.annotations.open(newline="", encoding="utf-8") as stream:
        annotations = list(csv.DictReader(stream))
    if (
        not annotations or len({r["episode_id"] for r in annotations}) != len(annotations)
        or {r["scene"] for r in annotations} - {r["scene"] for r in specs}
        or any(r["score_status"] not in ("eligible", "uncertain", "excluded") for r in annotations)
    ):
        parser.error("Provide unique annotations with valid scenes and score statuses.")
    groups = [compare_scene(spec, [r for r in annotations if r["scene"] == spec["scene"]], args.repeats)
              for spec in specs]
    rows, distribution, timing = ([item for group in groups for item in group[i]] for i in range(3))
    comparison = compare_metrics(rows)
    coverage = []
    for method in METHODS:
        outcomes = [row for row in distribution if row["method"] == method]
        monitored = sum(row["count"] for row in outcomes)
        abstentions = sum(row["count"] for row in outcomes if row["status"] in ("abstained", "provisional"))
        coverage.append({"method": method, "monitored": monitored, "decisions": monitored - abstentions,
                         "abstentions": abstentions, "coverage": (monitored - abstentions) / monitored if monitored else None,
                         "unassigned_alerts": sum(len(group[3]["unassigned_alert_ids"][method]) for group in groups)})
    args.output.mkdir(parents=True, exist_ok=True)
    source_dir = Path("experiments/phase7")
    for source, destination in (
        (args.annotations, "ground-truth.csv"), (source_dir / "annotation_template.csv", "annotation-template.csv"),
        (source_dir / "protocol.md", "protocol.md"),
    ):
        (args.output / destination).write_bytes(source.read_bytes())
    summary = {
        "annotation_count": len(annotations), "annotation_status_counts": dict(Counter(r["score_status"] for r in annotations)),
        "annotation_source": str(args.annotations), "annotations_sha256": digest(args.annotations),
        "original_video": str(args.original), "original_sha256": digest(args.original),
        "scenes": [group[3] for group in groups], "comparison": comparison, "performance": timing,
        "comparison_by_scene": {group[3]["scene"]: compare_metrics(group[0]) for group in groups},
        "tracker_episode_coverage": coverage,
        "error_episodes": {method: {outcome: [row["episode_id"] for row in rows
                                              if row[f"{method}_outcome"] == outcome]
                                    for outcome in ("FP", "FN")} for method in METHODS},
        "evidence": evidence(args.original, annotations, args.output / "evidence"),
        "command": [sys.executable, "-m", "redwatch.evaluate", *sys.argv[1:]],
        "software": {"python": platform.python_version(), "platform": platform.platform(),
                     **{package: version(package) for package in
                        ("torch", "torchvision", "ultralytics", "opencv-python", "numpy", "lap", "matplotlib")}},
    }
    for name, data in (("method-comparison", comparison), ("episode-comparison", rows),
                       ("classification-distribution", distribution), ("performance", timing),
                       ("tracker-coverage", coverage)):
        write_csv(args.output / f"{name}.csv", data, ("scene", "method", "classification", "status", "count"))
    (args.output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    if comparison[0]["evaluated"]:
        charts(args.output, comparison, distribution)
    report(args.output, comparison, rows, summary)
    print(json.dumps(comparison, indent=2))


if __name__ == "__main__":
    main()
