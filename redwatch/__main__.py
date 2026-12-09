"""Run YOLO11n and ByteTrack on a single continuous video."""

import argparse
from contextlib import nullcontext
import csv
from dataclasses import asdict
import json
import math
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

import cv2
import yaml

from .behavior import BehaviorAnalyzer, export_behavior
from .signal import SignalRecognizer
from .spatial import SpatialAnalyzer
from .tracking import VEHICLE_CLASSES, annotate, observations

ROOT = Path(__file__).resolve().parents[1]


def video_properties(capture):
    return (
        int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)),
        int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT)),
        capture.get(cv2.CAP_PROP_FPS),
    )


def verify_export(path, size, fps, frames):
    export = cv2.VideoCapture(str(path))
    try:
        width, height, written_fps = video_properties(export)
        readable, _ = export.read()
        if (
            not readable
            or (width, height) != size
            or not math.isclose(written_fps, fps, rel_tol=0.001)
            or int(export.get(cv2.CAP_PROP_FRAME_COUNT)) != frames
        ):
            raise RuntimeError("Exported MP4 failed the video integrity check.")
    finally:
        export.release()


def process_frames(capture, video_path, track_path, model, args, size, fps,
                   signal=None, signal_path=None, spatial=None, behavior=None):
    phases = dict.fromkeys(("decode", "model API", "inference", "ByteTrack",
                            "signal HSV", "annotation and records", "spatial", "behavior", "encode"), 0.0)

    def start_tracker_timer(_):
        nonlocal tracker_started
        tracker_started = perf_counter()

    def end_tracker_timer(_):
        phases["ByteTrack"] += perf_counter() - tracker_started

    tracker_started = 0.0
    writer = cv2.VideoWriter(str(video_path), cv2.VideoWriter_fourcc(*"mp4v"), fps, size)
    frame_number, first_frame, first_inference = 0, 0.0, 0.0
    classes, track_ids = set(), set()
    try:
        if not writer.isOpened():
            raise RuntimeError(f"Could not open MP4 writer for {args.output}.")
        signal_file = signal_path.open("w", encoding="utf-8") if signal else nullcontext()
        with signal_file as signal_records, track_path.open("w", encoding="utf-8") as records:
            while args.max_frames is None or frame_number < args.max_frames:
                frame_started = perf_counter()
                readable, frame = capture.read()
                decode_time = perf_counter() - frame_started
                if not readable:
                    break
                if frame.shape[:2][::-1] != size:
                    raise RuntimeError("The input frame dimensions changed during decoding.")
                frame_number += 1
                stage = perf_counter()
                (result,) = model.track(
                    frame, persist=True, tracker=str(args.tracker), classes=list(VEHICLE_CLASSES),
                    conf=args.conf, iou=args.iou, imgsz=args.imgsz, device=args.device,
                    verbose=False, save=False,
                )
                model_time = perf_counter() - stage
                stage = perf_counter()
                if signal:
                    signal_record = signal.observe(frame, frame_number, fps)
                signal_time = perf_counter() - stage if signal else 0.0
                vehicles = list(observations(result.boxes, frame_number, fps))
                stage = perf_counter()
                if spatial:
                    prior_events = len(spatial.events)
                    spatial.observe(vehicles, signal_record)
                spatial_time = perf_counter() - stage if spatial else 0.0
                stage = perf_counter()
                if behavior:
                    behavior.observe(
                        frame_number, (track.observation for track in spatial.history.values()),
                        signal_record, spatial.events[prior_events:], visible_vehicles=vehicles,
                    )
                    behavior.annotate(frame)
                behavior_time = perf_counter() - stage if behavior else 0.0
                stage = perf_counter()
                if signal:
                    signal_records.write(json.dumps(signal_record) + "\n")
                for observation in vehicles:
                    records.write(json.dumps(asdict(observation)) + "\n")
                    classes.add(observation.vehicle_class)
                    if observation.tracking_id is not None:
                        track_ids.add(observation.tracking_id)
                    annotate(frame, observation, behavior.style(observation.tracking_id) if behavior else None)
                if signal:
                    signal.annotate(frame, args.show_signal_roi)
                annotation_time = perf_counter() - stage
                stage = perf_counter()
                if spatial:
                    spatial.annotate(frame)
                    spatial_time += perf_counter() - stage
                stage = perf_counter()
                writer.write(frame)
                encode_time = perf_counter() - stage
                if frame_number == 1:
                    first_frame = perf_counter() - frame_started
                    first_inference = result.speed["inference"] / 1000
                    # Ultralytics registers its tracking hook during the first track() call.
                    callbacks = model.callbacks["on_predict_postprocess_end"]
                    callbacks.insert(0, start_tracker_timer)
                    callbacks.append(end_tracker_timer)
                else:
                    phases["decode"] += decode_time
                    phases["model API"] += model_time
                    phases["inference"] += result.speed["inference"] / 1000
                    phases["signal HSV"] += signal_time
                    phases["annotation and records"] += annotation_time
                    phases["spatial"] += spatial_time
                    phases["behavior"] += behavior_time
                    phases["encode"] += encode_time
    finally:
        writer.release()
    if not frame_number:
        raise RuntimeError(f"No frames could be decoded from {args.input}.")
    return frame_number, classes, track_ids, first_frame, first_inference, phases


def inspect_frame(args):
    capture = cv2.VideoCapture(str(args.input))
    try:
        if not capture.isOpened() or not capture.set(cv2.CAP_PROP_POS_FRAMES, args.inspect_frame - 1):
            raise ValueError(f"Could not seek to frame {args.inspect_frame} in {args.input}.")
        ok, frame = capture.read()
        if not ok:
            raise ValueError(f"Could not decode frame {args.inspect_frame} from {args.input}.")
        if args.frame_image.suffix.lower() != ".png" or args.frame_image.resolve() == args.input.resolve():
            raise ValueError("--frame-image must be a separate .png destination.")
        args.frame_image.parent.mkdir(parents=True, exist_ok=True)
        if args.spatial_config:
            spatial = SpatialAnalyzer.from_file(args.spatial_config, frame.shape[:2][::-1], args.input)
            if spatial.last_frame is not None and args.inspect_frame > spatial.last_frame:
                raise ValueError("Frame is outside the validated spatial calibration.")
            spatial.annotate(frame)
        if args.signal_config:
            signal = SignalRecognizer.from_file(args.signal_config)
            signal.annotate(frame, args.show_signal_roi or bool(args.spatial_config))
        if not cv2.imwrite(str(args.frame_image), frame):
            raise RuntimeError(f"Could not write {args.frame_image}.")
        print(f"Frame {args.inspect_frame} ({frame.shape[1]}x{frame.shape[0]}): {args.frame_image}")
    finally:
        capture.release()


def export_crossings(events, json_path, csv_path):
    fields = (
        "tracking_id", "vehicle_class", "line", "direction", "frame_number", "timestamp_seconds",
        "crossing_timestamp_seconds", "previous_position", "current_position", "crossing_position",
        "raw_signal_state", "stabilized_signal_state", "confirmed_frame_number",
    )
    for_event = sorted(events, key=lambda event: event["crossing_timestamp_seconds"])
    with json_path.open("w", encoding="utf-8") as json_file, csv_path.open(
        "w", encoding="utf-8", newline=""
    ) as csv_file:
        writer = csv.DictWriter(csv_file, fieldnames=fields)
        writer.writeheader()
        for event in for_event:
            json_file.write(json.dumps(event) + "\n")
            writer.writerow({
                key: json.dumps(value) if isinstance(value, tuple) else value
                for key, value in event.items()
            })


def run(args):
    started = perf_counter()
    if not args.input.is_file():
        raise FileNotFoundError(f"Input video does not exist: {args.input}")
    if args.inspect_frame is not None:
        inspect_frame(args)
        return
    if not args.weights.is_file():
        raise FileNotFoundError(f"YOLO11n weights do not exist: {args.weights}")
    tracks = args.output.with_suffix(".tracks.jsonl")
    signal = SignalRecognizer.from_file(args.signal_config) if args.signal_config else None
    signals = args.output.with_suffix(".signals.jsonl") if signal else None
    crossing_paths = [
        args.output.with_suffix(extension) for extension in (".crossings.jsonl", ".crossings.csv")
    ] if args.spatial_config else []
    behavior_paths = [
        args.output.with_suffix(extension)
        for extension in (".behavior.jsonl", ".behavior.csv", ".behavior.summary.json")
    ] if args.classify else []
    sidecars = crossing_paths + behavior_paths
    destinations = [args.output, tracks, *sidecars] + ([signals] if signals else [])
    if args.input.resolve() in {path.resolve() for path in destinations}:
        raise ValueError("Export paths must differ from the input video path.")
    config = yaml.safe_load(args.tracker.read_text(encoding="utf-8"))
    if not isinstance(config, dict) or config.get("tracker_type") != "bytetrack":
        raise ValueError("Tracker YAML must configure tracker_type: bytetrack.")

    capture = cv2.VideoCapture(str(args.input))
    try:
        width, height, fps = video_properties(capture)
        if not capture.isOpened() or min(width, height) <= 0 or not math.isfinite(fps) or fps <= 0:
            raise ValueError(f"Could not read video dimensions and FPS from {args.input}.")
        if width % 2 or height % 2:
            raise ValueError("MP4 export requires even dimensions to preserve the source frame size.")
        print(f"Input: {width}x{height} at {fps:g} FPS", flush=True)

        size = (width, height)
        spatial = SpatialAnalyzer.from_file(args.spatial_config, size, args.input) if args.spatial_config else None
        if spatial and spatial.last_frame is not None:
            args.max_frames = min(args.max_frames or spatial.last_frame, spatial.last_frame)
            print(f"Spatial calibration limited to frames 1–{args.max_frames}", flush=True)
        behavior = BehaviorAnalyzer(args.input, spatial, fps) if args.classify else None
        args.output.parent.mkdir(parents=True, exist_ok=True)
        config_dir = ROOT / "outputs" / "ultralytics"
        config_dir.mkdir(parents=True, exist_ok=True)
        os.environ.setdefault("YOLO_CONFIG_DIR", str(config_dir))
        os.environ.setdefault("MPLCONFIGDIR", str(ROOT / "outputs" / "matplotlib"))
        os.environ.setdefault("YOLO_AUTOINSTALL", "false")

        import torch
        from ultralytics import YOLO

        if args.device == "cpu":
            torch.set_num_threads(2)
        model = YOLO(str(args.weights))
        with TemporaryDirectory(dir=args.output.parent) as temp:
            video_path = Path(temp) / "video.mp4"
            track_path = Path(temp) / "tracks.jsonl"
            signal_path = Path(temp) / "signals.jsonl"
            initialization = perf_counter() - started
            frames, classes, track_ids, first_frame, first_inference, phases = process_frames(
                capture, video_path, track_path, model, args, size, fps, signal, signal_path, spatial, behavior
            )
            verify_export(video_path, size, fps, frames)
            if spatial:
                export_crossings(spatial.events, *(Path(temp) / path.name for path in crossing_paths))
            if behavior:
                summary = export_behavior(
                    behavior, video_path, *(Path(temp) / path.name for path in behavior_paths),
                    output_stem=args.output.stem,
                    evaluation_inputs={
                        "local_frame_range": [1, frames], "fps": fps, "frame_size": size,
                        "tracks": tracks.name, "signals": signals.name,
                        "crossings": crossing_paths[0].name,
                        "detector": {"weights": str(args.weights), "classes": list(VEHICLE_CLASSES),
                                     "confidence": args.conf, "iou": args.iou, "image_size": args.imgsz,
                                     "device": args.device},
                        "tracker": config,
                        "signal_calibration": yaml.safe_load(args.signal_config.read_text(encoding="utf-8")),
                        "spatial_calibration": yaml.safe_load(args.spatial_config.read_text(encoding="utf-8")),
                    },
                )
                sidecars.extend(args.output.parent / row["path"] for row in summary["evidence_images"])
            for destination in sidecars:
                (Path(temp) / destination.name).replace(destination)
            track_path.replace(tracks)
            if signals:
                signal_path.replace(signals)
            video_path.replace(args.output)
    finally:
        capture.release()
    elapsed = perf_counter() - started
    print(f"Processed frames: {frames}")
    print(f"Detected classes: {', '.join(sorted(classes)) or 'none'}")
    print(f"Observed unique tracking IDs: {len(track_ids)}")
    print(f"Average model inference: {(first_inference + phases['inference']) * 1000 / frames:.2f} ms/frame")
    print(f"Initialization: {initialization:.2f} s | First frame incl. warm-up: {first_frame:.2f} s")
    if frames > 1:
        print("Steady-state timing (ms/frame): " + ", ".join(
            f"{name} {seconds * 1000 / (frames - 1):.2f}" for name, seconds in phases.items()
        ))
        steady_seconds = sum(phases[name] for name in (
            "decode", "model API", "signal HSV", "annotation and records", "spatial", "behavior", "encode"
        ))
        print(f"Steady-state processing: {(frames - 1) / steady_seconds:.2f} FPS")
    print(f"End-to-end processing: {frames / elapsed:.2f} FPS in {elapsed:.2f} s")
    if spatial:
        counts = {name: sum(event["line"] == name for event in spatial.events) for name in spatial.lines}
        print(f"Crossings: Line A {counts['A']}, Line B {counts['B']}")
        print("Crossing data: " + ", ".join(map(str, crossing_paths)))
    if behavior:
        print(f"Behavior counts: {summary['classification_counts']}")
        print("Behavior data: " + ", ".join(map(str, behavior_paths)))
    if signals:
        print(f"Signal data: {signals}")
    print(f"Annotated MP4: {args.output}\nTracking data: {tracks}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path, help="Local input video")
    parser.add_argument("--output", type=Path, default=ROOT / "outputs" / "tracked.mp4")
    parser.add_argument("--weights", type=Path, default=ROOT / "models" / "yolo11n.pt")
    parser.add_argument("--tracker", type=Path, default=ROOT / "configs" / "bytetrack.yaml")
    parser.add_argument("--device", default="cpu", help="Inference device, e.g. cpu or 0 for CUDA")
    parser.add_argument("--imgsz", type=int, default=640, help="Inference image size")
    parser.add_argument("--conf", type=float, default=0.1, help="Detection confidence threshold")
    parser.add_argument("--iou", type=float, default=0.7, help="Detection NMS IoU threshold")
    parser.add_argument("--max-frames", type=int, help="Process this many consecutive frames from the start")
    parser.add_argument("--signal-config", type=Path, help="Enable HSV recognition with a calibrated YAML")
    parser.add_argument("--show-signal-roi", action="store_true", help="Draw the configured signal ROI")
    parser.add_argument("--inspect-frame", type=int, help="Export a source PNG at this one-based frame number")
    parser.add_argument("--frame-image", type=Path, default=ROOT / "outputs" / "signal-frame.png")
    parser.add_argument("--spatial-config", type=Path, help="Enable calibrated lines and approach")
    parser.add_argument("--classify", action="store_true", help="Classify episodes using signal and crossing history")
    args = parser.parse_args()
    if args.classify and (not args.spatial_config or args.inspect_frame is not None):
        parser.error("--classify requires --spatial-config and a video processing run.")
    if args.spatial_config and not args.signal_config:
        parser.error("--spatial-config requires --signal-config for crossing context.")
    if args.inspect_frame is not None and args.inspect_frame < 1:
        parser.error("--inspect-frame must be positive.")
    if args.show_signal_roi and not args.signal_config:
        parser.error("--show-signal-roi requires --signal-config.")
    if not 0 < args.conf <= 1 or not 0 <= args.iou <= 1:
        parser.error("--conf must be in (0, 1] and --iou must be in [0, 1].")
    if args.imgsz < 32 or (args.max_frames is not None and args.max_frames < 1):
        parser.error("--imgsz must be at least 32 and --max-frames must be positive.")
    if args.output.suffix.lower() != ".mp4":
        parser.error("--output must have an .mp4 extension.")
    try:
        run(args)
    except (OSError, ValueError, RuntimeError, AssertionError, ImportError, AttributeError, cv2.error, yaml.YAMLError) as exc:
        parser.exit(1, f"RedWatch: {exc}\n")


if __name__ == "__main__":
    main()
