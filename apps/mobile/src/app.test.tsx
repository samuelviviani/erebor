// The main flow on demo devices, through the real screens and router.
import { fireEvent, renderRouter, screen, waitFor } from "expo-router/testing-library";
import { Alert } from "react-native";
import TabStack from "@/components/TabStack";
import Device from "./app/(tabs)/home/[id]";
import Home from "./app/(tabs)/home/index";
import { useApp } from "./lib/store";

beforeEach(async () => {
  // Confirm every dialog, as the user tapping the second button.
  jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
  await useApp.getState().setMode("demo");
});

test("home lists the devices, the detail stops and starts mining", async () => {
  await renderRouter({ "home/_layout": TabStack, "home/index": Home, "home/[id]": Device }, { initialUrl: "/home" });

  expect(await screen.findByTestId("home-net")).toHaveTextContent(/€/);
  fireEvent.press(await screen.findByTestId("device-Rig 4×3070"));

  fireEvent.press(await screen.findByTestId("detail-stop"));
  expect(await screen.findByTestId("detail-start")).toBeTruthy();
  expect(useApp.getState().list!.devices.find((d) => d.id === "agent:rig")!.mining).toBe("idle");

  fireEvent.press(screen.getByTestId("detail-start"));
  await waitFor(() => expect(screen.getByTestId("detail-stop")).toBeTruthy());
});
