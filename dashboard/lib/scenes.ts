export const scenes = [
  {
    id: "daylight", name: "Daylight intersection", context: "Daylight",
    summary: "phase6-traffic", calibration: "phase4-calibration.png",
    description: "Central through approach in daylight. The camera remains fixed through the first continuous segment.",
    limitations: ["The calibrated approach excludes lateral cross traffic.", "The excerpt shows red only and cannot establish behavior through a signal release."],
  },
  {
    id: "night_release", name: "Nighttime red to green", context: "Red → green",
    summary: "phase6-night", calibration: "phase6-night-calibration.png",
    description: "Right through lane at night. The signal releases to green between the vehicle’s two line crossings.",
    limitations: ["Lamp bloom reduces precision around the signal change.", "The camera-specific nighttime calibration applies only to this excerpt."],
  },
  {
    id: "night_yellow", name: "Nighttime yellow to red", context: "Yellow → red",
    summary: "phase7-yellow-night", calibration: "phase7/yellow-calibration.png",
    description: "Separately framed right through lane. The traffic signal changes from yellow to red before the observed crossing sequence.",
    limitations: ["The supplementary excerpt informed its own calibration.", "Motion blur and nighttime bloom limit visual crossing precision."],
  },
] as const;
