import type { Dispatch, SetStateAction } from "react";

import { toast } from "@waveso/ui/toast";

/** The notice that every vote is placed, while it is on screen. */
let placedNotice: string | undefined;

/**
 * Sets one slider, keeping the sliders' absolute values within 100% in all.
 * A move past 100% is clamped, with a notice that every vote is placed; a
 * move back under 100% takes the notice away.
 */
export const handleSliderChange = (
  id: string,
  value: number,
  sliderValues: { [key: string]: number },
  setSliderValues: Dispatch<SetStateAction<{ [key: string]: number }>>,
) => {
  // the absolute values of the other sliders
  const otherValuesSum = Object.entries(sliderValues)
    .filter(
      ([currentId, currentValue]) => currentValue !== 0 && currentId !== id,
    )
    .reduce((sum, [, currentValue]) => sum + Math.abs(currentValue), 0);

  if (Math.abs(value) + otherValuesSum > 100) {
    // past 100% in all: clamp, keeping the side
    const maxAllowedValue = 100 - otherValuesSum;
    const clampedValue = value > 0 ? maxAllowedValue : -maxAllowedValue;
    setSliderValues((prev) => ({
      ...prev,
      [id]: clampedValue,
    }));
    placedNotice ??= toast.success("All your votes are placed", {
      onRemove: () => {
        placedNotice = undefined;
      },
    });
  } else {
    if (placedNotice) toast.dismiss(placedNotice);
    setSliderValues((prev) => ({
      ...prev,
      [id]: value,
    }));
  }
};

/** Clears one slider. */
export const resetSingleSlider = (
  id: string,
  setSliderValues: Dispatch<SetStateAction<{ [key: string]: number }>>,
) => {
  setSliderValues((prev) => {
    const newValues = { ...prev };
    delete newValues[id];
    return newValues;
  });
};

/** Clears every slider. */
export const resetAllSliders = (
  setSliderValues: Dispatch<SetStateAction<{ [key: string]: number }>>,
) => {
  setSliderValues({});
};
