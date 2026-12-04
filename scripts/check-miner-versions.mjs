#!/usr/bin/env node
// Say which pinned miners are behind their latest stable GitHub release, and the command
// that pins it. Run before each release: rigs only get a newer miner with a new Erebor.
// Warns only (exit 0): a new miner release is pinned after reading its notes.
//
//   node scripts/check-miner-versions.mjs
import { readFileSync } from "node:fs";

const UPDATE = {
  xmrig: (v) => `node scripts/update-xmrig-manifest.mjs ${v.replace(/^v/, "")}`,
  srbminer: (v) => `node scripts/update-srbminer-manifest.mjs ${v}`,
  lolminer: (v) => `node scripts/update-github-manifest.mjs lolminer ${v}`,
  cpuminer: (v) => `node scripts/update-github-manifest.mjs cpuminer ${v}`,
};
const bare = (v) => v.replace(/^v/, "");

let behind = 0;
for (const [miner, cmd] of Object.entries(UPDATE)) {
  const m = JSON.parse(
    readFileSync(new URL(`../crates/erebor-core/${miner}-manifest.json`, import.meta.url), "utf8"),
  );
  const repo = m.source.match(/github\.com\/([^/]+\/[^/]+)\//)?.[1];
  try {
    // `latest` is the newest release that is neither a draft nor a pre-release.
    const r = await (await fetch(`https://api.github.com/repos/${repo}/releases/latest`)).json();
    if (!r.tag_name) throw new Error(r.message ?? "no release");
    if (bare(r.tag_name) === bare(m.version)) {
      console.log(`ok      ${miner} ${m.version}`);
    } else {
      behind++;
      console.log(`behind  ${miner} ${m.version} → ${r.tag_name}   ${cmd(r.tag_name)}`);
    }
  } catch (e) {
    console.log(`?       ${miner} ${m.version}: GitHub not reachable (${e.message})`);
  }
}
if (behind)
  console.log(
    `\n${behind} miner(s) behind: read the release notes, pin them, commit, then release.`,
  );
