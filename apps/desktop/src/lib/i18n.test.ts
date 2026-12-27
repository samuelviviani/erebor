import { translate, translateError } from "./i18n";

test("variables are interpolated", () => {
  expect(translate("onb.step", { n: 2, t: 8 })).toBe("Step 2 of 8");
});

test("unknown backend errors are shown verbatim", () => {
  expect(translateError("kryptex_pool_required")).toMatch(/Kryptex/);
  expect(translateError("spawn failed: x")).toBe("spawn failed: x");
});
