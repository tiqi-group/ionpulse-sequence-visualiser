import { useRef, useEffect } from "react";
import * as echarts from "echarts/core";
import { CustomChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { RF_HEIGHT } from "./PlotHelpers";
import { ChannelType } from "./SequenceParser.js";

echarts.use([CustomChart, GridComponent, TooltipComponent, CanvasRenderer]);

// Bootstrap colors used for the blocks, with fallbacks for environments
// without the stylesheet (e.g. jsdom in tests)
const FALLBACK_COLORS = {
  "--bs-blue": "#0d6efd",
  "--bs-green": "#198754",
  "--bs-red": "#dc3545",
  "--bs-gray-300": "#dee2e6",
};

function cssColor(variable) {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(variable)
    .trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value : FALLBACK_COLORS[variable];
}

// Canvas can't resolve color-mix(), so mix with white here
function mixWithWhite(hex, fraction) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.substring(i, i + 2), 16));
  const mixed = channels.map((c) =>
    Math.round(c * fraction + 255 * (1 - fraction)),
  );
  return `rgb(${mixed.join(", ")})`;
}

// Colors for the display modes: full, minimized/contracted, hide
function blockColors(variable) {
  const color = cssColor(variable);
  return [
    mixWithWhite(color, 0.7),
    mixWithWhite(color, 0.4),
    cssColor("--bs-gray-300"),
  ];
}

const typeToColorVariable = {
  LoopSequence: "--bs-blue",
  LinearSequence: "--bs-green",
  ConditionalSequence: "--bs-red",
  Path: "--bs-red",
};

function blockColor(sequence, sequenceConfig) {
  const colors = blockColors(
    typeToColorVariable[sequence["type"]] ?? "--bs-gray-300",
  );
  const display = sequenceConfig[sequence["name"]]?.["display"] ?? "full";
  if (display === "full") return colors[0];
  if (display === "minimized" || display === "contracted") return colors[1];
  return colors[2];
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
  } else if (Object.hasOwn(cfg, name)) {
    cfg[name]["display"] =
      cfg[name]["display"] === "full"
        ? "minimized"
        : cfg[name]["display"] === "minimized"
          ? "contracted"
          : cfg[name]["display"] === "contracted"
            ? "hide"
            : "full";
  } else {
    cfg[name] = { display: "minimized" };
  }
  return cfg;
}

const SequenceBlockPlot = function ({
  channelDescription,
  channelEnabled,
  sequenceBlockData,
  timeDomain,
  plotWidth,
  margin,
  sequenceConfig,
  setSequenceConfig,
}) {
  const hwChannelEnabled = Object.entries(channelDescription).reduce(
    (hwChannelEnabled, [key, desc]) => {
      if (channelEnabled[key]) {
        desc["hw_channels"].forEach(
          (hw_ch) => (hwChannelEnabled[hw_ch] = true),
        );
      }
      return hwChannelEnabled;
    },
    {},
  );
  const totalEnabledChannels = Object.values(hwChannelEnabled).length;

  const depthYShrink = 1 / 2 / sequenceBlockData.at(-1)["maxDepth"];
  const depthXShrink = 1;
  const yPad = 0.02;

  const maxTime =
    sequenceBlockData.at(-1)["calls"].length > 0
      ? sequenceBlockData.at(-1)["calls"].at(-1)["endTime"]
      : 0;

  const plotHeight = RF_HEIGHT * totalEnabledChannels + margin.t + margin.b;

  const axisIdxToChannel = Object.keys(hwChannelEnabled).toSorted();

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
                call["startTime"] + depthXShrink * depth,
                call["endTime"] - depthXShrink * depth,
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

  // Horizontal rule per channel and one below the last channel
  const rules = axisIdxToChannel.map((hw_ch, axisIdx) => ({
    value: axisIdx,
    color: channelColor(hw_ch),
  }));
  rules.push({ value: totalEnabledChannels - 1 / 2 - yPad, color: "black" });
  series.push({
    type: "custom",
    silent: true,
    data: rules,
    encode: { y: 0 },
    renderItem: (params, api) => {
      const [x1, y] = api.coord([0, api.value(0)]);
      const [x2] = api.coord([maxTime, api.value(0)]);
      return {
        type: "line",
        shape: { x1: x1, y1: y, x2: x2, y2: y },
        style: { stroke: rules[params.dataIndex].color, lineWidth: 1 },
      };
    },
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
        params.data?.name === undefined
          ? ""
          : `${params.seriesName}<br/>${params.data.name}<br/>` +
            `${params.data.startTime} – ${params.data.endTime}`,
    },
    xAxis: {
      type: "value",
      min: timeDomain[0],
      max: timeDomain[1],
      splitLine: { show: false },
    },
    yAxis: {
      type: "value",
      inverse: true,
      min: -1 / 2 - yPad,
      max: totalEnabledChannels - 1 / 2 + yPad,
      axisLine: { show: false },
      splitLine: { show: false },
      axisTick: { customValues: channelIndices },
      axisLabel: {
        customValues: channelIndices,
        formatter: (value) => axisIdxToChannel[value] ?? "",
        color: (value) =>
          axisIdxToChannel[value] !== undefined
            ? channelColor(axisIdxToChannel[value])
            : "black",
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
    if (sequenceConfig === undefined) return;
    const chart = chartRef.current;
    chart.resize({ width: plotWidth, height: plotHeight });
    chart.setOption(option, { notMerge: true });
  });

  return <div style={{ height: plotHeight }} ref={containerRef} />;
};

export default SequenceBlockPlot;
