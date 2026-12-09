"""Controlled HSV and causal transition checks."""

from pathlib import Path
from unittest import TestCase

import cv2
import numpy as np

from redwatch.signal import SignalRecognizer


def swatch(hue, saturation=225, brightness=230):
    hsv = np.full((47, 18, 3), (hue, saturation, brightness), dtype=np.uint8)
    frame = np.zeros((100, 800, 3), dtype=np.uint8)
    frame[26:73, 747:765] = cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)
    return frame


class SignalTests(TestCase):
    def setUp(self):
        self.signal = SignalRecognizer.from_file(
            Path(__file__).resolve().parents[1] / "configs" / "traffic_signal.yaml"
        )

    def test_colors_and_both_red_hue_ranges(self):
        for hue, expected in ((3, "RED"), (170, "RED"), (26, "YELLOW"), (61, "GREEN")):
            with self.subTest(hue=hue):
                raw, scores = self.signal.classify(swatch(hue))
                self.assertEqual(raw, expected)
                self.assertEqual(scores[expected], 1.0)

    def test_uncertain_observations(self):
        mixed = swatch(3)
        mixed[26:73, 756:765] = swatch(61)[26:73, 756:765]
        tiny = swatch(3)
        tiny[27:73, 747:765] = 0
        for frame in (mixed, tiny, swatch(3, brightness=25), swatch(3, saturation=10)):
            self.assertEqual(self.signal.classify(frame)[0], "UNKNOWN")

    def test_invalid_roi(self):
        with self.assertRaisesRegex(ValueError, "Signal roi"):
            SignalRecognizer({"roi": [2, 4, 0, 8]})
        self.assertEqual(
            self.signal.classify(np.zeros((50, 50, 3), dtype=np.uint8)),
            ("UNKNOWN", {"RED": 0.0, "YELLOW": 0.0, "GREEN": 0.0}),
        )

    def test_causal_transitions_and_flicker(self):
        red, green, dark = swatch(3), swatch(61), swatch(3, brightness=0)
        frames = [red, red, red, green, red, red, red, dark, green, green, green]
        seen = [self.signal.observe(frame, i, 30) for i, frame in enumerate(frames, 1)]
        self.assertEqual([row["stabilized_state"] for row in seen], [
            "UNKNOWN", "UNKNOWN", "RED", "UNKNOWN", "UNKNOWN", "UNKNOWN", "RED",
            "UNKNOWN", "UNKNOWN", "UNKNOWN", "GREEN",
        ])
        self.assertEqual(seen[3]["raw_state"], "GREEN")
        self.assertEqual(seen[3]["transition"], {"from": "RED", "to": "UNKNOWN"})
        self.assertEqual(seen[10]["transition"], {"from": "UNKNOWN", "to": "GREEN"})
        self.assertEqual(seen[10]["timestamp_seconds"], 10 / 30)
