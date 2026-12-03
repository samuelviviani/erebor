import { fireEvent, render, screen } from "@testing-library/react-native";
import { ModeSelector } from "./ModeSelector";

test("modes are picked by tap, a custom share by sliding along the meter", async () => {
  const onChange = jest.fn();
  const onCustom = jest.fn();
  await render(<ModeSelector value="balanced" customPercent={50} unit="CPU" onChange={onChange} onCustom={onCustom} />);

  await fireEvent.press(screen.getByTestId("mode-eco"));
  expect(onChange).toHaveBeenCalledWith("eco");

  const meter = screen.getByTestId("mode-meter");
  await fireEvent(meter, "layout", { nativeEvent: { layout: { width: 200 } } });
  // The finger ends on the 15th bar of 20: 75%, in steps of 5.
  await fireEvent(meter, "responderRelease", { nativeEvent: { locationX: 145 } });
  expect(onCustom).toHaveBeenCalledWith(75);
});
