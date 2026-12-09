"""Vehicle observations and OpenCV annotations."""

from dataclasses import dataclass

import cv2

VEHICLE_CLASSES = {2: "car", 3: "motorcycle", 5: "bus", 7: "truck"}


@dataclass(frozen=True)
class VehicleObservation:
    frame_number: int
    timestamp_seconds: float
    tracking_id: int | None
    class_id: int
    vehicle_class: str
    bbox_xyxy: tuple[float, float, float, float]
    confidence: float
    bottom_center: tuple[float, float]


def observations(boxes, frame_number, fps):
    """Convert Ultralytics boxes to pixel coordinates and video-relative time."""
    if boxes is None or len(boxes) == 0:
        return
    boxes = boxes.cpu().numpy()
    ids = boxes.id if boxes.id is not None else [None] * len(boxes)
    for coords, confidence, class_id, track_id in zip(
        boxes.xyxy, boxes.conf, boxes.cls, ids, strict=True
    ):
        class_id = int(class_id)
        if class_id not in VEHICLE_CLASSES:
            continue
        x1, y1, x2, y2 = map(float, coords)
        yield VehicleObservation(
            frame_number=frame_number,
            timestamp_seconds=(frame_number - 1) / fps,
            tracking_id=int(track_id) if track_id is not None else None,
            class_id=class_id,
            vehicle_class=VEHICLE_CLASSES[class_id],
            bbox_xyxy=(x1, y1, x2, y2),
            confidence=float(confidence),
            bottom_center=((x1 + x2) / 2, y2),
        )


def annotate(frame, observation, behavior_style=None):
    """Draw a vehicle box and high-contrast label in place."""
    height, width = frame.shape[:2]
    x1, y1, x2, y2 = map(round, observation.bbox_xyxy)
    color = (30, 180, 245) if observation.tracking_id is not None else (170, 170, 170)
    track_id = observation.tracking_id if observation.tracking_id is not None else "-"
    label = f"{observation.vehicle_class} {observation.confidence:.2f}  ID {track_id}"
    if behavior_style is not None:
        color, behavior_label = behavior_style
        label += f"  {behavior_label}"
    cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
    font, scale = cv2.FONT_HERSHEY_SIMPLEX, 0.5
    (text_width, text_height), baseline = cv2.getTextSize(label, font, scale, 1)
    left = max(0, min(x1, width - text_width - 6))
    top = max(0, min(y1 - text_height - baseline - 6, height - text_height - baseline - 6))
    cv2.rectangle(
        frame, (left, top), (left + text_width + 6, top + text_height + baseline + 6),
        color, cv2.FILLED,
    )
    cv2.putText(
        frame, label, (left + 3, top + text_height + 3), font, scale,
        (15, 15, 15), 1, cv2.LINE_AA,
    )
