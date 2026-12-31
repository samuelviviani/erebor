//! New miner releases without waiting for a new Erebor. The manifests built into Erebor are
//! the known good versions; here a newer stable release of the same project replaces one:
//! same files on the same GitHub releases, checked against the SHA-256 GitHub publishes for
//! each. A release that doesn't work here is refused, and the built-in version comes back
//! (`Engine::refuse_miner`).

use crate::install::{embedded, Asset, Manifest};
use crate::miner::MinerKind;
use crate::{get_json, http_agent};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

/// A release pulled or replaced by its author within a day never reaches anybody.
const SETTLE_SECS: i64 = 86_400;

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Releases {
    /// By `MinerKind::dir_prefix`.
    found: HashMap<String, Manifest>,
    /// "srbminer-4.0.1": tried here, didn't work.
    refused: HashSet<String>,
}

/// One engine per process: what it found, saved in the miners folder.
static RELEASES: Mutex<Option<Releases>> = Mutex::new(None);

fn id(kind: MinerKind, version: &str) -> String {
    format!("{}-{version}", kind.dir_prefix())
}

/// "1.98a" → [(1, ""), (98, "a")]: compared part by part.
fn parts(version: &str) -> Vec<(u64, String)> {
    let part = |p: &str| {
        let digits = p.len() - p.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        (p[..digits].parse().unwrap_or(0), p[digits..].to_string())
    };
    version.split('.').map(part).collect()
}

/// The manifest of GitHub's latest release, when it is newer than `base`, stable, a day old
/// and has this system's file with its SHA-256.
fn newer(base: &Manifest, release: &Value, now: i64) -> Option<Manifest> {
    let version = release["tag_name"].as_str()?.trim_start_matches('v');
    let plain = |c: char| c.is_ascii_digit() || c.is_ascii_lowercase() || c == '.';
    if version.len() > 20
        || !version.starts_with(|c: char| c.is_ascii_digit())
        || !version.chars().all(plain)
        || release["draft"] != false
        || release["prerelease"] != false
        || parts(version) <= parts(&base.version)
    {
        return None;
    }
    let published = release["published_at"].as_str()?;
    let published = chrono::DateTime::parse_from_rfc3339(published).ok()?;
    if now - published.timestamp() < SETTLE_SECS {
        return None;
    }
    let files = release["assets"].as_array()?;
    let dashed = |v: &str| v.replace('.', "-");
    let asset = |(platform, a): (&String, &Asset)| {
        // The same file of the other release: only its version changes.
        let url = (a.url.replace(&base.version, version))
            .replace(&dashed(&base.version), &dashed(version));
        let file = files.iter().find(|f| f["browser_download_url"] == *url)?;
        let sha256 = file["digest"]
            .as_str()?
            .strip_prefix("sha256:")?
            .to_string();
        Some((platform.clone(), Asset { url, sha256 }))
    };
    let m = Manifest {
        kind: base.kind,
        version: version.to_string(),
        assets: base.assets.iter().filter_map(asset).collect(),
    };
    m.asset_for_platform().is_ok().then_some(m)
}

/// The version found, unless Erebor's own is as new or it was refused here.
pub(crate) fn found(kind: MinerKind, base: &Manifest) -> Option<Manifest> {
    let all = crate::lock(&RELEASES);
    let r = all.as_ref()?;
    let mut m = r.found.get(kind.dir_prefix())?.clone();
    m.kind = kind;
    (parts(&m.version) > parts(&base.version)
        && !r.refused.contains(&id(kind, &m.version))
        && m.asset_for_platform().is_ok())
    .then_some(m)
}

fn change(miners_dir: &Path, f: impl FnOnce(&mut Releases)) {
    let mut all = crate::lock(&RELEASES);
    f(all.get_or_insert_with(Releases::default));
    let _ = std::fs::create_dir_all(miners_dir);
    if let Ok(s) = serde_json::to_string(&*all) {
        let _ = std::fs::write(miners_dir.join("releases.json"), s);
    }
}

/// What was found before this launch.
pub(crate) fn load(miners_dir: &Path) {
    let saved = std::fs::read_to_string(miners_dir.join("releases.json")).ok();
    if let Some(r) = saved.and_then(|s| serde_json::from_str(&s).ok()) {
        *crate::lock(&RELEASES) = Some(r);
    }
}

/// Never use `version` here again.
pub(crate) fn refuse(kind: MinerKind, version: &str, miners_dir: &Path) {
    change(miners_dir, |r| {
        r.refused.insert(id(kind, version));
    });
}

/// Ask GitHub for each miner's latest release. Blocking: never under the engine lock.
pub(crate) fn look(miners_dir: &Path) {
    let http = http_agent();
    for kind in MinerKind::ALL {
        let base = embedded(kind);
        let Some(repo) = base.repo() else { continue };
        let url = format!("https://api.github.com/repos/{repo}/releases/latest");
        let Ok(release) = get_json(&http, &url) else {
            continue;
        };
        if let Some(m) = newer(&base, &release, crate::now_unix()) {
            change(miners_dir, |r| {
                r.found.insert(kind.dir_prefix().into(), m);
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const DAY: i64 = 86_400;
    const AT: i64 = 1_798_718_400; // 2026-12-31 12:00 UTC

    /// The next release of `kind`, with the same files as the built-in one.
    fn release(kind: MinerKind, tag: &str) -> Value {
        let base = embedded(kind);
        let v = tag.trim_start_matches('v');
        let files: Vec<Value> = (base.assets.values())
            .map(|a| {
                let url = (a.url.replace(&base.version, v))
                    .replace(&base.version.replace('.', "-"), &v.replace('.', "-"));
                json!({"browser_download_url": url, "digest": format!("sha256:{}", "a".repeat(64))})
            })
            .collect();
        json!({"tag_name": tag, "draft": false, "prerelease": false,
            "published_at": "2026-12-31T12:00:00Z", "assets": files})
    }

    #[test]
    fn versions_compare_by_number_then_letter() {
        for (a, b) in [("4.0.10", "4.0.9"), ("1.98a", "1.98"), ("2.0", "1.99b")] {
            assert!(parts(a) > parts(b), "{a} > {b}");
        }
        assert_eq!(parts("4.0.1"), parts("4.0.1"));
    }

    #[test]
    fn takes_the_same_files_of_a_newer_settled_release() {
        for kind in MinerKind::ALL {
            let base = embedded(kind);
            if base.asset_for_platform().is_err() {
                continue; // no build for the system running the tests
            }
            let r = release(kind, "v99.1.2");
            let m = newer(&base, &r, AT + DAY).unwrap();
            assert_eq!(
                (m.version.as_str(), m.assets.len()),
                ("99.1.2", base.assets.len())
            );
            assert!(m.assets.values().all(|a| !a.url.contains(&base.version)));
            // Too fresh, not stable, not newer, without a hash, or from somewhere else.
            assert!(newer(&base, &r, AT + DAY - 1).is_none());
            for (key, v) in [
                ("prerelease", json!(true)),
                ("tag_name", json!(base.version)),
                ("tag_name", json!("0.1")),
                ("tag_name", json!("99/../evil")),
            ] {
                let mut bad = r.clone();
                bad[key] = v;
                assert!(newer(&base, &bad, AT + DAY).is_none(), "{key}");
            }
            for (key, v) in [
                ("digest", Value::Null),
                ("browser_download_url", json!("https://evil.example/x.zip")),
            ] {
                let mut bad = r.clone();
                for f in bad["assets"].as_array_mut().unwrap() {
                    f[key] = v.clone();
                }
                assert!(newer(&base, &bad, AT + DAY).is_none(), "{key}");
            }
        }
    }
}
