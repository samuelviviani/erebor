//! Hardware detection and live readings, with platform-specific adapters.
//! Anything the OS does not expose is reported as `None`, never guessed.

use crate::sys::{Components, System};
use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub vendor: Option<String>,
    pub driver: Option<String>,
    pub vram_mb: Option<u64>,
    /// Detection source (nvidia-smi, system_profiler, CIM, sysfs).
    pub source: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub cpu_brand: String,
    pub physical_cores: Option<usize>,
    pub logical_threads: usize,
    pub arch: String,
    pub ram_total_bytes: u64,
    pub os_name: String,
    pub os_version: String,
    pub gpus: Vec<GpuInfo>,
    pub temperature_supported: bool,
    pub power_supported: bool,
    /// RandomX is CPU-oriented; GPUs are detected but not used by this release.
    pub gpu_mining_supported: bool,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LiveHardware {
    pub cpu_usage: f32,
    pub mem_used_bytes: u64,
    pub mem_total_bytes: u64,
    pub cpu_temp_c: Option<f32>,
    /// Measured package power (W), when the platform exposes it.
    pub power_w: Option<f64>,
    /// `power_w` is the whole computer's, not the package's (MacBooks).
    pub power_whole: bool,
    /// Live readings for each graphics card (NVIDIA via nvidia-smi, AMD via sysfs).
    pub gpus: Vec<GpuLive>,
}

impl LiveHardware {
    /// Hottest known temperature among CPU and GPUs (for the safety stop).
    pub fn max_temp_c(&self) -> Option<f32> {
        self.gpus
            .iter()
            .filter_map(|g| g.temp_c)
            .chain(self.cpu_temp_c)
            .fold(None, |a: Option<f32>, t| Some(a.map_or(t, |a| a.max(t))))
    }
}

/// One graphics card right now. Missing values stay `None`.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GpuLive {
    pub name: String,
    pub vendor: String,
    pub temp_c: Option<f32>,
    pub util_percent: Option<f32>,
    pub power_w: Option<f64>,
    pub fan_percent: Option<f32>,
    pub mem_used_mb: Option<u64>,
    pub mem_total_mb: Option<u64>,
    /// Power limit the driver enforces now, and the card's stock one (NVIDIA): a limit
    /// below stock that Erebor didn't set caps the speed (`Engine::check_outside`).
    pub power_limit_w: Option<f64>,
    pub power_stock_w: Option<f64>,
}

/// How often the cards are read; a stopped `nvidia-smi` is started again after
/// `GPU_RETRY` (no NVIDIA driver, a driver update, a crash).
const GPU_POLL: std::time::Duration = std::time::Duration::from_secs(4);
const GPU_RETRY: std::time::Duration = std::time::Duration::from_secs(60);
/// What `nvidia-smi` is asked for each card, in `parse_nvidia_smi_live`'s order.
const NVIDIA_FIELDS: &str = "name,temperature.gpu,utilization.gpu,power.draw,fan.speed,memory.used,memory.total,power.limit,power.default_limit";

pub struct Monitor {
    sys: System,
    components: Components,
    rapl: Rapl,
    laptop: Laptop,
    gpus: Vec<GpuLive>,
    gpus_at: Option<std::time::Instant>,
    nvidia: Option<NvidiaStream>,
}

/// One `nvidia-smi` printing every card's readings each `GPU_POLL` (`-lms`), read on its
/// own thread: one process (and one driver load) instead of a new one every few seconds.
/// When it ends it is started again after `GPU_RETRY`; dropped with the monitor, it is
/// killed, so nothing is left running.
/// The last whole round of readings and when it came.
type Round = Arc<Mutex<Option<(Instant, Vec<GpuLive>)>>>;

struct NvidiaStream {
    latest: Round,
    child: Arc<Mutex<Option<std::process::Child>>>,
    stop: Arc<AtomicBool>,
}

impl NvidiaStream {
    fn start() -> Self {
        let s = Self {
            latest: Arc::default(),
            child: Arc::default(),
            stop: Arc::default(),
        };
        let (latest, child, stop) = (s.latest.clone(), s.child.clone(), s.stop.clone());
        let query = format!("--query-gpu=count,index,{NVIDIA_FIELDS}");
        let every = GPU_POLL.as_millis().to_string();
        let lock = |m: &Arc<Mutex<Option<std::process::Child>>>| crate::lock(m).take();
        let _ = std::thread::Builder::new()
            .name("nvidia-smi".into())
            .spawn(move || {
                while !stop.load(Ordering::SeqCst) {
                    let spawned = crate::command("nvidia-smi")
                        .args([&query, "--format=csv,noheader,nounits", "-lms", &every])
                        .stdin(Stdio::null())
                        .stderr(Stdio::null())
                        .stdout(Stdio::piped())
                        .spawn();
                    if let Ok(mut c) = spawned {
                        let out = c.stdout.take();
                        *crate::lock(&child) = Some(c);
                        let mut round = Vec::new();
                        for line in out.into_iter().flat_map(|o| BufReader::new(o).lines()) {
                            let Ok(line) = line else { break };
                            if let Some(cards) = stream_line(&line, &mut round) {
                                *crate::lock(&latest) = Some((Instant::now(), cards));
                            }
                        }
                        // Ended (or killed by `drop`): reaped either way.
                        if let Some(mut c) = lock(&child) {
                            let _ = c.kill();
                            let _ = c.wait();
                        }
                    }
                    let t = Instant::now();
                    while t.elapsed() < GPU_RETRY && !stop.load(Ordering::SeqCst) {
                        std::thread::sleep(std::time::Duration::from_millis(200));
                    }
                }
            });
        s
    }

    /// The last round, unless the stream has gone quiet (stalled or ended).
    fn latest(&self) -> Option<Vec<GpuLive>> {
        let l = crate::lock(&self.latest);
        l.as_ref()
            .filter(|(t, _)| t.elapsed() < GPU_POLL * 3)
            .map(|(_, g)| g.clone())
    }
}

impl Drop for NvidiaStream {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(mut c) = crate::lock(&self.child).take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

/// One line of the stream, `count, index, <NVIDIA_FIELDS>`: the cards once the last
/// line of a round is in (a round with a line missing is dropped).
fn stream_line(line: &str, round: &mut Vec<GpuLive>) -> Option<Vec<GpuLive>> {
    let mut f = line.splitn(3, ',');
    let count: usize = f.next()?.trim().parse().ok()?;
    let index: usize = f.next()?.trim().parse().ok()?;
    if index == 0 {
        round.clear();
    }
    round.extend(parse_nvidia_smi_live(f.next()?));
    (index + 1 == count && round.len() == count).then(|| std::mem::take(round))
}

impl Default for Monitor {
    fn default() -> Self {
        Self::new()
    }
}

impl Monitor {
    pub fn new() -> Self {
        let mut sys = System::new();
        sys.refresh_cpu();
        sys.refresh_memory();
        Self {
            sys,
            components: Components::new_with_refreshed_list(),
            rapl: Rapl::default(),
            laptop: Laptop::default(),
            gpus: Vec::new(),
            gpus_at: None,
            nvidia: None,
        }
    }

    fn live_gpus(&mut self) -> Vec<GpuLive> {
        let first = self.gpus_at.is_none();
        if first || self.gpus_at.is_some_and(|t| t.elapsed() >= GPU_POLL) {
            self.gpus_at = Some(Instant::now());
            // The first read answers at once (one-shot callers: `erebor doctor`); the
            // stream starts on the second, from a monitor that keeps reading. macOS has
            // no NVIDIA driver: nothing to start there.
            let nvidia = if cfg!(target_os = "macos") {
                Vec::new()
            } else if first {
                nvidia_once()
            } else {
                self.nvidia
                    .get_or_insert_with(NvidiaStream::start)
                    .latest()
                    .unwrap_or_default()
            };
            self.gpus = read_gpus_live(nvidia);
        }
        self.gpus.clone()
    }

    pub fn threads(&self) -> usize {
        self.sys.cpus().len().max(1)
    }

    pub fn detect(&mut self) -> HardwareInfo {
        self.detect_with(detect_gpus())
    }

    /// `detect` with GPUs already listed: listing runs slow tools (nvidia-smi,
    /// system_profiler, PowerShell), so callers holding the engine lock do it first.
    pub fn detect_with(&mut self, gpus: Vec<GpuInfo>) -> HardwareInfo {
        self.sys.refresh_cpu();
        self.sys.refresh_memory();
        let live = self.live();
        HardwareInfo {
            cpu_brand: self
                .sys
                .cpus()
                .first()
                .map(|c| c.brand().trim().to_string())
                .unwrap_or_default(),
            physical_cores: self.sys.physical_core_count(),
            logical_threads: self.sys.cpus().len(),
            arch: std::env::consts::ARCH.to_string(),
            ram_total_bytes: self.sys.total_memory(),
            os_name: System::name().unwrap_or_else(|| std::env::consts::OS.into()),
            os_version: System::os_version().unwrap_or_default(),
            gpu_mining_supported: mining_gpu(&gpus)
                && crate::install::manifest_for(crate::miner::MinerKind::Srbminer)
                    .asset_for_platform()
                    .is_ok(),
            gpus,
            temperature_supported: live.cpu_temp_c.is_some(),
            power_supported: self.rapl.supported() || live.power_whole,
        }
    }

    pub fn live(&mut self) -> LiveHardware {
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();
        self.components.refresh();
        let whole = self.laptop.read();
        LiveHardware {
            cpu_usage: self.sys.global_cpu_info().cpu_usage(),
            mem_used_bytes: self.sys.used_memory(),
            mem_total_bytes: self.sys.total_memory(),
            cpu_temp_c: cpu_temperature(&self.components),
            power_w: whole.or_else(|| self.rapl.read()),
            power_whole: whole.is_some(),
            gpus: self.live_gpus(),
        }
    }
}

/// An NVIDIA or AMD GPU: the vendors SRBMiner supports for every catalog coin.
pub fn mining_gpu(gpus: &[GpuInfo]) -> bool {
    gpus.iter()
        .any(|g| is_mining_gpu(&format!("{} {}", g.vendor.as_deref().unwrap_or(""), g.name)))
}

/// Same, from the vendor and name in one string.
pub fn is_mining_gpu(name: &str) -> bool {
    let s = name.to_ascii_lowercase();
    ["nvidia", "geforce", "amd", "radeon"]
        .iter()
        .any(|k| s.contains(k))
}

fn cpu_temperature(components: &Components) -> Option<f32> {
    const KEYS: [&str; 7] = ["cpu", "package", "tctl", "tdie", "core", "soc", "pmu tdie"];
    components
        .iter()
        .filter(|c| {
            let l = c.label().to_ascii_lowercase();
            KEYS.iter().any(|k| l.contains(k))
        })
        .map(|c| c.temperature())
        .filter(|t| t.is_finite() && *t > 0.0 && *t < 150.0)
        .fold(None, |acc: Option<f32>, t| {
            Some(acc.map_or(t, |a| a.max(t)))
        })
}

/// Linux Intel/AMD RAPL package energy counter (often root-only on recent kernels).
#[derive(Default)]
struct Rapl {
    last: Option<(u64, std::time::Instant)>,
}

impl Rapl {
    const PATH: &'static str = "/sys/class/powercap/intel-rapl:0/energy_uj";

    fn supported(&self) -> bool {
        cfg!(target_os = "linux") && std::fs::read_to_string(Self::PATH).is_ok()
    }

    fn read(&mut self) -> Option<f64> {
        if !cfg!(target_os = "linux") {
            return None;
        }
        let uj: u64 = std::fs::read_to_string(Self::PATH)
            .ok()?
            .trim()
            .parse()
            .ok()?;
        let now = std::time::Instant::now();
        let prev = self.last.replace((uj, now));
        let (puj, pt) = prev?;
        let dt = now.duration_since(pt).as_secs_f64();
        (uj >= puj && dt > 0.5).then(|| (uj - puj) as f64 / 1e6 / dt)
    }
}

/// What a MacBook's battery controller says the whole computer draws: no permission needed,
/// refreshed by the system about once a minute. Desktop Macs have none.
#[derive(Default)]
struct Laptop {
    last: Option<(std::time::Instant, Option<f64>)>,
}

impl Laptop {
    fn read(&mut self) -> Option<f64> {
        // Tests must not depend on the computer they run on.
        if !cfg!(target_os = "macos") || cfg!(test) {
            return None;
        }
        if let Some((at, w)) = self.last {
            if at.elapsed() < std::time::Duration::from_secs(10) {
                return w;
            }
        }
        let w = run("ioreg", &["-rn", "AppleSmartBattery", "-w0"])
            .as_deref()
            .and_then(system_load);
        self.last = Some((std::time::Instant::now(), w));
        w
    }
}

/// `"SystemLoad"=17101` (mW): what the computer uses, without what charges the battery.
fn system_load(ioreg: &str) -> Option<f64> {
    let (_, rest) = ioreg.split_once("\"SystemLoad\"=")?;
    let digits = rest.split(|c: char| !c.is_ascii_digit()).next()?;
    let w = digits.parse::<f64>().ok()? / 1000.0;
    (w > 0.0 && w < 500.0).then_some(w)
}

fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let out = crate::command(cmd)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

fn parse_nvidia_smi(out: &str) -> Vec<GpuInfo> {
    out.lines()
        .filter_map(|l| {
            let f: Vec<_> = l.split(',').map(str::trim).collect();
            (f.len() >= 3 && !f[0].is_empty()).then(|| GpuInfo {
                name: f[0].to_string(),
                vendor: Some("NVIDIA".into()),
                driver: Some(f[1].to_string()),
                vram_mb: f[2].parse().ok(),
                source: "nvidia-smi",
            })
        })
        .collect()
}

/// Number from nvidia-smi / sysfs text; "[N/A]", "[Not Supported]" and junk → None.
fn num(s: &str) -> Option<f64> {
    s.trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v >= 0.0)
}

/// `nvidia-smi --query-gpu=name,temperature.gpu,utilization.gpu,power.draw,fan.speed,
/// memory.used,memory.total,power.limit,power.default_limit --format=csv,noheader,nounits`
fn parse_nvidia_smi_live(out: &str) -> Vec<GpuLive> {
    out.lines()
        .filter_map(|l| {
            let f: Vec<_> = l.split(',').map(str::trim).collect();
            (f.len() >= 7 && !f[0].is_empty()).then(|| GpuLive {
                name: f[0].to_string(),
                vendor: "NVIDIA".into(),
                temp_c: num(f[1]).map(|v| v as f32),
                util_percent: num(f[2]).map(|v| v as f32),
                power_w: num(f[3]),
                fan_percent: num(f[4]).map(|v| v as f32),
                mem_used_mb: num(f[5]).map(|v| v as u64),
                mem_total_mb: num(f[6]).map(|v| v as u64),
                power_limit_w: f.get(7).and_then(|s| num(s)),
                power_stock_w: f.get(8).and_then(|s| num(s)),
            })
        })
        .collect()
}

/// `nvidia-smi -q -d POWER`: one "GPU <bus id>" block per card, in the query's order. A
/// card `power.draw` left empty takes its instant or average draw, else its samples'
/// average ("Avg"); only from the card's own readings, not the memory or module ones.
fn fill_nvidia_power(gpus: &mut [GpuLive], out: &str) {
    for (g, block) in gpus.iter_mut().zip(out.split("\nGPU ").skip(1)) {
        if g.power_w.is_some() {
            continue;
        }
        let own = block.split("Memory Power Readings").next().unwrap_or(block);
        g.power_w = ["Instantaneous Power Draw", "Average Power Draw", "Avg"]
            .iter()
            .find_map(|k| {
                own.lines()
                    .filter(|l| l.trim_start().starts_with(k))
                    .find_map(|l| num(l.split(':').nth(1)?.trim().trim_end_matches('W')))
            });
    }
}

/// Mining programs, Erebor's and the usual others, by process name.
const MINER_NAMES: [&str; 15] = [
    "xmrig",
    "srbminer",
    "lolminer",
    "cpuminer",
    "t-rex",
    "trex",
    "gminer",
    "nbminer",
    "rigel",
    "bzminer",
    "teamredminer",
    "onezerominer",
    "miniz",
    "nanominer",
    "wildrig",
];

/// Running processes with only what the scans read (name, parent, thread kind): a full
/// refresh also reads CPU, memory, disk and paths of every process.
fn process_list() -> System {
    let mut sys = System::new();
    sys.refresh_processes_specifics(crate::sys::ProcessRefreshKind::new());
    sys
}

/// Miners running on this computer besides Erebor's own (`ours`, its pid), as "name (pid)":
/// they share the processor or the graphics card, so each one mines slower.
pub fn other_miners(ours: Option<u32>) -> Vec<String> {
    let sys = process_list();
    let procs = sys
        .processes()
        .iter()
        // Linux lists threads too: a miner's own threads are not other miners.
        .filter(|(_, p)| p.thread_kind().is_none())
        .map(|(pid, p)| {
            (
                pid.as_u32(),
                p.parent().map(|p| p.as_u32()),
                p.name().to_string(),
            )
        });
    foreign_miners(procs, ours)
}

fn foreign_miners(
    procs: impl Iterator<Item = (u32, Option<u32>, String)>,
    ours: Option<u32>,
) -> Vec<String> {
    let mut v: Vec<String> = procs
        .filter(|(pid, parent, _)| ours.is_none_or(|o| *pid != o && *parent != Some(o)))
        .filter(|(_, _, name)| {
            let n = name.to_lowercase();
            MINER_NAMES.iter().any(|m| n.contains(m))
        })
        .map(|(pid, _, name)| format!("{name} ({pid})"))
        .collect();
    v.sort();
    v
}

/// One `nvidia-smi` read, for the first reading of a monitor.
fn nvidia_once() -> Vec<GpuLive> {
    run(
        "nvidia-smi",
        &[
            &format!("--query-gpu={NVIDIA_FIELDS}"),
            "--format=csv,noheader,nounits",
        ],
    )
    .map(|o| parse_nvidia_smi_live(&o))
    .unwrap_or_default()
}

/// The NVIDIA cards' readings completed, plus the AMD cards'.
fn read_gpus_live(mut nvidia: Vec<GpuLive>) -> Vec<GpuLive> {
    // Some drivers answer "[N/A]" to every power field of the query (595 on an RTX 4060)
    // yet print the card's power samples in the full report: asked only when needed.
    if nvidia.iter().any(|g| g.power_w.is_none()) {
        if let Some(o) = run("nvidia-smi", &["-q", "-d", "POWER"]) {
            fill_nvidia_power(&mut nvidia, &o);
        }
    }
    let mut all = nvidia;
    all.extend(amd_sysfs_live());
    all
}

/// AMD cards on Linux: amdgpu exposes load, temperature, power, fan and VRAM in sysfs.
fn amd_sysfs_live() -> Vec<GpuLive> {
    if !cfg!(target_os = "linux") {
        return Vec::new();
    }
    let read = |p: &std::path::Path| std::fs::read_to_string(p).ok().and_then(|s| num(&s));
    let Ok(dir) = std::fs::read_dir("/sys/class/drm") else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for e in dir.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.starts_with("card") || name.contains('-') {
            continue;
        }
        let dev = e.path().join("device");
        if std::fs::read_to_string(dev.join("vendor"))
            .unwrap_or_default()
            .trim()
            != "0x1002"
        {
            continue;
        }
        let hwmon = std::fs::read_dir(dev.join("hwmon"))
            .ok()
            .and_then(|mut d| d.next())
            .and_then(|e| e.ok())
            .map(|e| e.path());
        let h = |f: &str| hwmon.as_ref().and_then(|p| read(&p.join(f)));
        out.push(GpuLive {
            name: format!("AMD GPU ({name})"),
            vendor: "AMD".into(),
            temp_c: h("temp1_input").map(|v| (v / 1000.0) as f32),
            util_percent: read(&dev.join("gpu_busy_percent")).map(|v| v as f32),
            power_w: h("power1_average")
                .or_else(|| h("power1_input"))
                .map(|v| v / 1e6),
            fan_percent: h("pwm1").map(|v| (v / 255.0 * 100.0) as f32),
            mem_used_mb: read(&dev.join("mem_info_vram_used")).map(|v| (v / 1_048_576.0) as u64),
            mem_total_mb: read(&dev.join("mem_info_vram_total")).map(|v| (v / 1_048_576.0) as u64),
            power_limit_w: None,
            power_stock_w: None,
        });
    }
    out
}

pub fn detect_gpus() -> Vec<GpuInfo> {
    let mut gpus = run(
        "nvidia-smi",
        &[
            "--query-gpu=name,driver_version,memory.total",
            "--format=csv,noheader,nounits",
        ],
    )
    .map(|o| parse_nvidia_smi(&o))
    .unwrap_or_default();
    if gpus.is_empty() {
        gpus = platform_gpus();
    }
    gpus
}

#[cfg(target_os = "macos")]
fn platform_gpus() -> Vec<GpuInfo> {
    let Some(out) = run("system_profiler", &["SPDisplaysDataType", "-json"]) else {
        return vec![];
    };
    let v: serde_json::Value = serde_json::from_str(&out).unwrap_or_default();
    v["SPDisplaysDataType"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|g| {
                    Some(GpuInfo {
                        name: g["sppci_model"].as_str()?.to_string(),
                        vendor: g["spdisplays_vendor"].as_str().map(String::from),
                        driver: None,
                        vram_mb: None,
                        source: "system_profiler",
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(target_os = "windows")]
fn platform_gpus() -> Vec<GpuInfo> {
    let Some(out) = run(
        "powershell",
        &[
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json",
        ],
    ) else {
        return vec![];
    };
    let v: serde_json::Value = serde_json::from_str(&out).unwrap_or_default();
    let items = match v {
        serde_json::Value::Array(a) => a,
        o @ serde_json::Value::Object(_) => vec![o],
        _ => vec![],
    };
    items
        .iter()
        .filter_map(|g| {
            Some(GpuInfo {
                name: g["Name"].as_str()?.to_string(),
                vendor: None,
                driver: g["DriverVersion"].as_str().map(String::from),
                vram_mb: None,
                source: "CIM",
            })
        })
        .collect()
}

#[cfg(target_os = "linux")]
fn platform_gpus() -> Vec<GpuInfo> {
    let Ok(dir) = std::fs::read_dir("/sys/class/drm") else {
        return vec![];
    };
    let mut out = vec![];
    for e in dir.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.starts_with("card") || name.contains('-') {
            continue;
        }
        let vendor = std::fs::read_to_string(e.path().join("device/vendor")).unwrap_or_default();
        let vendor = match vendor.trim() {
            "0x10de" => "NVIDIA",
            "0x1002" => "AMD",
            "0x8086" => "Intel",
            _ => continue,
        };
        out.push(GpuInfo {
            name: format!("{vendor} GPU ({name})"),
            vendor: Some(vendor.into()),
            driver: None,
            vram_mb: None,
            source: "sysfs",
        });
    }
    out
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
fn platform_gpus() -> Vec<GpuInfo> {
    vec![]
}

/// Seconds since the last keyboard or mouse input in this user session, `None` when the
/// system does not tell (Linux without a supported desktop, headless sessions).
/// The first of `names` that is running (process name, case-insensitive, `.exe` optional).
pub fn running_app(names: &[String]) -> Option<String> {
    let sys = process_list();
    let norm = |s: &str| s.trim().to_lowercase().trim_end_matches(".exe").to_string();
    let running: std::collections::HashSet<String> =
        sys.processes().values().map(|p| norm(p.name())).collect();
    names.iter().find(|n| running.contains(&norm(n))).cloned()
}

pub fn idle_secs() -> Option<u64> {
    idle::secs()
}

#[cfg(windows)]
mod idle {
    #[repr(C)]
    struct LastInputInfo {
        cb_size: u32,
        dw_time: u32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetLastInputInfo(plii: *mut LastInputInfo) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    pub fn secs() -> Option<u64> {
        let mut info = LastInputInfo {
            cb_size: std::mem::size_of::<LastInputInfo>() as u32,
            dw_time: 0,
        };
        // SAFETY: plain Win32 calls with a correctly sized, initialised struct.
        let (ok, now) = unsafe { (GetLastInputInfo(&mut info), GetTickCount()) };
        (ok != 0).then(|| u64::from(now.wrapping_sub(info.dw_time)) / 1000)
    }
}

#[cfg(target_os = "macos")]
mod idle {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event_type: u32) -> f64;
    }
    pub fn secs() -> Option<u64> {
        // kCGEventSourceStateCombinedSessionState = 0, kCGAnyInputEventType = !0.
        // SAFETY: a pure query with constant arguments.
        let s = unsafe { CGEventSourceSecondsSinceLastEventType(0, !0) };
        (s.is_finite() && s >= 0.0).then_some(s as u64)
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
mod idle {
    /// GNOME (Wayland or X11), then KDE and other freedesktop screensavers, then X11's
    /// xprintidle. Each answers in milliseconds.
    pub fn secs() -> Option<u64> {
        const TRIES: &[&[&str]] = &[
            &[
                "gdbus",
                "call",
                "--session",
                "--dest",
                "org.gnome.Mutter.IdleMonitor",
                "--object-path",
                "/org/gnome/Mutter/IdleMonitor/Core",
                "--method",
                "org.gnome.Mutter.IdleMonitor.GetIdletime",
            ],
            &[
                "dbus-send",
                "--session",
                "--print-reply",
                "--dest=org.freedesktop.ScreenSaver",
                "/org/freedesktop/ScreenSaver",
                "org.freedesktop.ScreenSaver.GetSessionIdleTime",
            ],
            &["xprintidle"],
        ];
        // The tool that answered last time goes first: polled every few seconds, the
        // others would otherwise fail first on every call.
        use std::sync::atomic::{AtomicUsize, Ordering};
        static LAST: AtomicUsize = AtomicUsize::new(0);
        let ask = |t: &[&str]| {
            let out = crate::command(t[0]).args(&t[1..]).output().ok()?;
            if !out.status.success() {
                return None;
            }
            super::last_number(&String::from_utf8_lossy(&out.stdout)).map(|ms| ms / 1000)
        };
        let first = LAST.load(Ordering::Relaxed);
        ask(TRIES[first]).or_else(|| {
            let (i, s) = TRIES
                .iter()
                .enumerate()
                .filter(|(i, _)| *i != first)
                .find_map(|(i, t)| Some((i, ask(t)?)))?;
            LAST.store(i, Ordering::Relaxed);
            Some(s)
        })
    }
}

/// Last unsigned integer in a tool's output: `(uint64 1234,)`, `uint32 1234`, `1234`.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
fn last_number(s: &str) -> Option<u64> {
    s.split(|c: char| !c.is_ascii_digit())
        .rfind(|t| !t.is_empty())?
        .parse()
        .ok()
}

#[cfg(test)]
mod tests {
    #[test]
    fn light_process_list_has_names() {
        let sys = super::process_list();
        let me = crate::sys::Pid::from_u32(std::process::id());
        assert!(sys.process(me).is_some_and(|p| !p.name().is_empty()));
    }

    use super::*;

    #[test]
    fn parses_idle_tool_output() {
        assert_eq!(last_number("(uint64 12345,)\n"), Some(12345));
        assert_eq!(
            last_number("method return time=1.2\n   uint32 4000\n"),
            Some(4000)
        );
        assert_eq!(last_number("870\n"), Some(870));
        assert_eq!(last_number(""), None);
    }

    #[test]
    fn mining_gpus_are_nvidia_or_amd() {
        let g = |name: &str, vendor: Option<&str>| GpuInfo {
            name: name.into(),
            vendor: vendor.map(String::from),
            driver: None,
            vram_mb: None,
            source: "test",
        };
        // nvidia-smi gives no vendor: the name is enough.
        assert!(mining_gpu(&[g("NVIDIA GeForce RTX 4070", None)]));
        assert!(mining_gpu(&[g("Radeon RX 7800 XT", Some("AMD"))]));
        assert!(!mining_gpu(&[g("Apple M3", Some("sppci_vendor_Apple"))]));
        assert!(!mining_gpu(&[g("Intel UHD Graphics 770", Some("Intel"))]));
        assert!(!mining_gpu(&[]));
    }

    #[test]
    fn parses_nvidia_smi_csv() {
        let g = parse_nvidia_smi("NVIDIA GeForce RTX 3060, 550.54.14, 12288\n\n");
        assert_eq!(g.len(), 1);
        assert_eq!(g[0].vram_mb, Some(12288));
        assert_eq!(g[0].driver.as_deref(), Some("550.54.14"));
    }

    #[test]
    fn detects_this_machine() {
        let mut m = Monitor::new();
        let h = m.detect();
        assert!(h.logical_threads >= 1);
        assert!(h.ram_total_bytes > 0);
        let l = m.live();
        assert!(l.mem_total_bytes > 0);
        if let Some(t) = l.cpu_temp_c {
            assert!(t > 0.0 && t < 150.0);
        }
    }

    #[test]
    fn the_nvidia_stream_gives_whole_rounds_only() {
        let mut round = Vec::new();
        let l0 = "2, 0, RTX 4070, 61, 98, 182.35, 55, 7012, 12282, 160.00, 200.00";
        let l1 = "2, 1, RTX 3060, 55, 90, 120.00, 50, 4000, 12288, 170.00, 170.00";
        assert!(stream_line(l0, &mut round).is_none());
        let g = stream_line(l1, &mut round).unwrap();
        assert_eq!(
            (g[0].name.as_str(), g[1].name.as_str()),
            ("RTX 4070", "RTX 3060")
        );
        assert_eq!(g[1].power_stock_w, Some(170.0));
        // A round with a card missing (a line lost) is dropped; the next one starts clean.
        assert!(stream_line(l1, &mut round).is_none());
        assert!(stream_line(l0, &mut round).is_none());
        assert_eq!(stream_line(l1, &mut round).unwrap().len(), 2);
        // An error line ("No devices were found") changes nothing.
        assert!(stream_line("No devices were found", &mut round).is_none());
    }

    #[test]
    fn parses_nvidia_live_readings() {
        let out = "NVIDIA GeForce RTX 4070, 61, 98, 182.35, 55, 7012, 12282, 160.00, 200.00\nOld GPU, 45, [N/A], [Not Supported], [N/A], 300, 2048\n";
        let g = parse_nvidia_smi_live(out);
        assert_eq!(g.len(), 2);
        assert_eq!(g[0].name, "NVIDIA GeForce RTX 4070");
        assert_eq!(g[0].temp_c, Some(61.0));
        assert_eq!(g[0].util_percent, Some(98.0));
        assert_eq!(g[0].power_w, Some(182.35));
        assert_eq!(g[0].mem_total_mb, Some(12282));
        assert_eq!(
            (g[0].power_limit_w, g[0].power_stock_w),
            (Some(160.0), Some(200.0))
        );
        assert_eq!(g[1].power_limit_w, None);
        assert_eq!(
            (g[1].util_percent, g[1].power_w, g[1].fan_percent),
            (None, None, None)
        );
        // A driver that answers N/A to every power field still prints its samples.
        let mut g2 = g.clone();
        let report = "Attached GPUs : 2\nGPU 00000000:01:00.0\n    GPU Power Readings\n        Average Power Draw : 180.00 W\n\nGPU 00000000:02:00.0\n    GPU Power Readings\n        Average Power Draw : N/A\n        Instantaneous Power Draw : N/A\n        Current Power Limit : 138.00 W\n    Power Samples\n        Max : 121.26 W\n        Avg : 120.95 W\n    GPU Memory Power Readings\n        Average Power Draw : 9.00 W\n";
        fill_nvidia_power(&mut g2, report);
        assert_eq!((g2[0].power_w, g2[1].power_w), (Some(182.35), Some(120.95)));
        let live = LiveHardware {
            cpu_temp_c: Some(70.0),
            gpus: g,
            ..Default::default()
        };
        assert_eq!(live.max_temp_c(), Some(70.0));
    }

    #[test]
    fn finds_other_miners_not_erebors_own() {
        let procs = [
            (10, Some(1), "SRBMiner-MULTI".to_string()),  // Erebor's
            (11, Some(10), "SRBMiner-MULTI".to_string()), // its child
            (20, Some(2), "SRBMiner-MULTI".to_string()),  // a script's
            (30, Some(1), "xmrig.exe".to_string()),
            (40, Some(1), "firefox".to_string()),
        ];
        assert_eq!(
            foreign_miners(procs.into_iter(), Some(10)),
            vec![
                "SRBMiner-MULTI (20)".to_string(),
                "xmrig.exe (30)".to_string()
            ]
        );
    }

    #[test]
    fn a_macbook_says_what_the_whole_computer_draws() {
        let line = r#""PowerTelemetryData" = {"AccumulatedSystemLoad"=71390860,"SystemLoad"=17101,"BatteryPower"=0}"#;
        assert_eq!(system_load(line), Some(17.101));
        // Unknown is not zero.
        assert_eq!(system_load(r#"{"SystemLoad"=0}"#), None);
        assert_eq!(system_load(""), None);
    }
}
