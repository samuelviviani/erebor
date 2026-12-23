import { useState } from "react";

// Official coin logos (trademarks of their projects, used only to identify the coins),
// downloaded once from CoinGecko and bundled in public/coins: no network at runtime.
// public/coins/<TICKER>.png (XTM-RX and XTM-C29 are both XTM): the catalog, the payout currencies (BTC, LTC, DOGE, USDT) and
// coins an older history or another computer can still name; onError covers the rest.

export function CoinIcon({
  id,
  size = 28,
  className,
}: {
  id: string;
  size?: number;
  className?: string;
}) {
  // The coin whose picture failed: the next one shown in this place gets its own try.
  const [broken, setBroken] = useState<string | null>(null);
  if (broken !== id) {
    return (
      <img
        src={`/coins/${id.split("-")[0]}.png`}
        width={size}
        height={size}
        alt=""
        aria-hidden
        draggable={false}
        style={{ width: size, height: size, minWidth: size }}
        onError={() => setBroken(id)}
        className={`shrink-0 rounded-full ${className ?? ""}`}
      />
    );
  }
  // Fallback for unknown coins: neutral badge with the ticker initial.
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden
      className={`shrink-0 ${className ?? ""}`}
    >
      <circle cx="16" cy="16" r="16" fill="#2e2e2e" />
      <text
        x="16"
        y="16"
        textAnchor="middle"
        dominantBaseline="central"
        fill="#ededed"
        fontSize="15"
        fontWeight="700"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
      >
        {id.slice(0, 1)}
      </text>
    </svg>
  );
}
