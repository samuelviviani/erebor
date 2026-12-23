import { clearMocks } from "@tauri-apps/api/mocks";
import { render, screen, waitFor } from "@testing-library/react";
import { installMockBackend, VALID_WALLET } from "../dev/mockBackend";
import { applyDestination, PayoutChoice } from "./PayoutChoice";

afterEach(() => clearMocks());

test("one field: a pasted address becomes the main payout or the coin to mine", async () => {
  installMockBackend();
  const onDestination = vi.fn();
  const { rerender } = render(
    <PayoutChoice value="" onChange={() => {}} onDestination={onDestination} />,
  );
  // A bare Litecoin address: paid by unMineable in LTC, stored with its prefix.
  const ltc = "LQ3B36Yv2rBTxdgAdYpU2UcEZsaNwXeATk";
  rerender(<PayoutChoice value={ltc} onChange={() => {}} onDestination={onDestination} />);
  await waitFor(() =>
    expect(onDestination).toHaveBeenLastCalledWith({ wallet: `LTC:${ltc}`, coin: null }),
  );
  // A Conflux address: the PC mines Conflux to it.
  const cfx = "cfx:aak2rra2njvd77ezwjvx04kkds9fzagfe6ku8scz91";
  rerender(<PayoutChoice value={cfx} onChange={() => {}} onDestination={onDestination} />);
  await waitFor(() => expect(onDestination).toHaveBeenLastCalledWith({ wallet: cfx, coin: "CFX" }));
  expect(await screen.findByText(/the PC mines Conflux/)).toBeInTheDocument();
});

test("one destination at a time", () => {
  const c = installMockBackend().config;
  const coin = applyDestination({ ...c, wallet: VALID_WALLET }, { wallet: "cfx:abc", coin: "CFX" });
  expect([coin.wallet, coin.coin, coin.coinWallets.CFX]).toEqual(["", "CFX", "cfx:abc"]);
  // Back to a main payout: the automatic choice again.
  const main = applyDestination(coin, { wallet: VALID_WALLET, coin: null });
  expect([main.wallet, main.coin]).toEqual([VALID_WALLET, "AUTO"]);
});
