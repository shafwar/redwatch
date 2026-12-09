"""Controlled behavior episodes with synchronized signals and crossings."""

from dataclasses import replace
from unittest import TestCase

import numpy as np

from redwatch.behavior import BehaviorAnalyzer, COMPLIANT, ENCROACHMENT, STYLES, SUSPECTED, UNKNOWN
from redwatch.spatial import SpatialAnalyzer
from redwatch.tracking import VehicleObservation, annotate
from test_spatial import config, vehicle


def crossing(name, frame, signal="RED", track_id=1, offset=0.1, direction="toward_intersection"):
    return {
        "line": name, "frame_number": frame, "confirmed_frame_number": frame,
        "timestamp_seconds": (frame - 1) / 4,
        "crossing_timestamp_seconds": (frame - 1) / 4 - offset, "tracking_id": track_id,
        "direction": direction, "vehicle_class": "car", "raw_signal_state": signal,
        "stabilized_signal_state": signal,
    }


class BehaviorTests(TestCase):
    def setUp(self):
        self.analyzer = BehaviorAnalyzer("fixture.mp4", SpatialAnalyzer(config(), (100, 100)), fps=4)
        self.frame = 0

    def step(self, position, *crossings, raw="RED", stable=None):
        if isinstance(position, dict):
            points = position
        else:
            points = {} if position is None else {1: position}
        self.frame += 1
        vehicles = [vehicle(self.frame, (50, y), track_id) for track_id, y in points.items()]
        self.analyzer.observe(self.frame, vehicles, {
            "raw_state": raw, "stabilized_state": raw if stable is None else stable,
        }, crossings)

    def row(self, track_id=1):
        return next(row for row in self.analyzer.report() if row["tracking_id"] == track_id)

    def assert_state(self, state, status="provisional", track_id=1):
        row = self.row(track_id)
        self.assertEqual((row["classification"], row["status"]), (state, status))

    def test_compliant_requires_sustained_stop_and_confirmed_release(self):
        for _ in range(4):
            self.step(70)
        self.assert_state(UNKNOWN)
        self.step(70, raw="GREEN", stable=UNKNOWN)
        self.assert_state(UNKNOWN)
        self.step(70, raw="GREEN")
        self.assert_state(COMPLIANT, "finalized")

    def test_early_release_does_not_make_short_stop_compliant(self):
        self.step(70)
        self.step(70)
        self.step(70, raw="GREEN", stable=UNKNOWN)
        self.step(70, raw="GREEN")
        self.assert_state(UNKNOWN)

    def test_encroachment_finalizes_only_with_tracking_through_release(self):
        self.step(70)
        self.step(55, crossing("A", 2))
        self.assert_state(ENCROACHMENT)
        self.step(55, raw="GREEN", stable=UNKNOWN)
        self.step(55, raw="GREEN")
        self.assert_state(ENCROACHMENT, "finalized")
        self.step(35, crossing("B", 5, "GREEN"), raw="GREEN")
        self.assert_state(ENCROACHMENT, "finalized")
        self.assertTrue(self.row()["line_b_confirmed_after_decision"])
        self.assertEqual(self.row()["decision_frame"], 4)

    def test_a_only_at_clip_end_stays_provisional(self):
        self.step(70)
        self.step(55, crossing("A", 2))
        self.step(54)
        self.assert_state(ENCROACHMENT)
        self.assertTrue(self.row()["evidence_limitations"])

    def test_upgrade_keeps_one_event_and_original_confidence(self):
        self.step(70)
        self.step(55, crossing("A", 2))
        self.assert_state(ENCROACHMENT)
        self.step(35, crossing("B", 3), crossing("B", 3))
        self.assert_state(SUSPECTED, "finalized")
        self.step(33, crossing("B", 4))
        (row,) = self.analyzer.report()
        self.assertEqual([t["to"] for t in row["transitions"]], [ENCROACHMENT, SUSPECTED])
        self.assertEqual(row["line_b_detection_confidence_at_confirmation"], 0.8)
        self.assertEqual(self.analyzer.counts[ENCROACHMENT, False], 0)
        self.assertEqual(self.analyzer.counts[SUSPECTED, True], 1)

    def test_green_a_red_b(self):
        self.step(70, raw="GREEN")
        self.step(55, crossing("A", 2, "GREEN"), raw="GREEN")
        self.step(52)
        self.step(35, crossing("B", 4))
        self.assert_state(UNKNOWN)
        self.assertEqual(self.row()["reason_code"], "ENTERED_BEFORE_RED")

    def test_red_to_green_before_line_b_never_upgrades(self):
        for later_red in (False, True):
            with self.subTest(later_red=later_red):
                self.setUp()
                self.step(70)
                self.step(55, crossing("A", 2))
                self.step(41, raw="GREEN")  # Too close to B to finalize an A-only encroachment.
                if later_red:
                    self.step(41)
                    self.step(35, crossing("B", 5))
                else:
                    self.step(35, crossing("B", 4, "GREEN"), raw="GREEN")
                self.assert_state(UNKNOWN)
                self.assertEqual(self.row()["reason_code"], "SIGNAL_PHASE_INTERRUPTED")

    def test_same_green_phase_traversal_is_compliant(self):
        self.step(70, raw="GREEN")
        self.step(55, crossing("A", 2, "GREEN"), raw="GREEN")
        self.step(35, crossing("B", 3, "GREEN"), raw="GREEN")
        self.assert_state(COMPLIANT, "finalized")

    def test_red_endpoints_in_different_phases_or_with_uncertainty(self):
        for raw, stable in (("GREEN", "GREEN"), (UNKNOWN, UNKNOWN), ("RED", UNKNOWN)):
            with self.subTest(raw=raw, stable=stable):
                self.setUp()
                self.step(70)
                self.step(55, crossing("A", 2))
                self.step(51, raw=raw, stable=stable)
                self.step(48)
                self.step(35, crossing("B", 5))
                expected = ENCROACHMENT if raw == stable == "GREEN" else UNKNOWN
                self.assert_state(expected, "finalized" if expected == ENCROACHMENT else "provisional")

    def test_known_phase_at_sample_but_uncertain_interpolation(self):
        self.step(70, raw=UNKNOWN)
        self.step(55, crossing("A", 2))
        self.step(35, crossing("B", 3))
        self.assert_state(UNKNOWN)

    def test_inside_observation_missing_a_reverse_and_gap(self):
        for mode in ("inside", "reverse", "gap", "missing_id"):
            with self.subTest(mode=mode):
                self.setUp()
                self.step(51 if mode == "inside" else 70)
                if mode == "gap":
                    self.step(55, crossing("A", 2))
                    self.step(None)
                if mode == "reverse":
                    self.step(55, crossing("A", 2, direction="reverse"))
                if mode == "missing_id":
                    self.step(None, crossing("A", 2))
                self.step(35, crossing("B", self.frame + 1))
                self.assert_state(UNKNOWN)

    def test_same_interval_and_delayed_confirmation_respect_physical_order(self):
        for delayed in (False, True):
            with self.subTest(delayed=delayed):
                self.setUp()
                self.step(70)
                a, b = crossing("A", 2, offset=0.2), crossing("B", 2, offset=0.05)
                if delayed:
                    self.step(35, b)
                    self.assert_state(UNKNOWN)
                    a["confirmed_frame_number"] = 3
                    self.step(34, a)
                else:
                    self.step(35, b, a)
                self.assert_state(SUSPECTED, "finalized")

    def test_physically_out_of_order_crossings_are_unknown(self):
        self.step(70)
        self.step(35, crossing("B", 2))
        self.step(55, crossing("A", 3))
        self.assert_state(UNKNOWN)

    def test_return_upstream_breaks_crossing_episode(self):
        self.step(70)
        self.step(55, crossing("A", 2))
        self.step(67)
        self.step(35, crossing("B", 4))
        self.assert_state(UNKNOWN)

    def test_multiple_independent_episodes(self):
        self.step({1: 70, 2: 70})
        self.step({1: 55, 2: 55}, crossing("A", 2), crossing("A", 2, track_id=2))
        self.step({1: 35, 2: 54}, crossing("B", 3))
        self.assert_state(SUSPECTED, "finalized", 1)
        self.assert_state(ENCROACHMENT, "provisional", 2)

    def test_behavior_style_colors_vehicle_box(self):
        frame = np.zeros((100, 250, 3), dtype=np.uint8)
        observation = VehicleObservation(1, 0, 1, 2, "car", (80, 60, 140, 80), 0.8, (110, 80))
        annotate(frame, observation, STYLES[SUSPECTED])
        self.assertEqual(tuple(frame[70, 80]), STYLES[SUSPECTED][0])

    def test_delayed_spatial_confirmation_uses_the_crossing_samples(self):
        for uncertain in (False, True):
            with self.subTest(uncertain=uncertain):
                self.setUp()
                for i, y in enumerate((70, 55, 47, 43, 39.5, 36), 1):
                    track = replace(vehicle(i, (50, y)), timestamp_seconds=(i - 1) / 4)
                    raw = "GREEN" if i == 6 and not uncertain else "RED"
                    stable = UNKNOWN if (uncertain and i == 5) or raw == "GREEN" else raw
                    signal = {"frame_number": i, "raw_state": raw, "stabilized_state": stable}
                    spatial = self.analyzer.spatial
                    prior = len(spatial.events)
                    spatial.observe([track], signal)
                    self.analyzer.observe(i, [track], signal, spatial.events[prior:])
                if uncertain:
                    self.assert_state(UNKNOWN)
                    self.assertEqual(self.row()["reason_code"], "UNCERTAIN_CROSSING_SIGNAL")
                else:
                    self.assert_state(SUSPECTED, "finalized")
                self.assertEqual(self.row()["line_b_frame"], 5)
                self.assertEqual(self.row()["line_b_observed_timestamp_seconds"], 1.0)
                self.assertEqual(self.row()["line_b_confirmation_timestamp_seconds"], 1.25)

    def test_fragmentation_does_not_transfer_line_a(self):
        self.step(70)
        self.step(55, crossing("A", 2))
        self.step({2: 47})
        self.step({2: 35}, crossing("B", 4, track_id=2))
        self.assert_state(UNKNOWN, track_id=1)
        self.assert_state(UNKNOWN, track_id=2)
        self.assertEqual(self.row(1)["reason_code"], "TRACK_NOT_OBSERVED")
        self.assertEqual(self.row(2)["reason_code"], "MISSING_LINE_A")

    def test_abrupt_same_id_jump_breaks_continuity(self):
        signal = {"raw_state": "RED", "stabilized_state": "RED"}
        self.analyzer.observe(1, [vehicle(1, (10, 70))], signal, [])
        self.analyzer.observe(2, [vehicle(2, (10, 55))], signal, [crossing("A", 2)])
        self.analyzer.observe(3, [vehicle(3, (90, 35))], signal, [crossing("B", 3)])
        self.assert_state(UNKNOWN)
        self.assertEqual(self.row()["position_jumps"], 1)
        self.assertEqual(self.row()["reason_code"], "TRACK_DISCONTINUITY")

    def test_clip_replay_rejects_misaligned_timestamps(self):
        self.step(70)
        invalid = crossing("A", 2, offset=0.4)
        with self.assertRaisesRegex(ValueError, "Crossing timestamps"):
            self.step(55, invalid)

    def test_approach_exit_differs_from_missing_id(self):
        self.step(70)
        signal = {"raw_state": "RED", "stabilized_state": "RED"}
        self.analyzer.observe(2, [], signal, [], visible_vehicles=[vehicle(2, (99, 70))])
        self.assertEqual(self.row()["reason_code"], "LEFT_APPROACH")
        self.assertEqual(self.row()["approach_exits"], 1)
