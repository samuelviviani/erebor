import { render, screen } from "@testing-library/react";
import { useApp } from "../lib/store";
import { GpuHealth, TuneOffer } from "./GpuCheck";

const mining = (o: { secs: number; hash: number; limit?: number | null }) =>
  useApp.setState({
    config: { language: "en", performance: { gpuPowerLimitW: o.limit ?? null } } as never,
    status: {
      state: "running",
      coin: { device: "gpu", name: "Ravencoin" },
      sessionSecs: o.secs,
      job: null,
      energyPrice: 0.3,
      powerW: 180,
      hardware: { gpus: [{ name: "RTX 4070" }] },
      gpus: [{ hashrate: o.hash, expected: 40e6 }],
    } as never,
  });

beforeEach(() => localStorage.clear());

test("gpu health: quiet while warming up, then the share of the usual hashrate", () => {
  mining({ secs: 60, hash: 20e6 });
  const { rerender } = render(<GpuHealth />);
  expect(screen.queryByRole("status")).toBeNull();

  mining({ secs: 600, hash: 24.8e6 });
  rerender(<GpuHealth />);
  expect(screen.getByRole("status")).toHaveTextContent("RTX 4070 earns only 62%");
  expect(screen.getByRole("button", { name: "Open Computer" })).toBeInTheDocument();

  mining({ secs: 600, hash: 39e6 });
  rerender(<GpuHealth />);
  expect(screen.getByRole("status")).toHaveTextContent("RTX 4070 earns 98%");
});

test("tune offer: after an hour without a power limit, never once a limit is set", () => {
  mining({ secs: 1800, hash: 40e6 });
  const { rerender } = render(<TuneOffer />);
  expect(screen.queryByText("Same earnings, less electricity")).toBeNull();

  mining({ secs: 4000, hash: 40e6 });
  rerender(<TuneOffer />);
  expect(screen.getByText("Same earnings, less electricity")).toBeInTheDocument();

  mining({ secs: 4000, hash: 40e6, limit: 150 });
  rerender(<TuneOffer />);
  expect(screen.queryByText("Same earnings, less electricity")).toBeNull();
});
