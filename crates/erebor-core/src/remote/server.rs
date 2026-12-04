//! The agent side: TLS listener, pairing, the allowed commands, the event stream, the
//! ASIC gateway and LAN discovery. Mining itself stays in the engine: controllers only
//! watch and send commands, so mining goes on when they disconnect.

use super::*;
use crate::asic::{self, AsicAction, AsicEntry, AsicStatus};
use crate::fleet::{self, Telemetry};
use crate::hardware::HardwareInfo;
use crate::ipc::{self, Action};
use crate::miner::MinerKind;
use crate::rpc::{self, Shared};
use serde_json::json;
use std::collections::HashMap;
use std::io::BufReader;
use std::net::{IpAddr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

const MAX_CONNECTIONS: usize = 32;
const IDLE: Duration = Duration::from_secs(300);
const ASIC_POLL: Duration = Duration::from_secs(15);
/// After this many failed pairings or unauthorized requests from one address in
/// `LOCKOUT`, that address is ignored until the window ends.
const MAX_FAILURES: u32 = 10;
const LOCKOUT: Duration = Duration::from_secs(600);
pub const DISCOVER_PROBE: &[u8] = b"EREBOR-DISCOVER/1";

pub struct Ctx {
    pub engine: Shared,
    pub data_dir: PathBuf,
    pub identity: Identity,
    started: i64,
    asics: Mutex<Vec<AsicStatus>>,
    pairing: Mutex<()>,
    failures: Mutex<HashMap<IpAddr, (u32, Instant)>>,
    conns: AtomicUsize,
    /// Set when the server goes away: each stream says `bye` and ends.
    leaving: AtomicBool,
}

impl Ctx {
    pub fn new(engine: Shared) -> Result<Arc<Self>, String> {
        let data_dir = crate::engine::lock(&engine).data_dir().to_path_buf();
        Ok(Arc::new(Self {
            identity: Identity::load_or_create(&data_dir)?,
            engine,
            data_dir,
            started: crate::now_unix(),
            asics: Mutex::new(Vec::new()),
            pairing: Mutex::new(()),
            failures: Mutex::new(HashMap::new()),
            conns: AtomicUsize::new(0),
            leaving: AtomicBool::new(false),
        }))
    }

    fn rpc(&self, cmd: &str, args: &Value) -> Result<Value, Value> {
        rpc::call(&self.engine, cmd, args)
    }

    fn hardware(&self, refresh: bool) -> HardwareInfo {
        fleet::hardware_cached(&self.engine, refresh)
    }

    pub fn telemetry(&self) -> Telemetry {
        fleet::telemetry(&self.engine)
    }

    fn trusted(&self, fp: &str) -> Option<TrustedController> {
        controllers(&self.data_dir)
            .into_iter()
            .find(|c| c.fingerprint == fp)
    }

    fn locked_out(&self, ip: IpAddr) -> bool {
        let mut f = crate::lock(&self.failures);
        f.retain(|_, (_, t)| t.elapsed() < LOCKOUT);
        f.get(&ip).is_some_and(|(n, _)| *n >= MAX_FAILURES)
    }

    fn failed(&self, ip: IpAddr) {
        let mut f = crate::lock(&self.failures);
        f.entry(ip).or_insert((0, Instant::now())).0 += 1;
    }
}

/// The listening agent; dropping it stops accepting connections.
pub struct Server {
    pub addr: SocketAddr,
    pub ctx: Arc<Ctx>,
    stop: Arc<AtomicBool>,
    _p2p: Option<p2p::Listening>,
}

impl Drop for Server {
    /// Controllers watching it hear `bye` first: going away on purpose (app quit, agent
    /// stopped, computer shutting down, remote control turned off) isn't an outage.
    fn drop(&mut self) {
        self.ctx.leaving.store(true, Ordering::SeqCst);
        // ponytail: fixed grace for streams to flush; idle command links just use it up.
        let t = Instant::now();
        while self.ctx.conns.load(Ordering::SeqCst) > 0 && t.elapsed() < Duration::from_millis(300)
        {
            std::thread::sleep(Duration::from_millis(20));
        }
        self.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect_timeout(&self.addr, Duration::from_millis(200));
    }
}

/// Listen on `cfg.listen` (TLS), answer discovery when `cfg.discovery`, and watch the
/// configured ASICs.
pub fn serve(engine: Shared, cfg: &RemoteConfig) -> Result<Server, String> {
    let ctx = Ctx::new(engine)?;
    let tls = server_config(&ctx.identity)?;
    let l = TcpListener::bind(&cfg.listen).map_err(|e| format!("listen {}: {e}", cfg.listen))?;
    let addr = l.local_addr().map_err(|e| e.to_string())?;
    let p2p = cfg
        .p2p
        .then(|| p2p::listen(&ctx.data_dir, p2p_agent(&ctx, &tls, false)))
        .and_then(|r| {
            r.map_err(|e| eprintln!("p2p: {e}, reachable on the LAN only"))
                .ok()
        });
    let stop = Arc::new(AtomicBool::new(false));
    if cfg.p2p {
        let (c, t, s) = (ctx.clone(), tls.clone(), stop.clone());
        std::thread::spawn(move || pairing_endpoint(&c, &t, &s));
    }
    let (c, s) = (ctx.clone(), stop.clone());
    std::thread::spawn(move || {
        for sock in l.incoming() {
            if s.load(Ordering::SeqCst) {
                return;
            }
            let Ok(sock) = sock else { continue };
            if c.conns.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
                continue;
            }
            let (c, tls) = (c.clone(), tls.clone());
            c.conns.fetch_add(1, Ordering::SeqCst);
            std::thread::spawn(move || {
                handle(&c, tls, sock, None);
                c.conns.fetch_sub(1, Ordering::SeqCst);
            });
        }
    });
    if cfg.discovery {
        let (c, s) = (ctx.clone(), stop.clone());
        let port = addr.port();
        std::thread::spawn(move || discovery(&c, port, &s));
    }
    let (c, s) = (ctx.clone(), stop.clone());
    std::thread::spawn(move || loop {
        let list = RemoteConfig::load(&c.data_dir).asics;
        let read = read_asics(&list);
        *crate::lock(&c.asics) = read;
        let t = Instant::now();
        while t.elapsed() < ASIC_POLL {
            if s.load(Ordering::SeqCst) {
                return;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    });
    Ok(Server {
        addr,
        ctx,
        stop,
        _p2p: p2p,
    })
}

/// p2p streams go to the same TLS handler. `anyone`: the pairing endpoint (TLS then allows
/// only `hello` and `pair` to strangers); else only paired controllers' iroh ids.
fn p2p_agent(ctx: &Arc<Ctx>, tls: &Arc<rustls::ServerConfig>, anyone: bool) -> p2p::Agent {
    let (c, t, dir) = (ctx.clone(), tls.clone(), ctx.data_dir.clone());
    p2p::Agent {
        allowed: Arc::new(move |id| anyone || controllers(&dir).iter().any(|c| c.p2p == id)),
        serve: Arc::new(move |sock, who| {
            if c.conns.fetch_add(1, Ordering::SeqCst) < MAX_CONNECTIONS {
                handle(&c, t.clone(), sock, Some(who));
            }
            c.conns.fetch_sub(1, Ordering::SeqCst);
        }),
    }
}

/// Keep the code's own p2p endpoint open exactly while a code is pending: the code is all a
/// controller needs to find this agent (`p2p::pairing`).
fn pairing_endpoint(ctx: &Arc<Ctx>, tls: &Arc<rustls::ServerConfig>, stop: &AtomicBool) {
    let mut open: Option<(String, Option<p2p::Pairing>)> = None;
    while !stop.load(Ordering::SeqCst) {
        let code = pending_pairing(&ctx.data_dir).map(|p| p.code);
        if code.as_deref() != open.as_ref().map(|(c, _)| c.as_str()) {
            open = code.map(|c| {
                let ep = p2p::pairing(&c, p2p_agent(ctx, tls, true))
                    .map_err(|e| eprintln!("p2p pairing: {e}"))
                    .ok();
                (c, ep)
            });
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// Enable remote access on the running engine and issue a single-use code.
pub fn setup(engine: &Shared, server: &Mutex<Option<Server>>) -> Result<Value, String> {
    let dir = crate::engine::lock(engine).data_dir().to_path_buf();
    let mut server = server.lock().map_err(|e| e.to_string())?;
    if server.is_none() {
        let mut cfg = RemoteConfig::load(&dir);
        let started = serve(engine.clone(), &cfg)?;
        cfg.enabled = true;
        cfg.save(&dir)?;
        *server = Some(started);
    }
    let server = server.as_ref().ok_or("remote_unavailable")?;
    let pairing = start_pairing(&dir)?;
    let port = server.addr.port();
    Ok(
        json!({"code": format_code(&pairing.code), "expiresAt": pairing.expires_at,
        "qrSvg": super::pairing_qr(&pairing.code),
        "expiresInSecs": PAIRING_TTL_SECS, "listen": server.addr.to_string(),
        "addresses": fleet::primary_address().into_iter().map(|a| format!("{a}:{port}")).collect::<Vec<_>>(),
        "fingerprint": short_fp(&server.ctx.identity.fingerprint)}),
    )
}

fn read_asics(list: &[AsicEntry]) -> Vec<AsicStatus> {
    std::thread::scope(|s| {
        let hs: Vec<_> = list
            .iter()
            .map(|e| s.spawn(move || asic::read(e)))
            .collect();
        hs.into_iter().filter_map(|h| h.join().ok()).collect()
    })
}

fn discovery(ctx: &Ctx, port: u16, stop: &AtomicBool) {
    let Ok(sock) = UdpSocket::bind(("0.0.0.0", port)) else {
        eprintln!("discovery: UDP port {port} busy, LAN discovery off");
        return;
    };
    let _ = sock.set_read_timeout(Some(Duration::from_secs(1)));
    let mut buf = [0u8; 64];
    while !stop.load(Ordering::SeqCst) {
        let Ok((n, from)) = sock.recv_from(&mut buf) else {
            continue;
        };
        // Only probes from the local/private networks: no amplification towards the Internet.
        if &buf[..n] != DISCOVER_PROBE || !asic::is_private(from.ip()) {
            continue;
        }
        let dev = fleet::device(&ctx.data_dir).unwrap_or_default();
        let r = json!({
            "erebor": PROTOCOL, "id": dev.id, "name": dev.name, "port": port,
            "version": env!("CARGO_PKG_VERSION"), "fingerprint": ctx.identity.fingerprint,
            "pairing": pending_pairing(&ctx.data_dir).is_some(),
        });
        let _ = sock.send_to(r.to_string().as_bytes(), from);
    }
}

fn reply(w: &mut impl Write, id: &str, r: Result<Value, Value>) -> std::io::Result<()> {
    write_line(
        w,
        &match r {
            Ok(v) => json!({"id": id, "ok": v}),
            Err(e) => json!({"id": id, "err": e}),
        },
    )
}

/// One controller connection. `via`: who it came through when not a LAN socket (a p2p
/// tunnel arrives on loopback), for the audit log.
fn handle(ctx: &Ctx, tls: Arc<rustls::ServerConfig>, mut tcp: TcpStream, via: Option<String>) {
    let Ok(peer) = tcp.peer_addr() else { return };
    if ctx.locked_out(peer.ip()) {
        return;
    }
    let _ = tcp.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = tcp.set_write_timeout(Some(Duration::from_secs(30)));
    let _ = tcp.set_nodelay(true);
    let Ok(mut conn) = rustls::ServerConnection::new(tls) else {
        return;
    };
    while conn.is_handshaking() {
        if conn.complete_io(&mut tcp).is_err() {
            return;
        }
    }
    let Some(fp) = conn
        .peer_certificates()
        .and_then(|c| c.first())
        .map(|c| fingerprint(c))
    else {
        return;
    };
    let _ = tcp.set_read_timeout(Some(IDLE));
    let mut r = BufReader::new(rustls::StreamOwned::new(conn, tcp));
    let peer_s = via.unwrap_or_else(|| peer.ip().to_string());
    while let Ok(Some(line)) = read_line(&mut r) {
        // Remote control turned off (or the agent quitting): an open connection, a kept
        // command one included, is not served past it.
        if ctx.leaving.load(Ordering::SeqCst) {
            return;
        }
        let Ok(req) = serde_json::from_str::<Request>(&line) else {
            let _ = reply(r.get_mut(), "", Err("bad_request".into()));
            return;
        };
        let w = r.get_mut();
        let trusted = ctx.trusted(&fp);
        let res = match req.cmd.as_str() {
            // Answered for any version and any peer, so clients can negotiate.
            "hello" => Ok(json!({
                "protocol": PROTOCOL, "minProtocol": MIN_PROTOCOL,
                "agentVersion": env!("CARGO_PKG_VERSION"),
                "deviceId": fleet::device(&ctx.data_dir).unwrap_or_default().id,
                "paired": trusted.is_some(),
                "pairing": pending_pairing(&ctx.data_dir).is_some(),
                "controller": fleet_for(&ctx.data_dir).is_some(),
                "time": crate::now_unix(),
            })),
            _ if !(MIN_PROTOCOL..=PROTOCOL).contains(&req.v) => Err("protocol_version".into()),
            "pair" => {
                let r = pair(ctx, &fp, &req.args);
                audit(
                    &ctx.data_dir,
                    req.args["name"].as_str().unwrap_or("?"),
                    &peer_s,
                    "pair",
                    r.is_ok(),
                );
                if r.is_err() {
                    ctx.failed(peer.ip());
                }
                r
            }
            _ if trusted.is_none() => {
                ctx.failed(peer.ip());
                audit(
                    &ctx.data_dir,
                    "-",
                    &peer_s,
                    &format!("unauthorized:{}", req.cmd),
                    false,
                );
                let _ = reply(w, &req.id, Err("unauthorized".into()));
                return;
            }
            _ if (crate::now_unix() - req.ts).abs() > MAX_CLOCK_SKEW => Err("clock_skew".into()),
            "subscribe" => {
                if reply(w, &req.id, Ok(Value::Null)).is_ok() {
                    let every = req.args["intervalSecs"].as_u64().unwrap_or(3).clamp(1, 60);
                    stream(ctx, w, &fp, Duration::from_secs(every));
                }
                return;
            }
            cmd => {
                let who = trusted.map(|t| t.name).unwrap_or_default();
                let r = dispatch(ctx, &fp, cmd, &req.args);
                if let Some(name) = audit_name(cmd, &req.args) {
                    audit(&ctx.data_dir, &who, &peer_s, &name, r.is_ok());
                }
                r
            }
        };
        if reply(w, &req.id, res).is_err() {
            return;
        }
    }
}

/// Device controllers running next to an agent, by data folder (the agent registers its
/// own): a paired controller drives it through `controller`, e.g. a laptop managing the
/// farm whose always-on controller runs on a headless Linux box.
static FLEETS: Mutex<Vec<(PathBuf, crate::ipc::FleetCall)>> = Mutex::new(Vec::new());

pub fn provide_fleet(data_dir: &Path, f: crate::ipc::FleetCall) {
    let mut l = crate::lock(&FLEETS);
    l.retain(|(d, _)| d != data_dir);
    l.push((data_dir.to_path_buf(), f));
}

fn fleet_for(data_dir: &Path) -> Option<crate::ipc::FleetCall> {
    let l = crate::lock(&FLEETS);
    l.iter()
        .find(|(d, _)| d == data_dir)
        .map(|(_, f)| f.clone())
}

/// `fleet_*` commands a paired controller may not run here: the registry export holds
/// secrets, and an import would replace the farm's devices wholesale.
const CONTROLLER_DENIED: &[&str] = &["fleet_export", "fleet_import"];
/// The audit log's name for a request, `None` for one that only reads. Everything not
/// listed as read-only is recorded, refused or not: a new command is audited until someone
/// decides it only reads, never silently skipped. Recording is not permission (`dispatch`
/// decides that), and only the command's name is kept, never its arguments.
fn audit_name(cmd: &str, args: &Value) -> Option<String> {
    // Names chosen by the controller are cut short: an unknown one is still recorded.
    let named = |s: &str| s.chars().take(64).collect::<String>();
    let inner = args["cmd"].as_str().unwrap_or("");
    let read = match cmd {
        "controller" if inner == "fleet_engine" => {
            ENGINE_READ.contains(&args["args"]["cmd"].as_str().unwrap_or(""))
        }
        "controller" => CONTROLLER_READ.contains(&inner),
        "engine" => ENGINE_READ.contains(&inner),
        _ => READ.contains(&cmd),
    };
    if read {
        return None;
    }
    Some(match cmd {
        "controller" | "engine" => format!("{cmd}.{}", named(inner)),
        _ => named(cmd),
    })
}

/// Commands that only read: not audited (they come every few seconds).
const READ: &[&str] = &[
    "device",
    "health",
    "hardware",
    "telemetry",
    "mining.status",
    "mining.config",
    "miners",
    "coins",
    "logs",
    "stats",
    "asics",
    "controllers",
    "audit",
];

/// `fleet_*` commands that only read (the others go to the audit log).
const CONTROLLER_READ: &[&str] = &[
    "fleet_list",
    "fleet_refresh",
    "fleet_discover",
    "fleet_profiles",
    "fleet_config",
    "fleet_query",
    "fleet_history",
    "fleet_events",
    "fleet_settings",
];

/// Engine commands (`rpc::call`) a controller may run through `engine`: everything the
/// desktop pages need to drive this computer as if it were local. Left out on purpose:
/// commands that act on this computer's own disk or desktop (`select_miner`,
/// `allow_in_defender`, `save_csv`, `data_dir`, `prepare_update`) and `delete_all_data`.
const REMOTE_ENGINE: &[&str] = &[
    "app_info",
    "get_status",
    "get_config",
    "update_config",
    "coin_options",
    "coin_pools",
    "pool_catalog",
    "check_pool",
    "pool_account",
    "validate_wallet",
    "recognise_wallet",
    "validate_coin_wallet",
    "detect_hardware",
    "install_miner",
    "run_benchmark",
    "cancel_job",
    "start_mining",
    "stop_mining",
    "pause_mining",
    "resume_mining",
    "stop_for",
    "tune_power",
    "get_logs",
    "get_stats",
    "export_csv",
    "export_config",
    "test_notify",
    "market",
    "readings",
];

/// The `REMOTE_ENGINE` commands that only read; the others (and any command not
/// classified) go to the audit log.
const ENGINE_READ: &[&str] = &[
    "app_info",
    "get_status",
    "get_config",
    "coin_options",
    "coin_pools",
    "pool_catalog",
    "check_pool",
    "pool_account",
    "validate_wallet",
    "recognise_wallet",
    "validate_coin_wallet",
    "detect_hardware",
    "get_logs",
    "get_stats",
    "export_csv",
    "export_config",
    "market",
    "readings",
];

fn pair(ctx: &Ctx, controller_fp: &str, args: &Value) -> Result<Value, Value> {
    let _g = crate::lock(&ctx.pairing);
    let Some(mut p) = pending_pairing(&ctx.data_dir) else {
        return Err("pairing_not_active".into());
    };
    let given = args["proof"].as_str().unwrap_or("");
    let name: String = args["name"]
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(64)
        .collect();
    let agent_fp = &ctx.identity.fingerprint;
    if !same_proof(
        &proof(&p.code, "controller", agent_fp, controller_fp),
        given,
    ) {
        p.attempts += 1;
        let path = dir(&ctx.data_dir).join("pairing.json");
        if p.attempts >= PAIRING_MAX_ATTEMPTS {
            cancel_pairing(&ctx.data_dir);
        } else {
            let _ = write_json(&path, &p);
        }
        return Err("pairing_failed".into());
    }
    trust(
        &ctx.data_dir,
        TrustedController {
            fingerprint: controller_fp.into(),
            name: if name.is_empty() {
                "controller".into()
            } else {
                name
            },
            paired_at: crate::now_unix(),
            ..Default::default()
        },
    )
    .map_err(Value::from)?;
    // Single use: the code is gone, from now on only the certificates count.
    cancel_pairing(&ctx.data_dir);
    Ok(json!({
        "proof": proof(&p.code, "agent", agent_fp, controller_fp),
        "device": fleet::device(&ctx.data_dir).unwrap_or_default(),
    }))
}

use crate::rpc::arg;

fn mining(ctx: &Ctx, action: Action) -> Result<Value, Value> {
    let o = ipc::control_via(&|c, a| ctx.rpc(c, a), action)?;
    Ok(json!({"state": "completed", "changed": o.changed, "snapshot": o.snapshot}))
}

/// Every command a paired controller may send. Anything else is `unknown_command`.
pub fn dispatch(ctx: &Ctx, controller_fp: &str, cmd: &str, args: &Value) -> Result<Value, Value> {
    match cmd {
        "device" => Ok(json!({
            "device": fleet::device(&ctx.data_dir).map_err(Value::from)?,
            "hostname": rpc::hostname(),
            "agentVersion": env!("CARGO_PKG_VERSION"),
            "protocol": PROTOCOL,
            "fingerprint": ctx.identity.fingerprint,
            "hardware": ctx.hardware(false),
            "gateway": !RemoteConfig::load(&ctx.data_dir).asics.is_empty(),
        })),
        "health" => Ok(json!({
            "status": "ok",
            "agentVersion": env!("CARGO_PKG_VERSION"),
            "protocol": PROTOCOL,
            "uptimeSecs": crate::now_unix() - ctx.started,
        })),
        "hardware" => Ok(json!(
            ctx.hardware(args["refresh"].as_bool().unwrap_or(false))
        )),
        "telemetry" => Ok(json!(ctx.telemetry())),
        // The caller's iroh id, so it may reach us from outside the LAN; ours in return.
        "p2p" => {
            let theirs = args["id"]
                .as_str()
                .filter(|s| p2p::valid_id(s))
                .ok_or("invalid_p2p_id")?;
            let mut c = ctx.trusted(controller_fp).ok_or("unauthorized")?;
            if c.p2p != theirs {
                c.p2p = theirs.into();
                trust(&ctx.data_dir, c)?;
            }
            Ok(json!({"id": p2p::id(&ctx.data_dir)?,
                "enabled": RemoteConfig::load(&ctx.data_dir).p2p}))
        }
        // A phone's push token, or null to stop pushes to it.
        "push.register" => {
            let token = match &args["token"] {
                Value::Null => "",
                v => v
                    .as_str()
                    .filter(|t| valid_push_token(t))
                    .ok_or("invalid_push_token")?,
            };
            let mut c = ctx.trusted(controller_fp).ok_or("unauthorized")?;
            if c.push != token {
                c.push = token.into();
                trust(&ctx.data_dir, c)?;
            }
            Ok(Value::Null)
        }
        "mining.status" => ctx.rpc("snapshot", &Value::Null),
        "mining.config" => ctx.rpc("get_config", &Value::Null),
        // The engine keeps miner paths and other local-only fields (`update_config`).
        "mining.config.set" => {
            let config = ctx.rpc("update_config", &json!({"config": args.get("config")}))?;
            Ok(json!({"state": "completed", "config": config}))
        }
        "mining.start" => mining(ctx, Action::Start),
        "mining.stop" => mining(ctx, Action::Stop),
        "mining.restart" => mining(ctx, Action::Restart),
        "miners" => {
            let c = ctx.rpc("get_config", &Value::Null)?;
            let cfg: crate::config::AppConfig =
                serde_json::from_value(c).map_err(|_| Value::from("bad_config"))?;
            Ok(json!(MinerKind::ALL
                .iter()
                .map(|k| {
                    let m = cfg.miner_for(*k);
                    let pin = crate::install::manifest_for(*k);
                    json!({
                        "kind": k, "installed": m.path.is_some(), "version": m.version,
                        "verified": m.verified, "pinnedVersion": pin.version,
                        "availableHere": pin.asset_for_platform().is_ok(),
                    })
                })
                .collect::<Vec<_>>()))
        }
        "miners.install" => {
            let kind: MinerKind = arg(args, "kind")?;
            ctx.rpc("install_miner", &json!({"kind": kind}))?;
            Ok(json!({"state": "accepted"}))
        }
        // The desktop pages on another computer: same commands, same engine rules.
        "controller" => match args["cmd"].as_str() {
            Some(c) if c.starts_with("fleet_") && !CONTROLLER_DENIED.contains(&c) => {
                let f = fleet_for(&ctx.data_dir).ok_or_else(|| Value::from("no_controller"))?;
                f(c, &args["args"])
            }
            _ => Err("not_allowed_remotely".into()),
        },
        "engine" => match args["cmd"].as_str() {
            Some(c) if REMOTE_ENGINE.contains(&c) => ctx.rpc(c, &args["args"]),
            _ => Err("not_allowed_remotely".into()),
        },
        "coins" => ctx.rpc("coin_options", &Value::Null),
        "logs" => ctx.rpc("get_logs", &Value::Null),
        "stats" => ctx.rpc(
            "get_stats",
            &json!({"rangeSecs": arg::<i64>(args, "rangeSecs")?}),
        ),
        "device.rename" => {
            let name: String = arg(args, "name")?;
            fleet::set_name(&ctx.data_dir, &name)
                .map(|d| json!(d))
                .map_err(Value::from)
        }
        "asics" => Ok(json!(*crate::lock(&ctx.asics))),
        "asics.add" => {
            let e: AsicEntry = arg(args, "asic")?;
            let e = AsicEntry {
                port: if e.port == 0 { asic::API_PORT } else { e.port },
                ..e
            };
            asic::validate_entry(&e).map_err(Value::from)?;
            let mut cfg = RemoteConfig::load(&ctx.data_dir);
            if cfg.asics.iter().any(|x| x.id() == e.id()) {
                return Err("asic_exists".into());
            }
            cfg.asics.push(e.clone());
            cfg.save(&ctx.data_dir).map_err(Value::from)?;
            let st = asic::read(&e);
            crate::lock(&ctx.asics).push(st.clone());
            Ok(json!(st))
        }
        "asics.remove" => {
            let id: String = arg(args, "id")?;
            let mut cfg = RemoteConfig::load(&ctx.data_dir);
            let n = cfg.asics.len();
            cfg.asics.retain(|x| x.id() != id);
            if cfg.asics.len() == n {
                return Err("asic_not_found".into());
            }
            cfg.save(&ctx.data_dir).map_err(Value::from)?;
            crate::lock(&ctx.asics).retain(|s| s.id != id);
            Ok(Value::Null)
        }
        // Only ASICs configured on this gateway can be reached through it.
        "asics.action" => {
            let id: String = arg(args, "id")?;
            let action: AsicAction = arg(args, "action")?;
            let e = RemoteConfig::load(&ctx.data_dir)
                .asics
                .into_iter()
                .find(|x| x.id() == id)
                .ok_or_else(|| Value::from("asic_not_found"))?;
            // The controller's farm logins when it sends them, else this agent's own.
            let logins = serde_json::from_value(args["login"].clone())
                .unwrap_or_else(|_| crate::asic_write::Logins::load(&ctx.data_dir));
            asic::act(&e, &action, &logins).map_err(Value::from)
        }
        // No cidr: this computer's own network. Each found ASIC comes back read.
        "asics.scan" => asic::find(args["cidr"].as_str().unwrap_or(""))
            .map(|v| json!(v))
            .map_err(Value::from),
        "controllers" => Ok(json!(controllers(&ctx.data_dir)
            .iter()
            .map(
                |c| json!({"name": c.name, "fingerprint": short_fp(&c.fingerprint),
                "pairedAt": c.paired_at, "you": c.fingerprint == controller_fp})
            )
            .collect::<Vec<_>>())),
        "audit" => Ok(json!(audit_tail(&ctx.data_dir, 200))),
        "unpair" => revoke(&ctx.data_dir, controller_fp)
            .map(|_| Value::Null)
            .map_err(Value::from),
        _ => Err("unknown_command".into()),
    }
}

/// Telemetry every `every`, state changes and new alerts as they happen, ASIC readings
/// when this agent is a gateway. Ends when the client goes away or is revoked.
fn stream(ctx: &Ctx, w: &mut impl Write, fp: &str, every: Duration) {
    let mut last_state = String::new();
    let mut last_alert = u64::MAX;
    let mut last_asics = Instant::now() - ASIC_POLL;
    loop {
        if ctx.trusted(fp).is_none() {
            let _ = write_line(w, &json!({"event": "revoked"}));
            return;
        }
        let (t, alerts) = fleet::telemetry_and_alerts(&ctx.engine);
        let ts = t.ts;
        let device = t.device.id.clone();
        let mut events = Vec::new();
        if t.snapshot.state != last_state {
            if !last_state.is_empty() {
                events.push(json!({"event": "state", "ts": ts, "device": device,
                    "data": {"from": last_state, "to": t.snapshot.state}}));
            }
            last_state = t.snapshot.state.clone();
        }
        let max = alerts.iter().map(|a| a.id).max().unwrap_or(0);
        if last_alert != u64::MAX {
            for a in alerts.iter().filter(|a| a.id > last_alert) {
                events.push(json!({"event": "alert", "ts": ts, "device": device, "data": a}));
            }
        }
        last_alert = max;
        events.push(json!({"event": "telemetry", "ts": ts, "device": device, "data": t}));
        if last_asics.elapsed() >= ASIC_POLL {
            last_asics = Instant::now();
            let a = crate::lock(&ctx.asics).clone();
            if !a.is_empty() {
                events.push(json!({"event": "asics", "ts": ts, "device": device, "data": a}));
            }
        }
        for e in &events {
            if write_line(w, e).is_err() {
                return;
            }
        }
        let t = Instant::now();
        while t.elapsed() < every {
            if ctx.leaving.load(Ordering::SeqCst) {
                let _ = write_line(w, &json!({"event": "bye"}));
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::client::{self, Link};
    use super::*;

    #[test]
    fn everything_but_reads_is_audited_even_commands_nobody_classified() {
        let a = |cmd: &str, args: Value| audit_name(cmd, &args);
        // Reads every few seconds: not logged.
        for c in READ {
            assert_eq!(a(c, Value::Null), None, "{c}");
        }
        assert_eq!(a("engine", json!({"cmd": "get_status"})), None);
        assert_eq!(a("controller", json!({"cmd": "fleet_list"})), None);
        let read_via_fleet = json!({"cmd": "fleet_engine", "args": {"cmd": "get_status"}});
        assert_eq!(a("controller", read_via_fleet), None);
        // Changes are.
        assert_eq!(
            a("mining.stop", Value::Null).as_deref(),
            Some("mining.stop")
        );
        assert_eq!(
            a("engine", json!({"cmd": "update_config"})).as_deref(),
            Some("engine.update_config")
        );
        let start_via_fleet = json!({"cmd": "fleet_engine", "args": {"cmd": "start_mining"}});
        assert_eq!(
            a("controller", start_via_fleet).as_deref(),
            Some("controller.fleet_engine")
        );
        // A command no list knows (a new one, or a refused one) is recorded, its name cut.
        assert_eq!(a("brand.new", Value::Null).as_deref(), Some("brand.new"));
        assert_eq!(
            a("engine", json!({"cmd": "delete_all_data"})).as_deref(),
            Some("engine.delete_all_data")
        );
        let long = "x".repeat(500);
        assert_eq!(a(&long, Value::Null).map(|n| n.len()), Some(64));
        // Every remote engine command is classified on purpose: the reads are a subset,
        // and the commands that change something are not among them.
        for c in ENGINE_READ {
            assert!(REMOTE_ENGINE.contains(c), "{c}");
        }
        for c in [
            "update_config",
            "install_miner",
            "start_mining",
            "stop_mining",
            "pause_mining",
            "resume_mining",
            "stop_for",
            "tune_power",
            "run_benchmark",
            "cancel_job",
            "test_notify",
        ] {
            assert!(!ENGINE_READ.contains(&c), "{c}");
        }
    }

    #[test]
    fn pairing_qr_is_an_svg() {
        let svg = super::super::pairing_qr("ABCDEFGHJKMN").unwrap();
        assert!(svg.contains("<svg") && svg.contains("#000000"));
    }
    use crate::asic_sim::{SimAsic, SimKind};
    use crate::engine::{self, Engine};

    fn demo_agent(dir: &Path) -> Server {
        std::fs::write(dir.join("config.json"), r#"{"demoMode":true}"#).unwrap();
        let e = Engine::new(dir.into(), engine::default_factory()).unwrap();
        let cfg = RemoteConfig {
            enabled: true,
            listen: "127.0.0.1:0".into(),
            discovery: false,
            p2p: false,
            asics: vec![],
        };
        serve(Arc::new(Mutex::new(e)), &cfg).unwrap()
    }

    #[test]
    fn a_paired_phone_registers_its_push_token() {
        let (a, c) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let srv = demo_agent(a.path());
        let addr = srv.addr.to_string();
        let me = Identity::load_or_create(c.path()).unwrap();
        let code = start_pairing(a.path()).unwrap().code;
        let p = client::pair(&me, &addr, &code, "phone").unwrap();
        let mut l = Link::connect(&me, &addr, Some(&p.fingerprint)).unwrap();

        let token = "ExponentPushToken[xXx_123-abcDEF]";
        l.call("push.register", &json!({ "token": token })).unwrap();
        assert_eq!(push_tokens(a.path()), vec![token.to_string()]);
        // Only Expo tokens: nothing else ever gets posted to Expo.
        for bad in [
            "https://evil.example",
            "ExponentPushToken[]",
            "ExponentPushToken[a b c d e f g h]",
        ] {
            assert_eq!(
                l.call("push.register", &json!({ "token": bad })),
                Err("invalid_push_token".into())
            );
        }
        l.call("push.register", &json!({ "token": null })).unwrap();
        assert!(push_tokens(a.path()).is_empty());

        // Revoking the phone drops its token with it.
        l.call("push.register", &json!({ "token": token })).unwrap();
        l.call("unpair", &Value::Null).unwrap();
        assert!(push_tokens(a.path()).is_empty());
    }

    #[test]
    fn pairing_pinning_control_and_revocation() {
        let (a, c) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let srv = demo_agent(a.path());
        let addr = srv.addr.to_string();
        let me = Identity::load_or_create(c.path()).unwrap();

        // Not paired: only hello and pair.
        let mut l = Link::connect(&me, &addr, None).unwrap();
        assert_eq!(l.hello["paired"], false);
        assert_eq!(
            l.call("mining.status", &Value::Null),
            Err("unauthorized".into())
        );
        assert_eq!(
            client::pair(&me, &addr, "ABCD-EFGH-JKMN", "ctl"),
            Err("pairing_not_active".into())
        );

        // Wrong code: refused and counted; the right one works once.
        let code = start_pairing(a.path()).unwrap().code;
        assert_eq!(
            client::pair(&me, &addr, "0000-0000-0000", "ctl"),
            Err("pairing_failed".into())
        );
        let p = client::pair(&me, &addr, &format_code(&code).to_lowercase(), "laptop").unwrap();
        assert_eq!(p.fingerprint, srv.ctx.identity.fingerprint);
        assert!(pending_pairing(a.path()).is_none(), "single use");
        assert_eq!(controllers(a.path())[0].name, "laptop");

        // Pinned: the agent's certificate must match.
        let other = Identity::load_or_create(tempfile::tempdir().unwrap().path()).unwrap();
        assert_eq!(
            Link::connect(&me, &addr, Some(&other.fingerprint)).err(),
            Some("fingerprint_mismatch".into())
        );
        let mut l = Link::connect(&me, &addr, Some(&p.fingerprint)).unwrap();
        assert_eq!(l.hello["paired"], true);
        assert_eq!(l.call("health", &Value::Null).unwrap()["status"], "ok");
        let r = l.call("mining.start", &Value::Null).unwrap();
        assert_eq!(
            (r["state"].as_str(), r["snapshot"]["state"].as_str()),
            (Some("completed"), Some("running"))
        );
        let t = l.call("telemetry", &Value::Null).unwrap();
        assert_eq!(t["simulated"], true);
        assert_eq!(
            t["gpus"]
                .as_array()
                .map(|g| g.iter().all(|g| g["hotspotC"].is_null())),
            Some(true)
        );
        assert_eq!(
            l.call("rm -rf /", &Value::Null),
            Err("unknown_command".into())
        );
        assert_eq!(
            l.call("mining.stop", &Value::Null).unwrap()["snapshot"]["state"],
            "stopped"
        );

        // Config edits go through the engine's validation and keep local-only fields.
        let mut cfg = l.call("mining.config", &Value::Null).unwrap();
        cfg["miner"]["path"] = json!("/tmp/evil");
        cfg["pool"]["worker"] = json!("rig01");
        let saved = l
            .call("mining.config.set", &json!({"config": cfg}))
            .unwrap();
        assert_eq!(saved["config"]["pool"]["worker"], "rig01");
        assert!(
            saved["config"]["miner"]["path"].is_null(),
            "remote can't choose an executable"
        );

        // The desktop pages' commands: allowed ones reach the engine, the rest don't.
        let engine = |l: &mut Link, cmd: &str, args: Value| {
            l.call("engine", &json!({"cmd": cmd, "args": args}))
        };
        assert!(engine(&mut l, "get_status", Value::Null).unwrap()["state"].is_string());
        for cmd in ["select_miner", "delete_all_data", "save_csv", "nope"] {
            assert_eq!(
                engine(&mut l, cmd, json!({})),
                Err("not_allowed_remotely".into())
            );
        }
        let mut cfg = engine(&mut l, "get_config", Value::Null).unwrap();
        cfg["pool"]["worker"] = json!("rig02");
        let saved = engine(&mut l, "update_config", json!({"config": cfg})).unwrap();
        assert_eq!(saved["pool"]["worker"], "rig02");

        // A stale request (recorded and replayed later) is refused.
        let old = json!({"v": 1, "id": "x", "ts": 1, "cmd": "mining.start", "args": {}});
        write_line(l.r_mut(), &old).unwrap();
        let reply: Value = serde_json::from_str(&read_line(l.reader()).unwrap().unwrap()).unwrap();
        assert_eq!(reply["err"], "clock_skew");

        // Event stream: telemetry flows; revocation ends it and later requests.
        let mut s = Link::connect(&me, &addr, Some(&p.fingerprint)).unwrap();
        s.subscribe(1).unwrap();
        assert_eq!(s.next_event().unwrap()["event"], "telemetry");
        revoke(a.path(), &me.fingerprint[..16]).unwrap();
        let mut saw_revoked = false;
        for _ in 0..5 {
            match s.next_event() {
                Ok(e) if e["event"] == "revoked" => {
                    saw_revoked = true;
                    break;
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        assert!(saw_revoked);
        assert_eq!(l.call("health", &Value::Null), Err("unauthorized".into()));
        let audit = audit_tail(a.path(), 50);
        assert!(audit
            .iter()
            .any(|e| e["cmd"] == "mining.start" && e["ok"] == true));
        assert!(audit
            .iter()
            .any(|e| e["cmd"] == "engine.update_config" && e["ok"] == true));
        assert!(audit.iter().any(|e| e["cmd"] == "pair" && e["ok"] == false));
    }

    #[test]
    fn repeated_failures_lock_the_address_out() {
        let (a, c) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let srv = demo_agent(a.path());
        let me = Identity::load_or_create(c.path()).unwrap();
        let addr = srv.addr.to_string();
        start_pairing(a.path()).unwrap();
        for _ in 0..PAIRING_MAX_ATTEMPTS {
            let _ = client::pair(&me, &addr, "0000-0000-0000", "x");
        }
        assert!(
            pending_pairing(a.path()).is_none(),
            "code burnt after 5 tries"
        );
        for _ in 0..MAX_FAILURES {
            if let Ok(mut l) = Link::connect(&me, &addr, None) {
                let _ = l.call("health", &Value::Null);
            }
        }
        assert!(Link::connect(&me, &addr, None).is_err(), "locked out");
    }

    #[test]
    fn gateway_reads_and_controls_only_configured_asics() {
        let (a, c) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let srv = demo_agent(a.path());
        let me = Identity::load_or_create(c.path()).unwrap();
        let addr = srv.addr.to_string();
        let code = start_pairing(a.path()).unwrap().code;
        let p = client::pair(&me, &addr, &code, "ctl").unwrap();
        let mut l = Link::connect(&me, &addr, Some(&p.fingerprint)).unwrap();

        let sim = SimAsic::start(SimKind::Antminer { privileged: true }).unwrap();
        let st = l
            .call("asics.add", &json!({"asic": sim.entry("s19-a")}))
            .unwrap();
        assert_eq!(
            (st["online"].as_bool(), st["simulated"].as_bool()),
            (Some(true), Some(true))
        );
        assert_eq!(
            l.call("asics.add", &json!({"asic": sim.entry("dup")})),
            Err("asic_exists".into())
        );
        assert_eq!(
            l.call(
                "asics.add",
                &json!({"asic": {"host": "8.8.8.8", "port": 4028}})
            ),
            Err("asic_address_not_private".into())
        );
        assert_eq!(
            l.call("asics", &Value::Null)
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let id = st["id"].as_str().unwrap();
        let r = l
            .call(
                "asics.action",
                &json!({"id": id, "action": {"action": "restart"}}),
            )
            .unwrap();
        assert_eq!(r["state"], "accepted");
        assert_eq!(
            l.call(
                "asics.action",
                &json!({"id": "asic:10.9.9.9:4028", "action": {"action": "restart"}})
            ),
            Err("asic_not_found".into())
        );
        l.call("asics.remove", &json!({"id": id})).unwrap();
        assert!(RemoteConfig::load(a.path()).asics.is_empty());
    }
}
