"""Classify a calibrated signal crop and confirm states causally."""

import cv2
import yaml

COLORS = ("RED", "YELLOW", "GREEN")
UNKNOWN = "UNKNOWN"


class SignalRecognizer:
    def __init__(self, config):
        if not isinstance(config, dict):
            raise ValueError("Signal YAML must contain a mapping.")
        roi = config.get("roi")
        if (
            not isinstance(roi, list) or len(roi) != 4
            or any(type(value) is not int for value in roi)
            or min(roi[:2]) < 0 or min(roi[2:]) <= 0
        ):
            raise ValueError("Signal roi must be [x, y, width, height] with positive dimensions.")
        self.roi = tuple(roi)
        hsv = config.get("hsv")
        if not isinstance(hsv, dict) or set(hsv) != set(COLORS):
            raise ValueError("Signal hsv must define RED, YELLOW, and GREEN.")
        for color, ranges in hsv.items():
            if not isinstance(ranges, list) or len(ranges) != (2 if color == "RED" else 1):
                raise ValueError(f"Invalid number of HSV ranges for {color}.")
            for bounds in ranges:
                if (
                    not isinstance(bounds, list) or len(bounds) != 6
                    or any(type(value) is not int for value in bounds)
                    or any(not 0 <= lo <= hi <= limit
                           for lo, hi, limit in zip(bounds[:3], bounds[3:], (179, 255, 255)))
                ):
                    raise ValueError(f"Invalid HSV range for {color}.")
        if not any(bounds[0] == 0 for bounds in hsv["RED"]) or not any(
            bounds[3] == 179 for bounds in hsv["RED"]
        ):
            raise ValueError("RED requires a range at each end of the HSV hue scale.")
        self.hsv = hsv
        self.min_coverage = config.get("min_coverage", 0.025)
        self.min_margin = config.get("min_margin", 0.015)
        self.confirm_frames = config.get("confirm_frames", 3)
        if any(type(value) not in (int, float) or not 0 < value <= 1
               for value in (self.min_coverage, self.min_margin)):
            raise ValueError("Signal min_coverage and min_margin must be in (0, 1].")
        if type(self.confirm_frames) is not int or self.confirm_frames < 1:
            raise ValueError("Signal confirm_frames must be a positive integer.")
        self.candidate = UNKNOWN
        self.hits = 0
        self.stable = UNKNOWN

    @classmethod
    def from_file(cls, path):
        return cls(yaml.safe_load(path.read_text(encoding="utf-8")))

    def classify(self, frame):
        x, y, width, height = self.roi
        scores = dict.fromkeys(COLORS, 0.0)
        if y + height > frame.shape[0] or x + width > frame.shape[1]:
            return UNKNOWN, scores
        hsv = cv2.cvtColor(frame[y:y + height, x:x + width], cv2.COLOR_BGR2HSV)
        for color, ranges in self.hsv.items():
            mask = cv2.inRange(hsv, tuple(ranges[0][:3]), tuple(ranges[0][3:]))
            for bounds in ranges[1:]:
                cv2.bitwise_or(
                    mask, cv2.inRange(hsv, tuple(bounds[:3]), tuple(bounds[3:])), dst=mask
                )
            scores[color] = cv2.countNonZero(mask) / (width * height)
        best, second, _ = sorted(scores, key=scores.get, reverse=True)
        if scores[best] < self.min_coverage or scores[best] - scores[second] < self.min_margin:
            return UNKNOWN, scores
        return best, scores

    def observe(self, frame, frame_number, fps):
        raw, scores = self.classify(frame)
        previous = self.stable
        if raw == UNKNOWN:
            self.hits = 0
        else:
            self.hits = self.hits + 1 if raw == self.candidate else 1
        self.candidate = raw
        self.stable = raw if self.hits >= self.confirm_frames else UNKNOWN
        return {
            "frame_number": frame_number,
            "timestamp_seconds": (frame_number - 1) / fps,
            "raw_state": raw,
            "stabilized_state": self.stable,
            "mask_scores": scores,
            "transition": None if previous == self.stable else {"from": previous, "to": self.stable},
        }

    def annotate(self, frame, show_roi=False):
        color = {
            "RED": (55, 55, 245), "YELLOW": (40, 220, 250),
            "GREEN": (80, 220, 100), UNKNOWN: (220, 220, 220),
        }[self.stable]
        x, y, width, height = self.roi
        if show_roi and x + width <= frame.shape[1] and y + height <= frame.shape[0]:
            cv2.rectangle(frame, (x, y), (x + width - 1, y + height - 1), color, 1)
        cv2.rectangle(frame, (8, 8), (190, 38), (24, 24, 24), cv2.FILLED)
        cv2.putText(frame, f"Signal {self.stable}", (16, 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 1, cv2.LINE_AA)
