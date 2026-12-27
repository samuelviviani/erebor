//! Reaching an agent from outside its network, without port forwarding or a VPN.
//!
//! iroh (QUIC dialed by public key) punches through both NATs and falls back to n0's public
//! relays when it can't. It only carries bytes: inside runs the same TLS session as on the
//! LAN, so pairing, pinning, the command list and the audit log don't change, and a relay
//! sees nothing but ciphertext. On top of that the agent accepts p2p connections only from
//! the iroh ids of its paired controllers (`TrustedController::p2p`), swapped with the `p2p`
//! command right after pairing.
//!
//! Identity: an Ed25519 key in `<data dir>/remote/p2p.key` (0600). The id is derived from
//! it without any network, so registering an id never needs the endpoint to be up.
//!
//! Pairing needs no address: while a code is pending the agent also listens on a second
//! endpoint whose key is derived from the code (`pairing_id`), so whoever types the code
//! can find it anywhere. The code still has to pass the usual HMAC proofs inside TLS.

use super::{dir, normalize_code, write_private};
use iroh::endpoint::{presets, RecvStream, SendStream};
use iroh::{Endpoint, EndpointId, SecretKey};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::AsyncWriteExt;

const ALPN: &[u8] = b"erebor/1";
const DIAL_TIMEOUT: Duration = Duration::from_secs(10);

/// What an agent does with p2p connections: which peers it lets in, and how it serves one
/// stream (the same TLS handler as a LAN socket; the string names the peer for the audit).
#[derive(Clone)]
pub struct Agent {
    pub allowed: Arc<dyn Fn(&str) -> bool + Send + Sync>,
    pub serve: Arc<dyn Fn(TcpStream, String) + Send + Sync>,
}

/// Per data folder: in the app or an agent there is one; tests run several in one process.
static AGENTS: Mutex<BTreeMap<PathBuf, Agent>> = Mutex::new(BTreeMap::new());
static ENDPOINTS: Mutex<BTreeMap<PathBuf, Endpoint>> = Mutex::new(BTreeMap::new());
type ConnKey = (PathBuf, EndpointId);
static CONNS: Mutex<Option<HashMap<ConnKey, iroh::endpoint::Connection>>> = Mutex::new(None);

fn rt() -> &'static tokio::runtime::Runtime {
    static RT: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("erebor-p2p")
            .enable_all()
            .build()
            .expect("p2p runtime")
    })
}

/// Run a future on the p2p runtime and wait for it. Works from any thread, also from
/// inside another tokio runtime (Tauri), where `block_on` would panic.
fn run<T: Send + 'static>(f: impl std::future::Future<Output = T> + Send + 'static) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    rt().spawn(async move {
        let _ = tx.send(f.await);
    });
    rx.recv().ok()
}

use crate::lock;

fn key(data_dir: &Path) -> Result<SecretKey, String> {
    let p = dir(data_dir).join("p2p.key");
    if let Ok(b) = std::fs::read(&p) {
        if let Ok(b) = <[u8; 32]>::try_from(b.as_slice()) {
            return Ok(SecretKey::from_bytes(&b));
        }
    }
    let k = SecretKey::generate();
    write_private(&p, &k.to_bytes())?;
    Ok(k)
}

/// This installation's p2p id (the public half of `p2p.key`).
pub fn id(data_dir: &Path) -> Result<String, String> {
    Ok(key(data_dir)?.public().to_string())
}

pub fn valid_id(s: &str) -> bool {
    s.parse::<EndpointId>().is_ok()
}

/// This data folder's endpoint (controller and agent in one app share it).
fn endpoint(data_dir: &Path) -> Result<Endpoint, String> {
    let mut eps = lock(&ENDPOINTS);
    if let Some(ep) = eps.get(data_dir) {
        return Ok(ep.clone());
    }
    let ep = bind(key(data_dir)?)?;
    rt().spawn(accept_loop(ep.clone(), Handler::Dir(data_dir.into())));
    eps.insert(data_dir.into(), ep.clone());
    Ok(ep)
}

/// Let go of this data folder's endpoint and its connections; the next `dial` or `listen`
/// opens a new one. A phone app calls it when it leaves the screen: iOS kills the sockets
/// of a suspended app, and connections over them would only time out.
pub fn close(data_dir: &Path) {
    if let Some(conns) = lock(&CONNS).as_mut() {
        conns.retain(|(dir, _), _| dir != data_dir);
    }
    let ep = lock(&ENDPOINTS).remove(data_dir);
    if let Some(ep) = ep {
        rt().spawn(async move { ep.close().await });
    }
}

fn bind(key: SecretKey) -> Result<Endpoint, String> {
    let ep = run(async move {
        builder()
            .secret_key(key)
            .alpns(vec![ALPN.to_vec()])
            .bind()
            .await
    })
    .ok_or("p2p_unavailable")?
    .map_err(|e| format!("p2p: {e}"))?;
    #[cfg(test)]
    test_lookup().add_endpoint_info(ep.addr());
    Ok(ep)
}

/// n0's relays and DNS lookup by id.
#[cfg(not(test))]
fn builder() -> iroh::endpoint::Builder {
    Endpoint::builder(presets::N0)
}

/// Tests never touch the network: loopback only, ids found in an in-process table.
#[cfg(test)]
fn builder() -> iroh::endpoint::Builder {
    Endpoint::builder(presets::Minimal)
        .relay_mode(iroh::RelayMode::Disabled)
        .address_lookup(test_lookup().clone())
        .bind_addr("127.0.0.1:0")
        .expect("loopback")
}

#[cfg(test)]
fn test_lookup() -> &'static iroh::address_lookup::memory::MemoryLookup {
    static L: OnceLock<iroh::address_lookup::memory::MemoryLookup> = OnceLock::new();
    L.get_or_init(iroh::address_lookup::memory::MemoryLookup::new)
}

fn pairing_key(code: &str) -> SecretKey {
    let h = Sha256::digest(format!("erebor-pair-endpoint-v1|{}", normalize_code(code)));
    SecretKey::from_bytes(&h.into())
}

/// Where an agent showing `code` waits for the controller (see the module header).
pub fn pairing_id(code: &str) -> String {
    pairing_key(code).public().to_string()
}

/// The pairing endpoint of an agent, open while its code is pending.
pub struct Pairing(Endpoint);

/// Listen on the endpoint derived from `code`. Any peer may connect: the TLS handler only
/// lets an unknown one say `hello` and `pair`, and the code allows 5 attempts.
pub fn pairing(code: &str, agent: Agent) -> Result<Pairing, String> {
    let ep = bind(pairing_key(code))?;
    rt().spawn(accept_loop(ep.clone(), Handler::Fixed(agent)));
    Ok(Pairing(ep))
}

impl Drop for Pairing {
    /// The code is gone (used or expired). The controller that just paired still finishes
    /// its first calls on this connection, so close a little later.
    fn drop(&mut self) {
        let ep = self.0.clone();
        rt().spawn(async move {
            tokio::time::sleep(Duration::from_secs(60)).await;
            ep.close().await;
        });
    }
}

/// Accept p2p connections for `agent` until the returned guard is dropped.
pub fn listen(data_dir: &Path, agent: Agent) -> Result<Listening, String> {
    endpoint(data_dir)?;
    lock(&AGENTS).insert(data_dir.into(), agent);
    Ok(Listening(data_dir.into()))
}

pub struct Listening(PathBuf);

impl Drop for Listening {
    fn drop(&mut self) {
        lock(&AGENTS).remove(&self.0);
    }
}

/// Who serves an endpoint's connections: the pairing endpoint has its own handler; a data
/// folder's endpoint serves whatever agent `listen` set there (none: refused).
#[derive(Clone)]
enum Handler {
    Fixed(Agent),
    Dir(PathBuf),
}

async fn accept_loop(ep: Endpoint, handler: Handler) {
    while let Some(incoming) = ep.accept().await {
        let handler = handler.clone();
        tokio::spawn(async move {
            let Ok(conn) = incoming.await else { return };
            let peer = conn.remote_id();
            let agent = match handler {
                Handler::Fixed(a) => Some(a),
                Handler::Dir(d) => lock(&AGENTS).get(&d).cloned(),
            };
            let Some(agent) = agent.filter(|a| (a.allowed)(&peer.to_string())) else {
                conn.close(1u32.into(), b"unauthorized");
                return;
            };
            let who = format!("p2p:{}", peer.fmt_short());
            while let Ok((send, recv)) = conn.accept_bi().await {
                let Ok((ours, theirs)) = tcp_pair() else {
                    break;
                };
                let (serve, who) = (agent.serve.clone(), who.clone());
                std::thread::spawn(move || serve(theirs, who));
                tokio::spawn(pump(ours, send, recv));
            }
        });
    }
}

/// A local socket whose other end is a stream to `peer`'s agent: hand it to `Link::over`.
pub fn dial(data_dir: &Path, peer: &str) -> Result<TcpStream, String> {
    let peer: EndpointId = peer.parse().map_err(|_| "unreachable")?;
    let ep = endpoint(data_dir)?;
    let key: ConnKey = (data_dir.into(), peer);
    let (ours, theirs) = tcp_pair().map_err(|e| e.to_string())?;
    run(async move {
        let cached = lock(&CONNS)
            .get_or_insert_with(HashMap::new)
            .get(&key)
            .filter(|c| c.close_reason().is_none())
            .cloned();
        let conn = match cached {
            Some(c) => c,
            None => {
                let c = tokio::time::timeout(DIAL_TIMEOUT, ep.connect(peer, ALPN))
                    .await
                    .map_err(|_| "unreachable")?
                    .map_err(|_| "unreachable")?;
                lock(&CONNS)
                    .get_or_insert_with(HashMap::new)
                    .insert(key, c.clone());
                c
            }
        };
        let (send, recv) = conn.open_bi().await.map_err(|_| "unreachable")?;
        tokio::spawn(pump(ours, send, recv));
        Ok::<_, &str>(())
    })
    .ok_or("unreachable")??;
    Ok(theirs)
}

/// Two ends of a loopback TCP connection: the sync TLS code keeps working on a
/// `TcpStream`. The accepted end must be the one we connected (no local process raced us).
fn tcp_pair() -> std::io::Result<(TcpStream, TcpStream)> {
    let l = TcpListener::bind("127.0.0.1:0")?;
    let a = TcpStream::connect(l.local_addr()?)?;
    let (b, from) = l.accept()?;
    if from != a.local_addr()? {
        return Err(std::io::Error::other("loopback_race"));
    }
    let _ = a.set_nodelay(true);
    let _ = b.set_nodelay(true);
    Ok((a, b))
}

/// Copy bytes both ways until either side closes.
async fn pump(tcp: TcpStream, mut send: SendStream, mut recv: RecvStream) {
    let _ = tcp.set_nonblocking(true);
    let Ok(tcp) = tokio::net::TcpStream::from_std(tcp) else {
        return;
    };
    let (mut r, mut w) = tcp.into_split();
    let up = async {
        let _ = tokio::io::copy(&mut r, &mut send).await;
        let _ = send.finish();
    };
    let down = async {
        let _ = tokio::io::copy(&mut recv, &mut w).await;
        let _ = w.shutdown().await;
    };
    tokio::join!(up, down);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn id_is_stable_and_valid() {
        let d = tempfile::tempdir().unwrap();
        let a = id(d.path()).unwrap();
        assert_eq!(a, id(d.path()).unwrap());
        assert!(valid_id(&a) && !valid_id("nope"));
    }

    #[test]
    fn pairing_id_follows_the_code_as_typed() {
        let a = pairing_id("ABCD-EFGH-JKMN");
        assert_eq!(a, pairing_id("abcd efgh jkmn"));
        assert_ne!(a, pairing_id("ABCD-EFGH-JKMP"));
        assert!(valid_id(&a));
    }
}
