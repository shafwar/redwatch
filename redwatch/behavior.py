"""Causal evaluation of monitored vehicle episodes."""

from collections import Counter
import csv
from dataclasses import dataclass, field
import json
import math
from pathlib import Path

import cv2

UNKNOWN = "UNKNOWN"
COMPLIANT = "COMPLIANT"
ENCROACHMENT = "STOP_LINE_ENCROACHMENT"
SUSPECTED = "SUSPECTED_RED_LIGHT_RUNNING"
STYLES = {
    COMPLIANT: ((85, 215, 105), "OK"),
    ENCROACHMENT: ((35, 190, 245), "ENC"),
    SUSPECTED: ((75, 75, 250), "SUS RLR"),
    UNKNOWN: ((175, 175, 175), "?"),
}
REASONS = {
    "NO_DIRECTIONAL_CROSSINGS": "No qualifying stop or directional crossing was observed.",
    "LEFT_APPROACH": "The track was still visible outside the monitored approach.",
    "TRACK_NOT_OBSERVED": "The tracker did not emit this ID on the next frame.",
    "TRACK_DISCONTINUITY": "Tracking was interrupted by a gap, approach exit, or abrupt position jump.",
    "MISSING_LINE_A": "Line B was observed without prior Line A evidence.",
    "RETURNED_UPSTREAM": "The track returned upstream of Line A, interrupting the crossing episode.",
    "INVALID_CROSSING_ORDER": "Crossings were not in Line A then Line B order.",
    "UNCERTAIN_CROSSING_SIGNAL": "The crossing interval did not have agreeing raw and stabilized signal evidence.",
    "ENTERED_BEFORE_RED": "Line A was crossed under a confirmed non-red signal before Line B under red.",
    "SIGNAL_PHASE_INTERRUPTED": "Crossings did not share an uninterrupted confirmed red or green phase.",
    "LINE_A_ONLY_NON_RED": "Only Line A was observed, without a confirmed red crossing.",
    "ENCROACHMENT_PENDING": "Crossed Line A on red; waiting for Line B or a tracked signal release.",
    "ENCROACHMENT_UNRESOLVED": "Line A was crossed on red, but the episode outcome lacks continuous evidence.",
    "ENCROACHMENT_OBSERVED_RELEASE": "Crossed Line A on red and was tracked between the lines through confirmed green.",
    "CONTINUOUS_RED_TRAVERSAL": "Line A then Line B with continuous tracking and the same confirmed red phase.",
    "CONTINUOUS_GREEN_TRAVERSAL": "Line A then Line B during one continuous confirmed green phase.",
    "UPSTREAM_STOP_THROUGH_GREEN": "Sustained upstream stop on red and remained upstream until confirmed green.",
}


@dataclass(slots=True)
class Episode:
    first_frame: int
    last: object
    run_start: int
    vehicle_class: str
    last_upstream_a: int = 0
    last_near_b: int = 0
    gaps: int = 0
    departures: Counter = field(default_factory=Counter)
    position_jumps: int = 0
    stop_phase: str | None = None
    stop_start: int = 0
    stop_last_red: int = 0
    stop_anchor: tuple | None = None
    crossings: dict = field(default_factory=dict)
    classification: str = UNKNOWN
    previous_classification: str = UNKNOWN
    finalized: bool = False
    decision_frame: int | None = None
    reason_code: str = "NO_DIRECTIONAL_CROSSINGS"
    transitions: list = field(default_factory=list)


class BehaviorAnalyzer:
    def __init__(self, source, spatial, fps):
        self.source = str(source)
        self.spatial = spatial
        self.fps = fps
        self.max_step = 2 * spatial.image_height / fps
        self.stop_frames = max(2, math.ceil(0.75 * fps) + 1)
        self.timeline = [(UNKNOWN, UNKNOWN, None)]  # One-based frame indexing.
        self.green_after_red = None
        self.episodes = {}
        self.active = set()
        self.peak_active = 0
        self.counts = Counter()

    def transition(self, episode, state, reason_code, frame, finalized=False):
        before = (episode.classification, episode.finalized)
        after = (state, finalized)
        episode.reason_code = reason_code
        if before == after:
            return
        if before[0] != UNKNOWN:
            self.counts[before] -= 1
        if state != UNKNOWN:
            self.counts[after] += 1
        episode.previous_classification = episode.classification
        episode.classification, episode.finalized = after
        episode.decision_frame = frame
        episode.transitions.append({
            "frame_number": frame, "from": before[0], "to": state,
            "timestamp_seconds": self.timestamp(frame),
            "status": "finalized" if finalized else "provisional",
            "reason_code": reason_code, "reason": REASONS[reason_code],
        })

    def timestamp(self, frame):
        return (frame - 1) / self.fps if frame is not None else None

    def observe(self, frame, vehicles, signal, crossings, visible_vehicles=None):
        if frame != len(self.timeline) or signal.get("frame_number", frame) != frame:
            raise ValueError("Behavior analysis requires consecutive, synchronized signal frames.")
        raw, stable = signal["raw_state"], signal["stabilized_state"]
        prior_raw, prior_stable, prior_phase = self.timeline[-1]
        known = raw == stable and raw != UNKNOWN
        phase = (prior_phase if raw == prior_raw == prior_stable else f"{raw}:{frame}") if known else None
        self.timeline.append((raw, stable, phase))

        if raw == "GREEN" and stable in (UNKNOWN, "GREEN"):
            if prior_phase and prior_stable == "RED":
                self.green_after_red = prior_phase
        else:
            self.green_after_red = None
        released = self.green_after_red if phase and stable == "GREEN" else None

        current = {vehicle.tracking_id: vehicle for vehicle in vehicles}
        departed = self.active - current.keys()
        visible = {vehicle.tracking_id for vehicle in visible_vehicles} if departed and visible_vehicles is not None else set()
        for track_id in departed:
            episode = self.episodes[track_id]
            episode.gaps += 1
            reason = "LEFT_APPROACH" if track_id in visible else "TRACK_NOT_OBSERVED"
            episode.departures[reason] += 1
            if not episode.finalized:
                self.transition(episode, UNKNOWN, reason, frame)
        self.active = set(current)
        self.peak_active = max(self.peak_active, len(current))

        for track_id, vehicle in current.items():
            episode = self.episodes.get(track_id)
            if episode is None:
                episode = self.episodes[track_id] = Episode(frame, vehicle, frame, vehicle.vehicle_class)
            else:
                consecutive = episode.last.frame_number == frame - 1
                jump = consecutive and math.dist(episode.last.bottom_center, vehicle.bottom_center) > self.max_step
                if jump:
                    episode.position_jumps += 1
                if jump or not consecutive:
                    episode.run_start = frame
                    episode.stop_anchor = episode.stop_phase = None
            episode.last = vehicle
            if self.spatial.lines["A"].side(vehicle.bottom_center) <= -self.spatial.tolerance:
                episode.last_upstream_a = frame
            if self.spatial.lines["B"].side(vehicle.bottom_center) >= -self.spatial.tolerance:
                episode.last_near_b = frame
            if not episode.finalized:
                self.update_stop(episode, frame, phase, stable)

        for crossing in sorted(crossings, key=lambda item: item["crossing_timestamp_seconds"]):
            episode = self.episodes.get(crossing["tracking_id"])
            if (
                episode is not None and crossing["tracking_id"] in self.active
                and crossing["direction"] == "toward_intersection"
                and crossing["line"] in ("A", "B") and crossing["line"] not in episode.crossings
            ):
                self.validate_crossing(crossing, frame)
                if episode.finalized:
                    anchor = episode.decision_frame
                    if "A" in episode.crossings:
                        line_a_frame = episode.crossings["A"][0]["frame_number"]
                        if episode.last_upstream_a >= line_a_frame:
                            continue
                        anchor = line_a_frame - 1
                    if episode.run_start > anchor:
                        continue
                episode.crossings[crossing["line"]] = (crossing, episode.last.confidence)

        for track_id in self.active:
            episode = self.episodes[track_id]
            if not episode.finalized:
                self.evaluate(episode, frame, phase, released)

        if released:
            self.green_after_red = None

    def validate_crossing(self, crossing, frame):
        observed = crossing["frame_number"]
        when = crossing["crossing_timestamp_seconds"]
        if (
            not 2 <= observed <= frame or crossing["confirmed_frame_number"] != frame
            or not math.isclose(crossing["timestamp_seconds"], self.timestamp(observed), abs_tol=1e-9)
            or not self.timestamp(observed - 1) - 1e-9 <= when <= self.timestamp(observed) + 1e-9
        ):
            raise ValueError("Crossing timestamps or confirmation frame are not synchronized.")

    def update_stop(self, episode, frame, phase, stable):
        point = episode.last.bottom_center
        upstream = self.spatial.lines["A"].side(point) <= -self.spatial.tolerance
        if not upstream:
            episode.stop_anchor = episode.stop_phase = None
            return
        moved = episode.stop_anchor is None or math.dist(point, episode.stop_anchor) > 2 * self.spatial.tolerance
        if phase and stable == "RED":
            if moved or episode.stop_phase != phase:
                episode.stop_anchor, episode.stop_start, episode.stop_phase = point, frame, phase
            episode.stop_last_red = frame
        elif moved or episode.stop_phase != self.green_after_red:
            episode.stop_anchor = episode.stop_phase = None

    def crossing_phase(self, crossing):
        frame = crossing["frame_number"]
        # The crossing is interpolated. A signal change inside that interval is ambiguous.
        before, now = self.timeline[frame - 1], self.timeline[frame]
        return now[2] if before == now and now[:2] == (
            crossing["raw_signal_state"], crossing["stabilized_signal_state"]
        ) else None

    def evaluate(self, episode, frame, phase, released):
        a = episode.crossings["A"][0] if "A" in episode.crossings else None
        b = episode.crossings["B"][0] if "B" in episode.crossings else None
        state, reason, final = UNKNOWN, "NO_DIRECTIONAL_CROSSINGS", False
        if a:
            episode.vehicle_class = a["vehicle_class"]
        if b and not a:
            reason = "MISSING_LINE_A"
        elif a and episode.run_start > a["frame_number"] - 1:
            reason = "TRACK_DISCONTINUITY"
        elif a and episode.last_upstream_a >= a["frame_number"]:
            reason = "RETURNED_UPSTREAM"
        elif a and b:
            if a["crossing_timestamp_seconds"] >= b["crossing_timestamp_seconds"]:
                reason = "INVALID_CROSSING_ORDER"
            else:
                phase_a, phase_b = self.crossing_phase(a), self.crossing_phase(b)
                if phase_a and phase_a == phase_b and phase_a.startswith("RED:"):
                    state, final = SUSPECTED, True
                    reason = "CONTINUOUS_RED_TRAVERSAL"
                elif phase_a and phase_a == phase_b and phase_a.startswith("GREEN:"):
                    state, final = COMPLIANT, True
                    reason = "CONTINUOUS_GREEN_TRAVERSAL"
                elif not phase_a or not phase_b:
                    reason = "UNCERTAIN_CROSSING_SIGNAL"
                elif phase_b.startswith("RED:") and not phase_a.startswith("RED:"):
                    reason = "ENTERED_BEFORE_RED"
                else:
                    reason = "SIGNAL_PHASE_INTERRUPTED"
        elif a:
            phase_a = self.crossing_phase(a)
            if phase_a and phase_a.startswith("RED:"):
                point = episode.last.bottom_center
                if (
                    released == phase_a and episode.last_near_b < a["frame_number"]
                    and self.spatial.lines["A"].side(point) >= self.spatial.tolerance
                    and self.spatial.lines["B"].side(point) <= -self.spatial.tolerance
                ):
                    state, final = ENCROACHMENT, True
                    reason = "ENCROACHMENT_OBSERVED_RELEASE"
                elif phase_a == phase:
                    state = ENCROACHMENT
                    reason = "ENCROACHMENT_PENDING"
                else:
                    reason = "ENCROACHMENT_UNRESOLVED"
            else:
                reason = "LINE_A_ONLY_NON_RED" if phase_a else "UNCERTAIN_CROSSING_SIGNAL"
        elif (
            released and episode.stop_phase == released
            and episode.stop_last_red - episode.stop_start + 1 >= self.stop_frames
        ):
            state, final = COMPLIANT, True
            reason = "UPSTREAM_STOP_THROUGH_GREEN"
        self.transition(episode, state, reason, frame, final)

    def style(self, track_id):
        episode = self.episodes.get(track_id)
        state = episode.classification if episode else UNKNOWN
        color, label = STYLES[state]
        return color, label + "*" if state == ENCROACHMENT and not episode.finalized else label

    def annotate(self, frame):
        text = (
            f"OK {self.counts[COMPLIANT, True]}  ENC* {self.counts[ENCROACHMENT, False]}  "
            f"ENC {self.counts[ENCROACHMENT, True]}  SUS {self.counts[SUSPECTED, True]}"
        )
        cv2.rectangle(frame, (8, 43), (280, 69), (24, 24, 24), cv2.FILLED)
        cv2.putText(frame, text, (16, 61), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (235, 235, 235), 1, cv2.LINE_AA)

    def report(self):
        clip_end = len(self.timeline) - 1
        rows = []
        for index, (track_id, episode) in enumerate(self.episodes.items(), 1):
            status = "finalized" if episode.finalized else "provisional"
            limits = ["Experimental; association uses tracker IDs and estimated box bottom-centers."]
            if episode.gaps:
                limits.append("Track left the monitored region or observations were missing.")
            if episode.position_jumps:
                limits.append("At least one abrupt image-position jump interrupted tracking continuity.")
            if not episode.finalized:
                limits.append("A finalized outcome was not established.")
                if episode.last.frame_number == clip_end:
                    limits.append("The track was still in the monitored approach at the clip boundary.")
            if "A" not in episode.crossings or "B" not in episode.crossings:
                limits.append("One or both directional crossing records are absent.")
            row = {
                "event_id": f"E{index:04d}", "tracking_id": track_id,
                "vehicle_class": episode.vehicle_class, "classification": episode.classification,
                "previous_classification": episode.previous_classification, "status": status,
                "source_video": self.source, "first_monitored_frame": episode.first_frame,
                "last_monitored_frame": episode.last.frame_number, "tracking_interruptions": episode.gaps,
                "approach_exits": episode.departures["LEFT_APPROACH"],
                "missing_track_observations": episode.departures["TRACK_NOT_OBSERVED"],
                "position_jumps": episode.position_jumps,
                "decision_frame": episode.decision_frame,
                "decision_timestamp_seconds": self.timestamp(episode.decision_frame),
                "crossing_interval_seconds": None,
                "reason_code": episode.reason_code, "classification_reason": REASONS[episode.reason_code],
                "evidence_limitations": limits,
                "transitions": episode.transitions,
            }
            for name in ("A", "B"):
                crossing, confidence = episode.crossings.get(name, ({}, None))
                field = f"line_{name.lower()}"
                row.update({
                    f"{field}_frame": crossing.get("frame_number"),
                    f"{field}_timestamp_seconds": crossing.get("crossing_timestamp_seconds"),
                    f"{field}_interpolated_timestamp_seconds": crossing.get("crossing_timestamp_seconds"),
                    f"{field}_observed_timestamp_seconds": crossing.get("timestamp_seconds"),
                    f"{field}_confirmation_timestamp_seconds": self.timestamp(crossing.get("confirmed_frame_number")),
                    f"{field}_confirmed_after_decision": (
                        crossing["confirmed_frame_number"] > episode.decision_frame
                        if crossing and episode.finalized else None
                    ),
                    f"{field}_confirmed_frame": crossing.get("confirmed_frame_number"),
                    f"{field}_signal_phase": self.crossing_phase(crossing) if crossing else None,
                    f"{field}_raw_signal": crossing.get("raw_signal_state"),
                    f"{field}_stabilized_signal": crossing.get("stabilized_signal_state"),
                    f"{field}_detection_confidence_at_confirmation": confidence,
                })
            if row["line_a_timestamp_seconds"] is not None and row["line_b_timestamp_seconds"] is not None:
                duration = row["line_b_timestamp_seconds"] - row["line_a_timestamp_seconds"]
                if duration > 0:
                    row["crossing_interval_seconds"] = duration
            rows.append(row)
        return rows


def export_behavior(analyzer, video, json_path, csv_path, summary_path, output_stem, evaluation_inputs):
    episodes = analyzer.report()
    counts = {
        status: dict(Counter(row["classification"] for row in episodes if row["status"] == status))
        for status in ("finalized", "provisional")
    }
    requested = {}
    for row in episodes:
        if row["status"] == "finalized":
            for kind, frame in (
                ("a", row["line_a_confirmed_frame"]), ("decision", row["decision_frame"]),
                ("b", row["line_b_confirmed_frame"] if row["line_b_confirmed_after_decision"] else None),
            ):
                if frame is not None:
                    name = f"{output_stem}.evidence-{row['event_id']}-{kind}.png"
                    requested.setdefault(frame, []).append(name)

    if requested:
        capture = cv2.VideoCapture(str(video))
        try:
            for number in range(1, max(requested) + 1):
                ok, frame = capture.read()
                if not ok:
                    raise RuntimeError(f"Could not decode evidence frame {number}.")
                for name in requested.get(number, []):
                    if not cv2.imwrite(str(Path(video).parent / name), frame):
                        raise RuntimeError(f"Could not write evidence image {name}.")
        finally:
            capture.release()

    fields = (
        "event_id", "tracking_id", "vehicle_class", "classification", "previous_classification",
        "status", "source_video", "first_monitored_frame", "last_monitored_frame",
        "tracking_interruptions", "approach_exits", "missing_track_observations", "position_jumps",
        "decision_frame", "decision_timestamp_seconds", "crossing_interval_seconds",
        "reason_code", "classification_reason", "evidence_limitations", "transitions",
        *(f"line_{name}_{suffix}" for name in ("a", "b") for suffix in (
            "frame", "timestamp_seconds", "interpolated_timestamp_seconds", "observed_timestamp_seconds",
            "confirmation_timestamp_seconds", "confirmed_after_decision", "confirmed_frame", "signal_phase", "raw_signal",
            "stabilized_signal", "detection_confidence_at_confirmation",
        )),
    )
    with json_path.open("w", encoding="utf-8") as jf, csv_path.open("w", newline="", encoding="utf-8") as cf:
        writer = csv.DictWriter(cf, fieldnames=fields)
        writer.writeheader()
        for row in episodes:
            jf.write(json.dumps(row) + "\n")
            writer.writerow({key: json.dumps(value) if isinstance(value, list) else value
                             for key, value in row.items()})
    summary = {
        "source_video": analyzer.source,
        "processed_frames": len(analyzer.timeline) - 1,
        "monitored_episode_count": len(episodes),
        "peak_concurrent_monitored_ids": analyzer.peak_active,
        "classification_counts": counts,
        "unknown_reason_counts": dict(Counter(row["reason_code"] for row in episodes if row["classification"] == UNKNOWN)),
        "evaluation_inputs": evaluation_inputs,
        "evidence_images": [
            {"frame_number": frame, "path": name} for frame, names in sorted(requested.items()) for name in names
        ],
        "count_basis": "One record per monitored tracker ID in this run; not a physical vehicle count.",
    }
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    return summary
