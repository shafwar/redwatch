"""Run one pretrained YOLO11n prediction on the packaged sample image."""

import argparse
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", choices=("cpu", "0"), default="cpu")
    args = parser.parse_args()

    config_dir = ROOT / "outputs" / "ultralytics"
    config_dir.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("YOLO_CONFIG_DIR", str(config_dir))
    os.environ.setdefault("YOLO_AUTOINSTALL", "false")
    os.environ.setdefault("MPLCONFIGDIR", str(ROOT / "outputs" / "matplotlib"))

    import cv2
    import torch
    import ultralytics
    from ultralytics import YOLO

    if args.device == "0" and not torch.cuda.is_available():
        parser.error("CUDA is unavailable. Select a GPU runtime in Colab.")
    torch.set_num_threads(2)

    image_path = Path(ultralytics.__file__).parent / "assets" / "bus.jpg"
    frame = cv2.imread(str(image_path))
    if frame is None:
        raise RuntimeError(f"Could not read the packaged smoke-test image: {image_path}")
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    if hsv.shape != frame.shape:
        raise RuntimeError("OpenCV HSV conversion returned an unexpected shape.")

    checkpoint = ROOT / "models" / "yolo11n.pt"
    if not checkpoint.is_file():
        parser.error("Download models/yolo11n.pt using the command in README.md.")
    model = YOLO(str(checkpoint))
    (result,) = model.predict(frame, imgsz=320, device=args.device, save=False, verbose=False)
    if result.boxes is None or len(result.boxes) == 0:
        raise RuntimeError("YOLO11n found no objects in the smoke-test image.")

    print(f"OpenCV {cv2.__version__} | PyTorch {torch.__version__} | "
          f"Ultralytics {ultralytics.__version__}")
    print(f"YOLO11n on {model.device}: {len(result.boxes)} detections "
          f"({result.speed['inference']:.1f} ms inference)")


if __name__ == "__main__":
    main()
