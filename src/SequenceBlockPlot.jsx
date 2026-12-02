import { useRef, useEffect } from "react";
import * as echarts from "echarts/core";
import { CustomChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { AxisBreak } from "echarts/features";
import { RF_HEIGHT, timeAxisBreaks } from "./PlotHelpers";
import { ChannelType } from "./SequenceParser.js";

echarts.use([
  CustomChart,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
  AxisBreak,
]);

// Bootstrap base colors per sequence type
const TYPE_COLORS = {
  LoopSequence: "#0d6efd", // blue
  LinearSequence: "#198754", // green
  ConditionalSequence: "#dc3545", // red
  Path: "#dc3545", // red
};
const HIDDEN_COLOR = "#dee2e6"; // gray-300

const DISPLAY_MODES = ["full", "minimized", "hide"];

function mixWithWhite(hex, fraction) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.substring(i, i + 2), 16));
  const mixed = channels.map((c) =>
    Math.round(c * fraction + 255 * (1 - fraction)),
  );
  return `rgb(${mixed.join(", ")})`;
}

function blockColor(sequence, sequenceConfig) {
  const display = sequenceConfig[sequence["name"]]?.["display"] ?? "full";
  const color = TYPE_COLORS[sequence["type"]];
  if (display === "hide" || color === undefined) return HIDDEN_COLOR;
  return mixWithWhite(color, display === "full" ? 0.7 : 0.4);
}

// Channel keys are "<device> <hardware> <channel>", device ids may contain spaces
function channelColor(hw_ch) {
  return hw_ch.includes(` ${ChannelType.dio} `) ? "green" : "blue";
}

function nextSequenceConfig(cfg, sequence) {
  const name = sequence["name"];
  if (sequence["type"] === "ConditionalSequence") {
    cfg[name] = { paths: [0], ...cfg[name] };
    cfg[name]["paths"][0]++;
    cfg[name]["display"] = "full";
  } else {
    const current = cfg[name]?.["display"] ?? "full";
    const next =
      DISPLAY_MODES[
        (DISPLAY_MODES.indexOf(current) + 1) % DISPLAY_MODES.length
      ];
    cfg[name] = { ...cfg[name], display: next };
  }
  return cfg;
}

const SequenceBlockPlot = function ({
  channelDescription,
  channelEnabled,
  sequenceBlockData,
  timeDomain,
  timeBreaks,
  plotWidth,
  margin,
  sequenceConfig,
  setSequenceConfig,
}) {
  const axisIdxToChannel = [
    ...new Set(
      Object.entries(channelDescription)
        .filter(([key]) => channelEnabled[key])
        .flatMap(([, desc]) => desc["hw_channels"]),
    ),
  ].sort();
  const totalEnabledChannels = axisIdxToChannel.length;

  const depthYShrink = 1 / 2 / sequenceBlockData.at(-1)["maxDepth"];
  const yPad = 0.02;

  const plotHeight = RF_HEIGHT * totalEnabledChannels + margin.t + margin.b;

  const series = [];
  const sequenceByName = {};

  sequenceBlockData
    .slice(0, -1) // exclude main sequence
    .reverse() // outer sequences first, so nested blocks are drawn on top
    .forEach((sequence) => {
      // Contiguous ranges of enabled channels used by this sequence
      let yDataPairs = [];
      let startYData;
      axisIdxToChannel.forEach((hw_ch, axisIdx) => {
        if (startYData === undefined) {
          if (sequence["ch_mask"].has(hw_ch)) {
            startYData = axisIdx;
          }
        } else if (!sequence["ch_mask"].has(hw_ch)) {
          yDataPairs.push([startYData, axisIdx - 1]);
          startYData = undefined;
        }
      });
      if (startYData !== undefined) {
        yDataPairs.push([startYData, axisIdxToChannel.length - 1]);
      }

      const blockData = [];
      for (const call of sequence["calls"]) {
        if (
          call["startTime"] < timeDomain[1] &&
          call["endTime"] > timeDomain[0]
        ) {
          const depth = call["depth"] - 1; // -1 because we ignore main sequence
          for (const yData of yDataPairs) {
            blockData.push({
              name: call["name"],
              value: [
                call["startTime"] + depth,
                call["endTime"] - depth,
                yData[0] - 1 / 2 + depthYShrink * depth + yPad,
                yData[1] + 1 / 2 - depthYShrink * depth - yPad,
              ],
              startTime: call["startTime"],
              endTime: call["endTime"],
            });
          }
        }
      }
      if (blockData.length > 0) {
        sequenceByName[sequence["name"]] = sequence;
        const fill = blockColor(sequence, sequenceConfig);
        series.push({
          type: "custom",
          name: sequence["name"],
          data: blockData,
          clip: true,
          cursor: "pointer",
          encode: { x: [0, 1], y: [2, 3] },
          renderItem: (params, api) => {
            const [x1, y1] = api.coord([api.value(0), api.value(2)]);
            const [x2, y2] = api.coord([api.value(1), api.value(3)]);
            const width = x2 - x1;
            return {
              type: "rect",
              shape: { x: x1, y: y1, width: width, height: y2 - y1 },
              style: { fill: fill },
              emphasis: {
                // Keep the stacking order, so nested blocks stay visible
                z2: 0,
                style: { stroke: "#dc3545", lineWidth: 3 },
              },
              textContent: {
                style: {
                  text: blockData[params.dataIndex].name,
                  fill: "black",
                  width: Math.max(width - 4, 0),
                  overflow: "truncate",
                },
              },
              textConfig: { position: "insideTop" },
            };
          },
        });
      }
    });

  const channelIndices = axisIdxToChannel.map((_, idx) => idx);
  const option = {
    animation: false,
    grid: {
      top: margin.t,
      bottom: margin.b,
      left: margin.l,
      right: margin.r,
    },
    tooltip: {
      trigger: "item",
      formatter: (params) =>
        `${params.seriesName}<br/>${params.data.name}<br/>` +
        `${params.data.startTime} – ${params.data.endTime}`,
    },
    xAxis: {
      type: "value",
      name: "time / μs",
      nameLocation: "center",
      min: timeDomain[0],
      max: timeDomain[1],
      breaks: timeAxisBreaks(timeBreaks),
      // Behind the blocks, so that hidden blocks can still be clicked
      breakArea: { zigzagZ: 0 },
      // onZero would draw the line at y = 0, i.e. on the first channel
      axisLine: { show: true, onZero: false },
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      inverse: true,
      min: -1 / 2 - yPad,
      max: totalEnabledChannels - 1 / 2 + yPad,
      // Draw the channel lines on top of the blocks
      z: 3,
      axisLine: { show: true, onZero: false },
      // One line per channel, colors are applied per tick
      splitLine: {
        show: true,
        lineStyle: { color: axisIdxToChannel.map(channelColor) },
      },
      axisTick: { customValues: channelIndices },
      axisLabel: {
        customValues: channelIndices,
        formatter: (value) => axisIdxToChannel[value] ?? "",
        color: (value) => channelColor(axisIdxToChannel[value] ?? ""),
      },
    },
    series: series,
  };

  const containerRef = useRef();
  const chartRef = useRef();
  // Latest values for the event handlers, which are bound only once
  const handlerState = useRef();
  handlerState.current = { sequenceByName, setSequenceConfig };

  useEffect(() => {
    const chart = echarts.init(containerRef.current, null, {
      renderer: "canvas",
      width: plotWidth,
      height: plotHeight,
    });
    chartRef.current = chart;

    chart.on("mouseover", { seriesType: "custom" }, (params) => {
      chart.dispatchAction({
        type: "highlight",
        seriesName: params.seriesName,
      });
    });
    chart.on("mouseout", { seriesType: "custom" }, (params) => {
      chart.dispatchAction({ type: "downplay", seriesName: params.seriesName });
    });
    chart.on("click", { seriesType: "custom" }, (params) => {
      const { sequenceByName, setSequenceConfig } = handlerState.current;
      const sequence = sequenceByName[params.seriesName];
      if (sequence !== undefined) {
        setSequenceConfig((cfg) => nextSequenceConfig(cfg, sequence));
      }
    });

    return () => {
      chart.dispose();
      chartRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    chart.resize({ width: plotWidth, height: plotHeight });
    chart.setOption(option, { notMerge: true });
  });

  return <div style={{ height: plotHeight }} ref={containerRef} />;
};

export default SequenceBlockPlot;
