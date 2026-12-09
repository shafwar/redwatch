"""Directional crossings from tracked bottom-center points in image space."""

from dataclasses import dataclass, field
import math

import cv2
import numpy as np
import yaml


def subtract(a, b):
    return a[0] - b[0], a[1] - b[1]


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1]


def cross(a, b):
    return a[0] * b[1] - a[1] * b[0]


def pair(value, low, high):
    if (not isinstance(value, list) or len(value) != 2
        or any(type(item) not in (float, int) or not low <= item <= high for item in value)):
        raise ValueError(f"Expected a coordinate pair within [{low}, {high}].")
    return value


@dataclass(frozen=True)
class Line:
    start: tuple
    end: tuple
    vector: tuple
    length: float
    sign: int

    def side(self, point):
        return self.sign * cross(self.vector, subtract(point, self.start)) / self.length

    def intersection(self, previous, current):
        before, after = self.side(previous), self.side(current)
        if not before < 0 <= after:
            return None
        fraction = -before / (after - before)
        dx, dy = subtract(current, previous)
        point = (previous[0] + fraction * dx, previous[1] + fraction * dy)
        along = dot(subtract(point, self.start), self.vector) / self.length**2
        return (fraction, point) if 0 <= along <= 1 else None


@dataclass
class TrackHistory:
    observation: object
    armed: dict = field(default_factory=dict)
    pending: dict = field(default_factory=dict)


class SpatialAnalyzer:
    def __init__(self, config, size):
        if not isinstance(config, dict):
            raise ValueError("Spatial YAML must contain a mapping.")
        width, height = size
        self.image_height = height

        def to_pixels(value):
            x, y = pair(value, 0, 1)
            return x * width, y * height

        aspect = config.get("aspect_ratio")
        if type(aspect) not in (float, int) or not math.isclose(aspect, width / height, rel_tol=0.005):
            raise ValueError("Spatial aspect_ratio must match the input camera view.")
        region = config.get("approach")
        if not isinstance(region, list) or len(region) < 3:
            raise ValueError("Spatial approach must be a convex polygon.")
        self.region = np.array([to_pixels(point) for point in region], dtype=np.float32)
        if not cv2.isContourConvex(self.region) or cv2.contourArea(self.region) < 1:
            raise ValueError("Spatial approach must be a nondegenerate convex polygon.")
        dx, dy = pair(config.get("direction"), -1, 1)
        direction = (dx * width, dy * height)
        length = math.hypot(*direction)
        if not length:
            raise ValueError("Spatial direction must be nonzero.")
        self.direction = (direction[0] / length, direction[1] / length)
        tolerance = config.get("tolerance", 0.004)
        self.min_direction_cosine = config.get("min_direction_cosine", 0.65)
        if type(tolerance) not in (float, int) or not 0 < tolerance <= 0.1:
            raise ValueError("Spatial tolerance must be in (0, 0.1] of image height.")
        if type(self.min_direction_cosine) not in (float, int) or not 0 < self.min_direction_cosine <= 1:
            raise ValueError("Spatial min_direction_cosine must be in (0, 1].")
        self.tolerance = tolerance * height
        self.last_frame = config.get("validated_through_frame")
        if self.last_frame is not None and (type(self.last_frame) is not int or self.last_frame < 1):
            raise ValueError("Spatial validated_through_frame must be a positive frame number.")

        self.lines = {}
        lines = config.get("lines")
        if not isinstance(lines, dict) or set(lines) != {"A", "B"}:
            raise ValueError("Spatial lines must define A and B.")
        for name in ("A", "B"):
            endpoints = lines[name]
            if not isinstance(endpoints, list) or len(endpoints) != 2:
                raise ValueError(f"Line {name} requires two endpoints.")
            start, end = map(to_pixels, endpoints)
            vector = subtract(end, start)
            length = math.hypot(*vector)
            orientation = cross(vector, self.direction)
            if length < 1 or abs(orientation) <= length * 1e-6:
                raise ValueError(f"Line {name} must be nonzero and transverse to the direction.")
            if not all(self.inside(point) for point in (start, end)):
                raise ValueError(f"Line {name} must be within the approach.")
            self.lines[name] = Line(start, end, vector, length, 1 if orientation > 0 else -1)
        a, b = self.lines.values()
        if min(a.side(b.start), a.side(b.end), -b.side(a.start), -b.side(a.end)) <= 0:
            raise ValueError("Line B must be downstream of Line A without overlap.")
        self.history = {}
        self.emitted = set()
        self.events = []

    @classmethod
    def from_file(cls, path, size, source=None):
        config = yaml.safe_load(path.read_text(encoding="utf-8"))
        if isinstance(config, dict) and source is not None:
            source_name = config.get("source_name")
            if source_name is not None and source_name != source.name:
                raise ValueError(f"Spatial calibration is bound to source {source_name!r}.")
        return cls(config, size)

    def inside(self, point):
        return cv2.pointPolygonTest(self.region, point, True) >= -0.001

    def observe(self, observations, signal):
        next_history = {}
        for observation in observations:
            track_id = observation.tracking_id
            point = observation.bottom_center
            if track_id is None or not self.inside(point):
                continue
            history = self.history.get(track_id)
            if history is None or observation.frame_number != history.observation.frame_number + 1:
                history = TrackHistory(observation)
            for name, line in self.lines.items():
                if (track_id, name) not in self.emitted:
                    self.update_line(history, name, line, observation, signal)
            history.observation = observation
            next_history[track_id] = history
        self.history = next_history

    def update_line(self, history, name, line, current, signal):
        previous = history.observation
        side = line.side(current.bottom_center)
        if side < 0:
            history.pending.pop(name, None)
            if side <= -self.tolerance:
                history.armed[name] = current.bottom_center
            return
        anchor = history.armed.get(name)
        if anchor is None:
            return
        hit = line.intersection(previous.bottom_center, current.bottom_center)
        if hit:
            fraction, point = hit
            history.pending[name] = {
                "tracking_id": current.tracking_id, "vehicle_class": current.vehicle_class,
                "line": name, "direction": "toward_intersection",
                "frame_number": current.frame_number, "timestamp_seconds": current.timestamp_seconds,
                "crossing_timestamp_seconds": previous.timestamp_seconds
                + fraction * (current.timestamp_seconds - previous.timestamp_seconds),
                "previous_position": previous.bottom_center, "current_position": current.bottom_center,
                "crossing_position": point, "raw_signal_state": signal["raw_state"],
                "stabilized_signal_state": signal["stabilized_state"],
            }
        if side < self.tolerance:
            return
        event = history.pending.pop(name, None)
        history.armed.pop(name, None)
        movement = subtract(current.bottom_center, anchor)
        if event and dot(movement, self.direction) >= self.min_direction_cosine * math.hypot(*movement):
            event["confirmed_frame_number"] = current.frame_number
            self.events.append(event)
            self.emitted.add((current.tracking_id, name))

    def annotate(self, frame):
        cv2.polylines(frame, [np.rint(self.region).astype(np.int32)], True, (220, 205, 95), 1)
        for name, line in self.lines.items():
            start, end = (tuple(map(round, point)) for point in (line.start, line.end))
            color = (245, 205, 60) if name == "A" else (220, 90, 245)
            cv2.line(frame, start, end, color, 2, cv2.LINE_AA)
            cv2.putText(frame, name, start, cv2.FONT_HERSHEY_SIMPLEX, 0.65, color, 2, cv2.LINE_AA)
        for track in self.history.values():
            cv2.circle(frame, tuple(map(round, track.observation.bottom_center)), 4, (255, 255, 255), -1)
