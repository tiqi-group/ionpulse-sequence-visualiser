import { useState, useEffect, useRef } from "react";
import { lazy, Suspense } from "react";

import ChannelEnableOffcanvas from "./ChannelEnableOffcanvas";
import { Row, Col, Spinner } from "react-bootstrap";
import { getTimeBreaks } from "./PlotHelpers";

const PulseSequencePlot = lazy(() => import("./PulseSequencePlot"));
const SequenceBlockPlot = lazy(() => import("./SequenceBlockPlot"));

const SequenceVisualiser = function SequenceVisualiser({
  channelDescription,
  pulseSequenceData,
  sequenceBlockData,
  sequenceConfig,
  setSequenceConfig,
}) {
  // Whether the user has made an explicit channel selection (in this session
  // or a previous one). Until then, channels with data are enabled
  // automatically.
  const userConfigured = useRef(
    localStorage.getItem("channelEnabledUserChosen") === "true",
  );
  const [channelEnabled, setChannelEnabled] = useState(() => {
    let initObject;
    try {
      initObject = JSON.parse(localStorage.getItem("channelEnabled"));
    } catch {
      console.warn("Invalid entry in localStorage for 'channelEnabled'");
    }
    if (initObject == null) {
      initObject = Object.keys(channelDescription).reduce((init, k) => {
        init[k] = false;
        return init;
      }, {});
    }
    return initObject;
  });

  useEffect(() => {
    localStorage.setItem("channelEnabled", JSON.stringify(channelEnabled));
  }, [channelEnabled]);

  const channelEnabledKeys = Object.keys(channelEnabled);
  const channelDescKeys = Object.keys(channelDescription);
  const allKeys = channelEnabledKeys.concat(channelDescKeys);
  const union = new Set(allKeys);

  if (union.size !== channelEnabledKeys.length) {
    let newChannelEnabled = { ...channelEnabled };
    for (const k of channelDescKeys) {
      if (!(k in channelEnabled)) {
        newChannelEnabled[k] = false;
      }
    }
    setChannelEnabled(newChannelEnabled);
  }

  function handleEnableChange(e) {
    userConfigured.current = true;
    localStorage.setItem("channelEnabledUserChosen", "true");
    let newChannelEnabled = { ...channelEnabled };
    newChannelEnabled[e.name] = !newChannelEnabled[e.name];
    setChannelEnabled(newChannelEnabled);
  }

  const totalTime =
    sequenceBlockData.at(-1)["calls"].length > 0
      ? sequenceBlockData.at(-1)["calls"].at(-1)["endTime"]
      : 0;
  // Hidden and minimized time ranges, collapsed in both plots
  const timeBreaks = getTimeBreaks(sequenceBlockData);

  const totalWidth = window.innerWidth - 100;

  const availableChannels = Object.entries(channelDescription).reduce(
    (channelAvailable, [key, desc]) => {
      channelAvailable[key] = Object.hasOwn(
        pulseSequenceData,
        desc.hw_channels[0],
      );
      return channelAvailable;
    },
    {},
  );

  // Enable channels with data automatically until the user makes an explicit
  // selection via the Channels panel.
  useEffect(() => {
    if (userConfigured.current) return;
    const newlyAvailable = Object.keys(availableChannels).filter(
      (key) => availableChannels[key] && !channelEnabled[key],
    );
    if (newlyAvailable.length > 0) {
      setChannelEnabled((prev) => {
        const next = { ...prev };
        for (const key of newlyAvailable) next[key] = true;
        return next;
      });
    }
  });

  return (
    <div className="mx-3">
      <ChannelEnableOffcanvas
        channelDescription={channelDescription}
        channelEnabled={channelEnabled}
        availableChannels={availableChannels}
        handleEnableChange={handleEnableChange}
      />
      <Row>
        <Col>
          <h2>Pulse sequence plot</h2>
          <Suspense fallback={<Spinner />}>
            <PulseSequencePlot
              channelDescription={channelDescription}
              channelEnabled={channelEnabled}
              sequenceData={pulseSequenceData}
              sequenceBlockData={sequenceBlockData}
              timeBreaks={timeBreaks}
            />
          </Suspense>
        </Col>
        <Col>
          <h2>Sequence block plot</h2>
          <Suspense fallback={<Spinner />}>
            <SequenceBlockPlot
              channelDescription={channelDescription}
              channelEnabled={channelEnabled}
              sequenceBlockData={sequenceBlockData}
              timeDomain={[0, totalTime]}
              timeBreaks={timeBreaks}
              plotWidth={totalWidth}
              margin={{ t: 100, b: 40, l: 100, r: 0 }}
              sequenceConfig={sequenceConfig}
              setSequenceConfig={setSequenceConfig}
            />
          </Suspense>
        </Col>
      </Row>
    </div>
  );
};

export { SequenceVisualiser };
