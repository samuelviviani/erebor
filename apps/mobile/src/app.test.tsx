// The main flow on demo devices, through the real screens and router.
import { fireEvent, renderRouter, screen } from "expo-router/testing-library";
import { Alert } from "react-native";
import { Screens } from "@/components/Screens";
import Device from "./app/home/[id]/index";
import Home from "./app/home/index";
import { useApp } from "./lib/store";

beforeEach(async () => {
  // Confirm every dialog, as the user tapping the second button.
  jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
  await useApp.getState().setMode("demo");
});

test("home lists the devices, the detail stops and starts mining", async () => {
  await renderRouter({ _layout: () => <Screens />, "home/index": Home, "home/[id]/index": Device }, { initialUrl: "/home" });
  // renderRouter turns on fake timers, but React schedules renders on the real ones it saw
  // at load: with fake timers the screens never update after an async command.
  jest.useRealTimers();

  expect(await screen.findByTestId("home-net")).toHaveTextContent(/€/);
  fireEvent.press(await screen.findByTestId("device-Rig 4×3070"));

  fireEvent.press(await screen.findByTestId("detail-stop"));
  expect(await screen.findByTestId("detail-start")).toBeTruthy();
  expect(useApp.getState().list!.devices.find((d) => d.id === "agent:rig")!.mining).toBe("idle");

  fireEvent.press(screen.getByTestId("detail-start"));
  expect(await screen.findByTestId("detail-stop")).toBeTruthy();
});
