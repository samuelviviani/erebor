import { groupCode, hashrate, money, pairingCode, watts } from "./format";

test("units scale and missing data is a dash, never zero", () => {
  expect(hashrate(113.6e6)).toBe("113.60 MH/s");
  expect(hashrate(104e12)).toBe("104.00 TH/s");
  expect(hashrate(null)).toBe("—");
  expect(watts(3790)).toBe("3.79 kW");
  expect(watts(564.4)).toBe("564 W");
  expect(money(undefined, "EUR", "it-IT")).toBe("—");
});

test("pairing codes are normalised like the agent does", () => {
  expect(pairingCode("abcd-efgh-jkmn")).toBe("ABCDEFGHJKMN");
  // Crockford base32: O→0, I/L→1, spaces and dashes ignored, QR link accepted.
  expect(pairingCode("O0Il 2345 6789")).toBe("001123456789");
  expect(pairingCode("erebor://pair?code=ABCD-EFGH-JKMN")).toBe("ABCDEFGHJKMN");
  expect(pairingCode("erebor://pair/ABCD-EFGH-JKMN")).toBe("ABCDEFGHJKMN");
  expect(pairingCode("ABCD-EFGH")).toBeNull();
  expect(pairingCode("ABCD-EFGH-JKMU")).toBeNull(); // U isn't in the alphabet
  expect(groupCode("ABCDEFGHJKMN")).toBe("ABCD-EFGH-JKMN");
});
