"""Geometric, temporal, and export regression cases for spatial crossings."""

import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from redwatch.__main__ import export_crossings
from redwatch.spatial import SpatialAnalyzer
from redwatch.tracking import VehicleObservation


def config():
    return {
        "aspect_ratio": 1,
        "approach": [[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95]],
        "lines": {"A": [[0.2, 0.6], [0.8, 0.6]], "B": [[0.2, 0.4], [0.8, 0.4]]},
        "direction": [0, -1],
        "tolerance": 0.02,
    }


def vehicle(frame, point, track_id=1):
    return VehicleObservation(frame, (frame - 1) / 30, track_id, 2, "car",
                              (0, 0, 0, 0), 0.8, point)


class SpatialTests(TestCase):
    def setUp(self):
        self.analyzer = SpatialAnalyzer(config(), (100, 100))
        self.signal = {"raw_state": "RED", "stabilized_state": "RED"}

    def feed(self, *positions):
        for index, point in enumerate(positions, 1):
            self.analyzer.observe([vehicle(index, point)] if point is not None else [], self.signal)
        return self.analyzer.events

    def test_line_a_confirmation_preserves_crossing_context(self):
        self.analyzer.observe([vehicle(1, (50, 65))], self.signal)
        self.analyzer.observe([vehicle(2, (50, 59))], self.signal)
        self.assertEqual(self.analyzer.events, [])
        self.analyzer.observe([vehicle(3, (50, 57))], {
            "raw_state": "GREEN", "stabilized_state": "UNKNOWN"
        })
        (event,) = self.analyzer.events
        self.assertEqual((event["line"], event["frame_number"], event["confirmed_frame_number"]),
                         ("A", 2, 3))
        self.assertEqual(event["crossing_position"], (50, 60))
        self.assertEqual(event["stabilized_signal_state"], "RED")
        self.assertEqual(event["previous_position"], (50, 65))
        self.assertEqual(event["current_position"], (50, 59))

    def test_line_b(self):
        (event,) = self.feed((50, 48), (50, 36))
        self.assertEqual(event["line"], "B")
        self.assertEqual(event["direction"], "toward_intersection")

    def test_non_crossing_trajectories(self):
        for name, points in {
            "reverse": [(50, 35), (50, 65)],
            "outside finite segment": [(90, 66), (90, 52)],
            "outside approach": [(2, 66), (2, 52)],
            "parallel": [(30, 63), (60, 63)],
            "stationary": [(50, 61)] * 4,
            "touch": [(50, 65), (50, 60), (50, 60), (50, 65)],
            "jitter": [(50, 65), (50, 59), (50, 61), (50, 59)],
            "already beyond": [(50, 56), (50, 47)],
            "gap": [(50, 65), None, (50, 55)],
            "gap during confirmation": [(50, 65), (50, 59), None, (50, 55)],
        }.items():
            with self.subTest(name=name):
                self.analyzer = SpatialAnalyzer(config(), (100, 100))
                self.assertEqual(self.feed(*points), [])

    def test_independent_tracks_missing_ids_and_duplicates(self):
        for frame, height in enumerate([65, 55, 65, 55], 1):
            self.analyzer.observe(
                [vehicle(frame, (x, height), track_id) for x, track_id in ((45, 1), (55, 2), (50, None))],
                self.signal,
            )
        self.assertEqual([(e["tracking_id"], e["line"]) for e in self.analyzer.events],
                         [(1, "A"), (2, "A")])

    def test_both_lines_same_interval_and_ordered_exports(self):
        events = self.feed((50, 68), (50, 30))
        self.assertEqual(len(events), 2)
        self.assertTrue(all(e["frame_number"] == 2 for e in events))
        with TemporaryDirectory() as directory:
            jsonl, table = (Path(directory) / name for name in ("events.jsonl", "events.csv"))
            export_crossings(reversed(events), jsonl, table)
            rows = [json.loads(line) for line in jsonl.read_text().splitlines()]
            self.assertEqual([r["line"] for r in rows], ["A", "B"])
            self.assertLess(rows[0]["crossing_timestamp_seconds"], rows[1]["crossing_timestamp_seconds"])
            with table.open(newline="") as stream:
                self.assertEqual([r["line"] for r in csv.DictReader(stream)], ["A", "B"])

    def test_invalid_calibration(self):
        for change in (
            {"direction": [0, 0]},
            {"aspect_ratio": 1.5},
            {"approach": [[0.1, 0.1], [0.4, 0.4], [0.7, 0.7]]},
            {"lines": {"A": [[0.2, 0.6], [0.2, 0.6]], "B": config()["lines"]["B"]}},
            {"lines": {"A": config()["lines"]["B"], "B": config()["lines"]["A"]}},
            {"tolerance": -0.01},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                SpatialAnalyzer(config() | change, (100, 100))

    def test_same_aspect_ratio_scales_geometry(self):
        larger = SpatialAnalyzer(config(), (200, 200))
        for frame, height in ((1, 130), (2, 110)):
            larger.observe([vehicle(frame, (100, height))], self.signal)
        self.assertEqual(larger.events[0]["crossing_position"], (100, 120))
