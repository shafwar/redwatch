"""Regression checks for observations and a failed MP4 writer."""

from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import MagicMock, patch

import numpy as np

from redwatch.__main__ import process_frames
from redwatch.tracking import annotate, observations


class TrackingTests(TestCase):
    def test_observations_and_missing_id(self):
        boxes = MagicMock()
        boxes.__len__.return_value = 2
        boxes.cpu().numpy.return_value = boxes
        boxes.xyxy = [(12, 20, 52, 80), (0, 0, 5, 5)]
        boxes.conf = [0.85, 0.91]
        boxes.cls = [5, 0]
        boxes.id = [8, 9]

        (tracked,) = observations(boxes, frame_number=3, fps=12.5)
        self.assertEqual(tracked.vehicle_class, "bus")
        self.assertEqual(tracked.tracking_id, 8)
        self.assertEqual(tracked.timestamp_seconds, 0.16)
        self.assertEqual(tracked.bottom_center, (32.0, 80.0))

        boxes.id = None
        (pending,) = observations(boxes, frame_number=1, fps=12.5)
        self.assertIsNone(pending.tracking_id)
        self.assertEqual(pending.timestamp_seconds, 0.0)
        self.assertEqual(list(observations(None, 1, 12.5)), [])
        frame = np.zeros((100, 160, 3), dtype=np.uint8)
        annotate(frame, pending)
        self.assertTrue(frame.any())

    @patch("redwatch.__main__.cv2.VideoWriter")
    def test_failed_video_writer_is_released(self, writer_factory):
        writer = writer_factory.return_value
        writer.isOpened.return_value = False
        with self.assertRaisesRegex(RuntimeError, "Could not open MP4 writer"):
            process_frames(
                None, "test.mp4", None, None, SimpleNamespace(output="test.mp4"), (160, 100), 12.5
            )
        writer.release.assert_called_once()
