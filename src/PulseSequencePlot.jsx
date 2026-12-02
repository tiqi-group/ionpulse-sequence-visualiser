import { useState, useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts/core";
import { LineChart, ScatterChart } from "echarts/charts";
import {
  DataZoomComponent,
  GraphicComponent,
  GridComponent,
  MarkLineComponent,
  ToolboxComponent,
  TooltipComponent,
} from "echarts/components";
import { CanvasRenderer, SVGRenderer } from "echarts/renderers";
import { AxisBreak } from "echarts/features";
import { Button, ToggleButton, Form, Accordion } from "react-bootstrap";
import { expandToWaveform } from "./SequenceParser";
import { channelGroups } from "./Hardware";
import { timeAxisBreaks } from "./PlotHelpers";

echarts.use([
  LineChart,
  ScatterChart,
  DataZoomComponent,
  GraphicComponent,
  GridComponent,
  MarkLineComponent,
  ToolboxComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
  AxisBreak,
]);

// Groups plotted as digital (TTL-like) channels, in this order above the RF channels
const DIGITAL_GROUPS = ["TTL", "PMT", "RTD", "Readout"];
const RF_TYPES = ["freq", "phase", "sample"]; // cycled by clicking an RF label

// Trace style per plot type
const STYLES = {
  TTL: { color: "green", step: true, area: true },
  PMT: { color: "lightblue", step: true, area: true },
  RTD: { color: "#800080", step: true, area: true },
  Readout: { color: "#004d00", markersOnly: true },
  freq: { color: "red" },
  phase: { color: "orange" },
  amp: { color: "blue", area: true },
  sample: { color: "green", symbolSize: 2 },
};

// Channels with one of these wavelengths in their name use its color
const WAVELENGTH_COLORS = {
  397: "#0000ff",
  729: "#ff0000",
  854: "#b30000",
  866: "#990000",
};

const DIGITAL_Y_AXIS = { min: 0, max: 1.2, axisLabel: { show: false } };
const Y_AXES = {
  Readout: { min: -1, max: 8, axisLabel: { show: false } },
  freq: { name: "f / MHz", min: 0, max: 500, ticks: [0, 250, 500] },
  phase: { name: "p / °", min: -200, max: 200, ticks: [-180, 0, 180] },
  amp: { name: "a / %", min: 0, max: 110, ticks: [0, 50, 100] },
  sample: { name: "rf / %", min: -120, max: 120, ticks: [-100, 0, 100] },
};

const MARGIN = { t: 40, b: 60, r: 20 };

// Waveforms are expanded for the visible time range plus this fraction of its
// width on each side, so that small pans don't show the coarse parts
const EXPAND_MARGIN = 0.2;
// Wait until zooming/panning settles before expanding the waveforms again
const EXPAND_DELAY_MS = 100;

// ECharts' "restore" toolbox icon
const RESTORE_ICON =
  "path://M3.8,33.4 M47,18.9h9.8V8.7 M56.3,20.1 C52.1,9,40.5,0.6,26.8,2.1C12.6,3.7,1.6,16.2,2.1,30.6 M13,41.1H3.1v10.2 M3.7,39.9c4.2,11.1,15.8,19.5,29.5,18 c14.2-1.6,25.2-14.1,24.7-28.5";

// Components whose number depends on the panels; all others (toolbox,
// dataZoom) are merged, so ECharts keeps their views. Recreating the toolbox
// view (as a notMerge setOption or the built-in "restore" do) leaves the old
// box zoom handlers attached, so one drag zooms several times.
const REPLACED_COMPONENTS = ["grid", "xAxis", "yAxis", "series", "graphic"];

const breakKey = (b) => `${b.start}_${b.end}`;

function compileEventName(eventNames) {
  return (eventNames ?? []).map((name) => (name ? name.join("->") : ""));
}

function getPlotData(sequenceData, channelDescription) {
  return Object.entries(channelDescription).reduce((out, [key, desc]) => {
    // TODO: Add support for multi hw channel operations (subtract/add etc.)
    if (
      desc["hw_channels"].length > 0 &&
      Object.hasOwn(sequenceData, desc["hw_channels"][0])
    ) {
      if (Object.hasOwn(desc, "sub_channel")) {
        const type = desc["sub_channel"]["type"];
        let last = 0;
        out[key] = {
          names: sequenceData[desc["hw_channels"][0]]["names"],
          time: sequenceData[desc["hw_channels"][0]]["time"],
          timeDomain: sequenceData[desc["hw_channels"][0]]["timeDomain"],
          values: sequenceData[desc["hw_channels"][0]][type + "_state"].map(
            (vals, idx) => {
              const mask =
                (sequenceData[desc["hw_channels"][0]][type + "_mask"][idx] &
                  (1 << desc["sub_channel"]["idx"])) !==
                0;
              const val = (vals & (1 << desc["sub_channel"]["idx"])) !== 0;
              console.assert(
                !(val & !mask),
                `${desc["group"]} channel ${desc["sub_channel"]["idx"]} value is ${val} (${vals}) but mask is ${mask} (${sequenceData[desc["hw_channels"][0]][type + "_mask"][idx]})`,
              );
              return (last = (last & ~mask) | val);
            },
          ),
        };
      } else {
        out[key] = sequenceData[desc["hw_channels"][0]];
      }
    }
    return out;
  }, {});
}

/**
 * Panels (subplots) from top to bottom: one per digital channel, one or two
 * per RF channel (the selected data type and, unless "sample", the amplitude)
 */
function buildPanels(enabledKeys, channelYDataType) {
  const panels = [];
  for (const group of DIGITAL_GROUPS) {
    for (const channel of enabledKeys[group]) {
      panels.push({ channel, plotType: group, isRF: false });
    }
  }
  enabledKeys["RF"].forEach((channel, rfIdx) => {
    const yDataType = channelYDataType[channel] ?? "freq";
    panels.push({ channel, plotType: yDataType, isRF: true, rfIdx });
    if (yDataType !== "sample") {
      panels.push({ channel, plotType: "amp", isRF: true, rfIdx });
    }
  });
  return panels;
}

function channelColor(name, plotType) {
  const wavelength = Object.keys(WAVELENGTH_COLORS).find((w) =>
    name.includes(w),
  );
  return wavelength ? WAVELENGTH_COLORS[wavelength] : STYLES[plotType].color;
}

/**
 * ECharts series of one panel. RF waveforms are expanded densely within
 * `timeRange` only (whole sequence if null).
 */
function panelSeries(panel, panelIdx, channelData, channelName, timeRange) {
  const style = STYLES[panel.plotType];
  const color = channelColor(channelName, panel.plotType);
  const names = compileEventName(channelData.names);
  const common = {
    xAxisIndex: panelIdx,
    yAxisIndex: panelIdx,
    color: color,
    animation: false,
  };

  if (!panel.isRF) {
    const y =
      panel.plotType === "Readout"
        ? channelData.pmt_channel
        : channelData.values;
    const data = channelData.time.map((t, i) => [t, y[i], names[i]]);
    return [
      style.markersOnly
        ? { ...common, type: "scatter", data, symbolSize: 6 }
        : {
            ...common,
            type: "line",
            data,
            step: "end",
            symbolSize: 4,
            areaStyle: { opacity: 0.5 },
          },
    ];
  }

  // RF: one line per tone from the expanded waveform, markers at the events
  const [time, yData] = expandToWaveform(
    channelData,
    [panel.plotType],
    timeRange,
  );
  const tones = yData[panel.plotType];
  const timeToIdx = new Map();
  time.forEach((t, idx) => timeToIdx.set(t, idx));
  const lines = tones.map((values) => ({
    ...common,
    type: "line",
    data: time.map((t, i) => [t, values[i]]),
    showSymbol: false,
    silent: true,
    // Filled lines are faded, so the event markers stay visible
    lineStyle: { width: 1.5, opacity: style.area ? 0.5 : 1 },
    areaStyle: style.area ? { opacity: 0.25 } : undefined,
  }));
  const markers = {
    ...common,
    type: "scatter",
    symbolSize: style.symbolSize ?? 6,
    data: channelData.time.map((t, i) => [
      t,
      tones[0][timeToIdx.get(t) ?? -1],
      names[i],
    ]),
  };
  return [...lines, markers];
}

/**
 * Brackets around the first iteration of minimized loops, labelled
 * with the number of iterations, in all panels of the channels they use
 */
function loopBracketSeries(
  panels,
  sequenceBlockData,
  channelDescription,
  labelStyle,
) {
  const loops = sequenceBlockData.filter(
    (seq) =>
      seq["type"] === "LoopSequence" &&
      seq["display"] === "minimized" &&
      seq["calls"].length > 0,
  );
  const usesChannel = (seq, channel) =>
    channelDescription[channel]["hw_channels"].some((hw) =>
      seq["ch_mask"].has(hw),
    );
  return panels.flatMap((panel, idx) => {
    const data = loops
      .filter((seq) => usesChannel(seq, panel.channel))
      .flatMap((seq) => {
        // Label only the top panel of each group of adjacent panels
        const isTop = idx === 0 || !usesChannel(seq, panels[idx - 1].channel);
        const { startTime, endTime } = seq["calls"][0];
        return [
          { xAxis: startTime },
          {
            xAxis: endTime,
            label: { show: isTop, formatter: `×${seq["iterations"]}` },
          },
        ];
      });
    if (data.length === 0) return [];
    return [
      {
        type: "line",
        xAxisIndex: idx,
        yAxisIndex: idx,
        data: [],
        silent: true,
        // Above the zigzag of an adjacent axis break (z 100)
        z: 101,
        markLine: {
          silent: true,
          animation: false,
          symbol: "none",
          lineStyle: {
            color: labelStyle.color,
            type: "solid",
            width: 2,
            opacity: 0.7,
          },
          label: { show: false, position: "end", ...labelStyle },
          data: data,
        },
      },
    ];
  });
}

/**
 * useState variant persisted in localStorage, so plot settings survive
 * reloads, popup windows, and browser restarts.
 */
function usePersistentState(key, initialValue) {
  const [value, setValue] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key));
      if (stored !== null) return stored;
    } catch {
      console.warn(`Invalid entry in localStorage for '${key}'`);
    }
    return initialValue;
  });
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);
  return [value, setValue];
}

function loadZoom() {
  try {
    const zoom = JSON.parse(sessionStorage.getItem("xLimits"));
    return Array.isArray(zoom) && zoom[0] !== zoom[1] ? zoom : null;
  } catch {
    return null;
  }
}

const PulseSequencePlot = function SequencePlot({
  channelDescription,
  channelEnabled,
  sequenceData,
  sequenceBlockData,
  timeBreaks,
}) {
  const [channelYDataType, setChannelYDataType] = usePersistentState(
    "channelYDataType",
    {},
  );
  const [rfHeight, setRfHeight] = usePersistentState("rfAxisHeight", 75);
  const [ttlHeight, setTtlHeight] = usePersistentState("ttlAxisHeight", 45);
  const [axisPad, setAxisPad] = usePersistentState("axisPad", 10);
  const [isAnnotation90, setIsAnnotation90] = usePersistentState(
    "rotateAnnotations",
    true,
  );
  const [isPlotMode, setIsPlotMode] = usePersistentState("plotMode", false);

  const plotData = useMemo(
    () => getPlotData(sequenceData, channelDescription),
    [sequenceData, channelDescription],
  );

  const enabledKeys = Object.fromEntries(channelGroups.map((g) => [g, []]));
  for (const [key, desc] of Object.entries(channelDescription)) {
    if (channelEnabled[key] && Object.hasOwn(plotData, key)) {
      enabledKeys[desc.group].push(key);
    }
  }
  const enabledKeysJSON = JSON.stringify(enabledKeys);

  const panels = useMemo(
    () => buildPanels(JSON.parse(enabledKeysJSON), channelYDataType),
    [enabledKeysJSON, channelYDataType],
  );

  // Expanding the waveforms is the expensive part, so keep the series of the
  // last time range across renders that only change the layout
  const seriesCacheRef = useRef(null);
  const seriesInputs = [plotData, panels, channelDescription];
  function getSeries(zoom) {
    const range = zoom && [
      zoom[0] - (zoom[1] - zoom[0]) * EXPAND_MARGIN,
      zoom[1] + (zoom[1] - zoom[0]) * EXPAND_MARGIN,
    ];
    const cache = seriesCacheRef.current;
    if (
      cache &&
      cache.range?.[0] === range?.[0] &&
      cache.range?.[1] === range?.[1] &&
      cache.inputs.every((input, i) => input === seriesInputs[i])
    ) {
      return cache.series;
    }
    const series = panels.flatMap((panel, idx) =>
      panelSeries(
        panel,
        idx,
        plotData[panel.channel],
        channelDescription[panel.channel].name,
        range,
      ),
    );
    seriesCacheRef.current = { inputs: seriesInputs, range, series };
    return series;
  }

  let dataXLimits = [Infinity, -Infinity];
  for (const panel of panels) {
    const timeDomain = plotData[panel.channel]["timeDomain"];
    dataXLimits = [
      Math.min(dataXLimits[0], timeDomain.at(0)),
      Math.max(dataXLimits[1], timeDomain.at(-1)),
    ];
  }
  const hasData = dataXLimits[0] < dataXLimits[1];

  // Vertical layout in pixels
  const fontSize = isPlotMode ? 18 : 14;
  const labelFontSize = isPlotMode ? 20 : 16;
  const left = isAnnotation90 ? 110 : 230;
  let top = MARGIN.t;
  const panelTops = panels.map((panel) => {
    const panelTop = top;
    top += (panel.isRF ? rfHeight : ttlHeight) + axisPad;
    return panelTop;
  });
  const height = (panels.length ? top - axisPad : top) + MARGIN.b;
  const width = window.innerWidth - 100;

  const isDark =
    document.documentElement.getAttribute("data-bs-theme") === "dark";
  const textColor = isDark ? "#dee2e6" : "#212529";
  const rfBackground = isDark ? "rgba(65,70,75,0.7)" : "rgba(211,211,211,0.7)";
  const gridLineColor = isDark ? "#495057" : "#e0e6f1";

  // Current zoom of the time axis, kept across re-renders and reloads
  const zoomRef = useRef(loadZoom());
  // Keys of the time axis breaks the user expanded
  const expandedBreaksRef = useRef(new Set());

  const brackets = loopBracketSeries(
    panels,
    sequenceBlockData,
    channelDescription,
    { color: textColor, fontSize: fontSize },
  );

  function cycleYDataType(channel) {
    const current = channelYDataType[channel] ?? "freq";
    const next = RF_TYPES[(RF_TYPES.indexOf(current) + 1) % RF_TYPES.length];
    setChannelYDataType({ ...channelYDataType, [channel]: next });
  }

  // Channel name labels, centred over all panels of a channel
  const labels = [];
  panels.forEach((panel, idx) => {
    const prev = labels.at(-1);
    const bottom = panelTops[idx] + (panel.isRF ? rfHeight : ttlHeight);
    if (prev?.channel === panel.channel) {
      prev.bottom = bottom;
    } else {
      labels.push({ channel: panel.channel, top: panelTops[idx], bottom });
    }
  });

  function buildOption(forExport = false) {
    const xRange = forExport && zoomRef.current ? zoomRef.current : null;
    return {
      animation: false,
      textStyle: { color: textColor },
      grid: panels.map((panel, idx) => ({
        left: left,
        right: MARGIN.r,
        top: panelTops[idx],
        height: panel.isRF ? rfHeight : ttlHeight,
        // Alternating background for RF channels
        show: panel.isRF && panel.rfIdx % 2 === 0,
        backgroundColor: rfBackground,
        borderWidth: 0,
      })),
      xAxis: panels.map((_, idx) => {
        const isLast = idx === panels.length - 1;
        return {
          type: "value",
          gridIndex: idx,
          min: xRange?.[0] ?? (hasData ? dataXLimits[0] : undefined),
          max: xRange?.[1] ?? (hasData ? dataXLimits[1] : undefined),
          breaks: timeAxisBreaks(timeBreaks, (b) =>
            expandedBreaksRef.current.has(breakKey(b)),
          ),
          axisLine: { onZero: false },
          axisTick: { show: isLast },
          axisLabel: { show: isLast, fontSize: fontSize, color: textColor },
          splitLine: { show: true, lineStyle: { color: gridLineColor } },
          name: isLast ? "time / μs" : undefined,
          nameLocation: "middle",
          nameGap: 30,
          nameTextStyle: { fontSize: fontSize + 2 },
        };
      }),
      yAxis: panels.map((panel, idx) => {
        const axis = Y_AXES[panel.plotType] ?? DIGITAL_Y_AXIS;
        return {
          type: "value",
          gridIndex: idx,
          min: axis.min,
          max: axis.max,
          name: axis.name,
          nameLocation: "middle",
          nameGap: panel.plotType === "freq" ? 40 : 32,
          nameTextStyle: { fontSize: fontSize },
          axisLine: { show: true, onZero: false },
          axisTick: { show: !!axis.ticks, customValues: axis.ticks },
          splitLine: { show: false },
          axisLabel: {
            show: axis.axisLabel?.show ?? true,
            customValues: axis.ticks,
            fontSize: fontSize - 2,
            color: textColor,
          },
        };
      }),
      graphic: labels.map((label) => {
        const isRF = channelDescription[label.channel].group === "RF";
        return {
          type: "text",
          x: isAnnotation90 ? 20 : left - 60,
          y: (label.top + label.bottom) / 2,
          rotation: isAnnotation90 ? Math.PI / 2 : 0,
          cursor: isRF ? "pointer" : "default",
          onclick: isRF ? () => cycleYDataType(label.channel) : undefined,
          style: {
            text: channelDescription[label.channel].name,
            fill: textColor,
            fontSize: labelFontSize,
            align: isAnnotation90 ? "center" : "right",
            verticalAlign: "middle",
          },
        };
      }),
      tooltip: forExport
        ? undefined
        : {
            trigger: "item",
            formatter: ({ value }) =>
              (value[2] ? `${value[2]}<br/>` : "") +
              `t = ${value[0]} μs<br/>${value[1]}`,
          },
      toolbox: forExport
        ? undefined
        : {
            right: MARGIN.r,
            top: 0,
            feature: {
              dataZoom: { yAxisIndex: false },
              // Not the built-in "restore", see REPLACED_COMPONENTS
              myRestore: {
                title: "Restore",
                icon: RESTORE_ICON,
                // ECharts keeps the first onclick, so go through a ref
                onclick: () => restoreRef.current(),
              },
            },
          },
      dataZoom:
        forExport || !hasData
          ? undefined
          : [
              {
                type: "inside",
                xAxisIndex: "all",
                filterMode: "none",
                // Keep page scrolling, zoom with ctrl + wheel
                zoomOnMouseWheel: "ctrl",
                moveOnMouseMove: true,
              },
            ],
      series: [...getSeries(zoomRef.current), ...brackets],
    };
  }

  // Replace only the series, so that the zoom state and history are kept
  const updateSeriesRef = useRef();
  updateSeriesRef.current = () => {
    const series = getSeries(zoomRef.current);
    if (series === shownSeriesRef.current) return;
    shownSeriesRef.current = series;
    chartRef.current.setOption({ series: [...series, ...brackets] });
  };
  const shownSeriesRef = useRef();

  const containerRef = useRef();
  const chartRef = useRef();
  // Whether dragging zooms (box zoom tool) or pans, as chosen in the toolbox
  const boxZoomActiveRef = useRef(true);

  function storeZoom(zoom) {
    zoomRef.current = zoom;
    sessionStorage.setItem("xLimits", JSON.stringify(zoom));
  }

  const restoreRef = useRef();
  restoreRef.current = () => {
    storeZoom(null);
    expandedBreaksRef.current.clear();
    draw();
  };

  useEffect(() => {
    const chart = echarts.init(containerRef.current, null, {
      renderer: "canvas",
      width: width,
      height: height,
    });
    chartRef.current = chart;

    // Zooming and panning fire many events; handle them once they settle
    let zoomTimer;
    function afterZoom(handler) {
      clearTimeout(zoomTimer);
      zoomTimer = setTimeout(() => {
        if (chartRef.current !== chart) return; // disposed meanwhile
        handler();
        updateSeriesRef.current();
      }, EXPAND_DELAY_MS);
    }
    chart.on("datazoom", () =>
      afterZoom(() => {
        const { start, end, startValue, endValue } =
          chart.getOption().dataZoom[0];
        // Not zoomed: keep following the data range
        storeZoom(start === 0 && end === 100 ? null : [startValue, endValue]);
      }),
    );
    // Clicking a break expands it on one axis only, so expand it on all
    chart.on("axisbreakchanged", (params) => {
      for (const b of params.breaks) {
        const key = breakKey(b);
        if (!b.isExpanded || expandedBreaksRef.current.has(key)) continue;
        expandedBreaksRef.current.add(key);
        chart.dispatchAction({
          type: "expandAxisBreak",
          xAxisIndex: "all",
          breaks: [{ start: b.start, end: b.end }],
        });
      }
    });
    chart.on("globalcursortaken", (params) => {
      if (params.key === "dataZoomSelect") {
        boxZoomActiveRef.current = params.dataZoomSelectActive;
      }
    });

    return () => {
      clearTimeout(zoomTimer);
      chart.dispose();
      chartRef.current = undefined;
    };
  }, []);

  function draw() {
    const chart = chartRef.current;
    chart.resize({ width: width, height: height });
    const option = buildOption();
    shownSeriesRef.current = seriesCacheRef.current?.series;
    chart.setOption(option, { replaceMerge: REPLACED_COMPONENTS });
    if (!hasData) return;
    // The merged dataZoom keeps its range, so always set it
    chart.dispatchAction({
      type: "dataZoom",
      ...(zoomRef.current
        ? { startValue: zoomRef.current[0], endValue: zoomRef.current[1] }
        : { start: 0, end: 100 }),
    });
    // Drag to zoom into a time range by default, like before
    chart.dispatchAction({
      type: "takeGlobalCursor",
      key: "dataZoomSelect",
      dataZoomSelectActive: boxZoomActiveRef.current,
    });
  }

  useEffect(draw);

  function downloadSvg() {
    const chart = echarts.init(null, null, {
      renderer: "svg",
      ssr: true,
      width: width,
      height: height,
    });
    chart.setOption(buildOption(true));
    const blob = new Blob([chart.renderToSVGString()], {
      type: "image/svg+xml",
    });
    chart.dispose();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "sequence.svg";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  return (
    <>
      <Accordion defaultActiveKey="" flush={false}>
        <Accordion.Item eventKey="0">
          <Accordion.Header>Plot style control</Accordion.Header>
          <Accordion.Body>
            <Form.Label>TTL height: {ttlHeight} px</Form.Label>
            <Form.Range
              aria-label="TTL height"
              min={10}
              step={1}
              max={200}
              defaultValue={ttlHeight}
              onChange={(e) => setTtlHeight(Number(e.target.value))}
            />
            <Form.Label>RF height: {rfHeight} px</Form.Label>
            <Form.Range
              aria-label="RF height"
              min={10}
              step={1}
              max={200}
              defaultValue={rfHeight}
              onChange={(e) => setRfHeight(Number(e.target.value))}
            />
            <Form.Label>Axis pad: {axisPad} px</Form.Label>
            <Form.Range
              aria-label="axis pad height"
              defaultValue={axisPad}
              onChange={(e) => setAxisPad(Number(e.target.value))}
            />
            <ToggleButton
              id={"ButtonAnnotation90"}
              className="m-1"
              type="checkbox"
              value="1"
              variant="outline-secondary"
              checked={isAnnotation90}
              onChange={() => setIsAnnotation90(!isAnnotation90)}
            >
              Rotate Axes annotations
            </ToggleButton>
            <ToggleButton
              id={"ButtonPlotMode"}
              className="m-1"
              type="checkbox"
              value="1"
              variant="outline-secondary"
              checked={isPlotMode}
              onChange={() => setIsPlotMode(!isPlotMode)}
            >
              Plot Mode
            </ToggleButton>
            <Button variant="primary" className="m-1" onClick={downloadSvg}>
              Download sequence plot svg
            </Button>
          </Accordion.Body>
        </Accordion.Item>
      </Accordion>
      <div
        data-testid="pulse-sequence-plot"
        style={{ height: height }}
        ref={containerRef}
      />
    </>
  );
};

export default PulseSequencePlot;
