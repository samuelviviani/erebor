// Copies the desktop's sentences for errors, events and alerts into App/Desktop.xcstrings,
// so both apps say the same thing. Run after changing them: node apps/ios/strings.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const here = new URL(".", import.meta.url);
const ts = readFileSync(new URL("../desktop/src/lib/i18n/en.ts", here), "utf8");
const js = encodeURIComponent(stripTypeScriptTypes(ts));
const { en } = await import(`data:text/javascript,${js}`);
const wanted = /^(err|alert|fleet\.(ev|conn|why|mining))\.|^(fleet\.unauthorized\.help|day\.checkIt)$/;
const unit = (value) => ({ stringUnit: { state: "translated", value } });
const strings = {};
for (const key of Object.keys(en).filter((k) => wanted.test(k)).sort())
  strings[key] = {
    extractionState: "manual",
    localizations: { en: unit(en[key]) },
  };
const out = { sourceLanguage: "en", strings, version: "1.0" };
writeFileSync(new URL("App/Desktop.xcstrings", here), JSON.stringify(out, null, 2) + "\n");
console.log(`${Object.keys(strings).length} sentences`);
