import { expect, test, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { MemoryRouter, BrowserRouter } from "react-router-dom";

import * as echarts from "echarts/core";
import App from "./App";

// Names of the y axes of the pulse sequence plot (drawn on a canvas)
async function pulsePlotAxisNames() {
  const chart = echarts.getInstanceByDom(
    await screen.findByTestId("pulse-sequence-plot"),
  );
  return chart.getOption().yAxis.map((axis) => axis.name);
}

beforeEach(() => {
  localStorage.clear();
  // Don't auto-enable channels with data, the plot test enables one manually
  localStorage.setItem("channelEnabledUserChosen", "true");
  // Connect to the mock ICON server started by scripts/run-test-server.sh
  localStorage.setItem("libraryAddress", "localhost");
  localStorage.setItem("libraryPort", "8003");
});

afterEach(() => {
  cleanup();
  window.URL.createObjectURL.mockReset();
});

test("Root page renders title", () => {
  render(
    <BrowserRouter
      future={{
        v7_relativeSplatPath: true,
        v7_startTransition: true,
      }}
    >
      <App />
    </BrowserRouter>,
  );
  const linkElement = screen.getByText(/Sequence Visualizer/i);
  expect(linkElement).toBeDefined();
});

test("Hardware page displays AOM information", async () => {
  render(
    <MemoryRouter
      initialEntries={["/hardware"]}
      future={{
        v7_relativeSplatPath: true,
        v7_startTransition: true,
      }}
    >
      <App />
    </MemoryRouter>,
  );
  const element = await screen.findAllByText(/Central frequency:/i);
  expect(element).toBeDefined();
});

test("Plot page renders", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter
      initialEntries={["/plot"]}
      future={{
        v7_relativeSplatPath: true,
        v7_startTransition: true,
      }}
    >
      <App />
    </MemoryRouter>,
  );
  const butt = screen.getByText("Channels");
  expect(butt).toBeDefined();

  expect(screen.queryByText("Channels to display")).not.toBeInTheDocument();
  await user.click(butt);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(screen.getByText("Channels to display")).toBeVisible();
  const rf0_enable = await screen.findByText("DDS 08 (MTCA Rack)");
  expect(await pulsePlotAxisNames()).not.toContain("a / %");
  await user.click(rf0_enable);
  await user.click(screen.getByRole("button", { name: "Close" }));
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(screen.getByText("Channels")).toBeVisible();
  expect(screen.queryByText("Channels to display")).not.toBeInTheDocument();
  await waitFor(async () =>
    expect(await pulsePlotAxisNames()).toContain("a / %"),
  );
  await user.click(screen.getByText("Plot style control"));
});
