export const RF_HEIGHT = 70;

const TIME_TOLERANCE = 1e-6;

/**
 * Time ranges that are collapsed into breaks of the time axis: all calls of
 * hidden sequences, and all but the first call of minimized sequences (only
 * the first one is plotted). Overlapping and adjacent ranges are merged.
 */
export function getTimeBreaks(sequenceBlockData) {
  const ranges = sequenceBlockData
    .slice(0, -1) // exclude main sequence
    .flatMap((sequence) => {
      if (sequence["display"] === "hide") return sequence["calls"];
      if (sequence["display"] === "minimized")
        return sequence["calls"].slice(1);
      return [];
    })
    .map((call) => [call["startTime"], call["endTime"]])
    .filter(([start, end]) => end - start > TIME_TOLERANCE)
    .sort((a, b) => a[0] - b[0]);

  const breaks = [];
  for (const [start, end] of ranges) {
    const last = breaks.at(-1);
    if (last && start <= last.end + TIME_TOLERANCE) {
      last.end = Math.max(last.end, end);
    } else {
      breaks.push({ start, end });
    }
  }
  return breaks;
}

/** ECharts axis break options for the time axis */
export function timeAxisBreaks(timeBreaks, isExpanded = () => false) {
  return timeBreaks.map((b) => ({
    start: b.start,
    end: b.end,
    gap: "1%",
    isExpanded: isExpanded(b),
  }));
}
