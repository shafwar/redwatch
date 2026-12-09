"""Regression tests for matching, abstention accounting, and frozen replay."""

from dataclasses import replace
from unittest import TestCase

from redwatch.behavior import SUSPECTED
from redwatch.evaluate import ABSTAIN, NEGATIVE, POSITIVE, baseline, match_episodes, metrics, proposed
from redwatch.spatial import SpatialAnalyzer
from test_behavior import crossing
from test_spatial import config, vehicle


class EvaluationTests(TestCase):
    def test_binary_counts_and_abstention_coverage(self):
        data = [(True, POSITIVE), (True, ABSTAIN), (False, NEGATIVE),
                (False, ABSTAIN), (False, POSITIVE)]
        result = metrics(data)
        self.assertEqual((result["tp"], result["fp"], result["tn"], result["fn"]), (1, 1, 2, 1))
        self.assertEqual(result["coverage"], 0.6)
        self.assertEqual(result["abstentions"], 2)
        self.assertEqual(result["precision"], 0.5)
        self.assertEqual(result["recall"], 0.5)
        self.assertEqual(result["f1"], 0.5)
        self.assertEqual(result["accuracy"], 0.6)

    def test_undefined_metrics_are_not_zero(self):
        self.assertIsNone(metrics([])["accuracy"])
        result = metrics([(False, NEGATIVE)])
        self.assertIsNone(result["precision"])
        self.assertIsNone(result["recall"])
        self.assertIsNone(result["f1"])

    def test_single_line_ignores_b_and_deduplicates_a(self):
        red = {"raw_state": "RED", "stabilized_state": "RED"}
        green = {"raw_state": "GREEN", "stabilized_state": "GREEN"}
        events = [crossing("B", 4, "GREEN"), crossing("A", 4, "GREEN"),
                  crossing("A", 2), crossing("A", 4, "GREEN", track_id=2),
                  crossing("A", 3, "GREEN", track_id=3)]
        self.assertEqual(baseline(events, [red, red, green, green], {1, 2, 3, 4}),
                         {1: POSITIVE, 2: NEGATIVE, 3: ABSTAIN, 4: ABSTAIN})

    def test_episode_matching_rejects_ambiguity_and_many_to_one(self):
        observations = [(1, [vehicle(1, (10, 10)), vehicle(1, (14, 10), 2),
                             vehicle(1, (80, 80), 3)], {}, [], [])]

        def annotation(key, x, y, status="eligible"):
            return dict(episode_id=key, score_status=status, anchor_frame="100", anchor_x=x, anchor_y=y)

        rows = [annotation("unique", 80, 80), annotation("ambiguous", 12, 10),
                annotation("unmatched", 50, 50), annotation("uncertain", "", "", "uncertain")]
        self.assertEqual(match_episodes(rows, observations, 100, 3), {
            "unique": ("matched", 3), "ambiguous": ("ambiguous_anchor", None),
            "unmatched": ("no_anchor_match", None), "uncertain": ("uncertain", None),
        })
        rows.append(annotation("another", 80, 80))
        result = match_episodes(rows, observations, 100, 3)
        self.assertEqual(result["unique"], ("shared_track_match", None))
        self.assertEqual(result["another"], ("shared_track_match", None))

    def test_frozen_replay_is_deterministic_and_does_not_modify_events(self):
        spatial = SpatialAnalyzer(config(), (100, 100))
        inputs = []
        signal = {"raw_state": "RED", "stabilized_state": "RED"}
        for frame, y, line in [(1, 70, None), (2, 55, "A"), (3, 35, "B")]:
            track = replace(vehicle(frame, (50, y)), timestamp_seconds=(frame - 1) / 4)
            inputs.append((frame, [track], signal, [crossing(line, frame)] if line else [], [track]))
        old = dict(inputs[-1][3][0])
        first = proposed("fixture.mp4", spatial, 4, inputs).report()
        second = proposed("fixture.mp4", spatial, 4, inputs).report()
        self.assertEqual(first, second)
        self.assertEqual(first[0]["classification"], SUSPECTED)
        self.assertEqual(old, inputs[-1][3][0])
