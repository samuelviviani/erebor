import { fireEvent, render, screen } from "@testing-library/react";
import { api } from "../lib/api";
import { useApp } from "../lib/store";
import { AntivirusCard } from "./shared";

const state = (blocked: string[], products: string[]) => {
  useApp.setState({
    info: { platform: "windows-x86_64" } as never,
    config: { language: "en", defenderAllowed: true } as never,
    status: { blocked, error: null, job: null } as never,
  });
  vi.spyOn(api, "antivirusInfo").mockResolvedValue({
    products,
    minersDir: "C:\\erebor\\miners",
    excluded: true,
  });
  return vi.spyOn(api, "repairMiners").mockResolvedValue();
};

test("hidden until a miner is blocked", () => {
  state([], ["Microsoft Defender Antivirus"]);
  const { container } = render(<AntivirusCard />);
  expect(container).toBeEmptyDOMElement();
});

test("Defender: explains why and unblocks in one click", async () => {
  const repair = state(["xmrig"], ["Microsoft Defender Antivirus"]);
  render(<AntivirusCard />);
  expect(screen.getByText("Your antivirus blocked XMRig")).toBeInTheDocument();
  expect(screen.getByText("Why does this happen?")).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: /Unblock and resume/ }));
  expect(repair).toHaveBeenCalledWith(true);
});

test("third-party antivirus: its own steps, the folder, and retry without Defender", async () => {
  const repair = state(["xmrig"], ["Avast Antivirus", "Windows Defender"]);
  render(<AntivirusCard />);
  expect(await screen.findByText(/Avast Antivirus protects this computer/)).toBeInTheDocument();
  expect(screen.getByText(/Exceptions › Add exception/)).toBeInTheDocument();
  expect(screen.getByText("C:\\erebor\\miners")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Unblock and resume/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Done, try again/ }));
  expect(repair).toHaveBeenCalledWith(false);
});
