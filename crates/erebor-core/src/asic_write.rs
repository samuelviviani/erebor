//! ASIC writes the CGMiner API can't do, through each maker's own channel:
//!
//! - **Antminer** (stock Bitmain firmware): the web interface on port 80, HTTP digest
//!   authentication (factory login root/root): reboot, pools, work mode (normal, sleep,
//!   low power) and the locate LED.
//! - **WhatsMiner** (btminer API 2.x on port 4028): a token derived from the admin password
//!   (factory: admin), commands encrypted with AES-256-ECB: reboot, pools, power off/on,
//!   low/normal power and the LED. The API must be enabled in the WhatsMiner tool.
//!
//! Written from the vendors' published interfaces and the open-source pyasic project;
//! the crypto is checked against vectors made with openssl. Not yet verified on real
//! machines: firmware versions differ, and errors say what was refused.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Login {
    pub user: String,
    pub password: String,
}

/// The farm's ASIC logins, one per maker (farms set them once for every machine). Kept in
/// `<data dir>/asic-login.json`, owner-only, never in the device registry or its export.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Logins {
    pub antminer: Option<Login>,
    pub whatsminer: Option<Login>,
}

impl Logins {
    pub fn load(dir: &Path) -> Self {
        std::fs::read(dir.join("asic-login.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, dir: &Path) -> Result<(), String> {
        for l in [&self.antminer, &self.whatsminer].into_iter().flatten() {
            if l.user.len() > 64
                || l.password.len() > 128
                || l.user
                    .chars()
                    .chain(l.password.chars())
                    .any(char::is_control)
            {
                return Err("invalid_asic_login".into());
            }
        }
        let data = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        crate::remote::write_private(&dir.join("asic-login.json"), &data)
    }

    /// Factory login unless the farm set its own.
    pub fn antminer(&self) -> Login {
        self.antminer.clone().unwrap_or(Login {
            user: "root".into(),
            password: "root".into(),
        })
    }

    pub fn whatsminer(&self) -> Login {
        self.whatsminer.clone().unwrap_or(Login {
            user: "admin".into(),
            password: "admin".into(),
        })
    }

    /// What the UI shows: which are set, never the passwords.
    pub fn public(&self) -> Value {
        json!({
            "antminer": self.antminer.as_ref().map(|l| &l.user),
            "whatsminer": self.whatsminer.as_ref().map(|l| &l.user),
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Normal,
    /// Hashing stopped, fans and control board on: wakes in a minute or two.
    Sleep,
    Low,
}

fn md5_hex(s: &str) -> String {
    use md5::{Digest, Md5};
    Md5::digest(s.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

// ---------- Antminer web interface ----------

/// RFC 2617 digest `Authorization` for one request, from the `WWW-Authenticate` challenge.
fn digest(method: &str, uri: &str, login: &Login, challenge: &str, cnonce: &str) -> Option<String> {
    let field = |k: &str| {
        let i = challenge.find(&format!("{k}="))? + k.len() + 1;
        let rest = &challenge[i..];
        Some(match rest.strip_prefix('"') {
            Some(q) => q[..q.find('"')?].to_string(),
            None => rest.split(',').next()?.trim().to_string(),
        })
    };
    let (realm, nonce) = (field("realm")?, field("nonce")?);
    let qop = field("qop").filter(|q| q.split(',').any(|x| x.trim() == "auth"));
    let ha1 = md5_hex(&format!("{}:{realm}:{}", login.user, login.password));
    let ha2 = md5_hex(&format!("{method}:{uri}"));
    let nc = "00000001";
    Some(match qop {
        Some(_) => {
            let r = md5_hex(&format!("{ha1}:{nonce}:{nc}:{cnonce}:auth:{ha2}"));
            format!(
                r#"Digest username="{}", realm="{realm}", nonce="{nonce}", uri="{uri}", qop=auth, nc={nc}, cnonce="{cnonce}", response="{r}""#,
                login.user
            )
        }
        None => {
            let r = md5_hex(&format!("{ha1}:{nonce}:{ha2}"));
            format!(
                r#"Digest username="{}", realm="{realm}", nonce="{nonce}", uri="{uri}", response="{r}""#,
                login.user
            )
        }
    })
}

/// One request to the miner's web interface, with digest auth. JSON replies parsed; an
/// empty or non-JSON reply (reboot) is `null`.
fn web(host: &str, path: &str, body: Option<&Value>, login: &Login) -> Result<Value, String> {
    let url = format!("http://{host}{path}");
    let agent = ureq::AgentBuilder::new().timeout(TIMEOUT).build();
    let method = if body.is_some() { "POST" } else { "GET" };
    // Ok(body) or Err((status, digest challenge)); 0 = no answer.
    let send = |auth: Option<&str>| -> Result<String, (u16, String)> {
        let mut r = agent.request(method, &url);
        if let Some(a) = auth {
            r = r.set("Authorization", a);
        }
        let res = match body {
            Some(b) => r.send_json(b.clone()),
            None => r.call(),
        };
        match res {
            Ok(r) => Ok(r.into_string().unwrap_or_default()),
            Err(ureq::Error::Status(c, r)) => Err((
                c,
                r.header("WWW-Authenticate").unwrap_or_default().to_string(),
            )),
            Err(_) => Err((0, String::new())),
        }
    };
    let res = match send(None) {
        Err((401, ch)) => {
            let cnonce = format!("{:016x}", rand::random::<u64>());
            let auth = digest(method, path, login, &ch, &cnonce).ok_or("asic_web_unsupported")?;
            send(Some(&auth))
        }
        r => r,
    };
    match res {
        Ok(text) => Ok(serde_json::from_str(&text).unwrap_or(Value::Null)),
        Err((401, _)) => Err("asic_login_failed".into()),
        Err((404, _)) => Err("asic_web_unsupported".into()),
        Err((0, _)) => Err("asic_web_unreachable".into()),
        Err((c, _)) => Err(format!("asic_web_error:{c}")),
    }
}

/// The configuration `set_miner_conf.cgi` takes, from what `get_miner_conf.cgi` returned,
/// with the work mode and/or the pools changed (three pool slots, empty ones blank).
pub fn antminer_conf(
    current: &Value,
    mode: Option<Mode>,
    pools: Option<&[(String, String, String)]>,
) -> Value {
    let s = |k: &str, d: &str| current[k].as_str().unwrap_or(d).to_string();
    let cur_pools: Vec<(String, String, String)> = current["pools"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            let f = |k: &str| p[k].as_str().unwrap_or_default().to_string();
            (f("url"), f("user"), f("pass"))
        })
        .collect();
    let mut list: Vec<(String, String, String)> = pools.map(<[_]>::to_vec).unwrap_or(cur_pools);
    list.resize(3, Default::default());
    json!({
        "bitmain-fan-ctrl": current["bitmain-fan-ctrl"].as_bool().unwrap_or(false),
        "bitmain-fan-pwm": s("bitmain-fan-pwm", "100"),
        "freq-level": s("bitmain-freq-level", "100"),
        "miner-mode": match mode {
            Some(Mode::Normal) => "0".to_string(),
            Some(Mode::Sleep) => "1".to_string(),
            Some(Mode::Low) => "3".to_string(),
            None => s("bitmain-work-mode", "0"),
        },
        "pools": list.iter().take(3).map(|(url, user, pass)| json!({"url": url, "user": user, "pass": pass})).collect::<Vec<_>>(),
    })
}

fn antminer_set(
    host: &str,
    login: &Login,
    mode: Option<Mode>,
    pools: Option<&[(String, String, String)]>,
) -> Result<Value, String> {
    let current = web(host, "/cgi-bin/get_miner_conf.cgi", None, login)?;
    if !current.is_object() {
        return Err("asic_web_unsupported".into());
    }
    web(
        host,
        "/cgi-bin/set_miner_conf.cgi",
        Some(&antminer_conf(&current, mode, pools)),
        login,
    )?;
    Ok(json!({"state": "accepted"}))
}

pub fn antminer_reboot(host: &str, login: &Login) -> Result<Value, String> {
    web(host, "/cgi-bin/reboot.cgi", None, login)?;
    Ok(json!({"state": "accepted"}))
}

pub fn antminer_mode(host: &str, mode: Mode, login: &Login) -> Result<Value, String> {
    antminer_set(host, login, Some(mode), None)
}

/// The new pool first, the previous ones after it as fallbacks.
pub fn antminer_pool(
    host: &str,
    url: &str,
    user: &str,
    pass: &str,
    login: &Login,
) -> Result<Value, String> {
    let current = web(host, "/cgi-bin/get_miner_conf.cgi", None, login)?;
    let mut pools = vec![(url.to_string(), user.to_string(), pass.to_string())];
    for p in current["pools"].as_array().into_iter().flatten() {
        let f = |k: &str| p[k].as_str().unwrap_or_default().to_string();
        if !f("url").is_empty() && !(f("url") == url && f("user") == user) {
            pools.push((f("url"), f("user"), f("pass")));
        }
    }
    web(
        host,
        "/cgi-bin/set_miner_conf.cgi",
        Some(&antminer_conf(&current, None, Some(&pools))),
        login,
    )?;
    Ok(json!({"state": "accepted"}))
}

pub fn antminer_locate(host: &str, on: bool, login: &Login) -> Result<Value, String> {
    web(
        host,
        "/cgi-bin/blink.cgi",
        Some(&json!({"blink": on})),
        login,
    )?;
    Ok(json!({"state": "completed"}))
}

// ---------- WhatsMiner API 2.x ----------

/// FreeBSD MD5 crypt (`$1$salt$hash`), which btminer uses to derive its token.
pub fn md5crypt(password: &str, salt: &str) -> String {
    use md5::{Digest, Md5};
    let (pw, salt) = (password.as_bytes(), &salt.as_bytes()[..salt.len().min(8)]);
    let alt = {
        let mut h = Md5::new();
        h.update(pw);
        h.update(salt);
        h.update(pw);
        h.finalize()
    };
    let mut h = Md5::new();
    h.update(pw);
    h.update(b"$1$");
    h.update(salt);
    let mut n = pw.len();
    while n > 0 {
        h.update(&alt[..n.min(16)]);
        n = n.saturating_sub(16);
    }
    let mut i = pw.len();
    while i > 0 {
        h.update(if i & 1 == 1 { &[0u8][..] } else { &pw[..1] });
        i >>= 1;
    }
    let mut fin = h.finalize();
    for r in 0..1000 {
        let mut h = Md5::new();
        if r & 1 == 1 {
            h.update(pw);
        } else {
            h.update(fin);
        }
        if r % 3 != 0 {
            h.update(salt);
        }
        if r % 7 != 0 {
            h.update(pw);
        }
        if r & 1 == 1 {
            h.update(fin);
        } else {
            h.update(pw);
        }
        fin = h.finalize();
    }
    const B64: &[u8] = b"./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    let mut out = String::new();
    let mut put = |v: u32, n: usize| {
        let mut v = v;
        for _ in 0..n {
            out.push(B64[(v & 0x3f) as usize] as char);
            v >>= 6;
        }
    };
    let f = |i: usize| fin[i] as u32;
    for (a, b, c) in [(0, 6, 12), (1, 7, 13), (2, 8, 14), (3, 9, 15), (4, 10, 5)] {
        put((f(a) << 16) | (f(b) << 8) | f(c), 4);
    }
    put(f(11), 2);
    format!("$1${}${out}", String::from_utf8_lossy(salt))
}

/// The hash part of an MD5 crypt string.
fn crypt_part(password: &str, salt: &str) -> String {
    md5crypt(password, salt)
        .rsplit('$')
        .next()
        .unwrap_or_default()
        .to_string()
}

fn aes_key(key: &str) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    Sha256::digest(key.as_bytes()).into()
}

/// `plain` zero-padded to 16 bytes, AES-256-ECB, base64: btminer's `data` field.
pub fn wm_encrypt(key: &str, plain: &str) -> String {
    use aes::cipher::{BlockEncrypt, KeyInit};
    use base64::Engine;
    let c = aes::Aes256::new(&aes_key(key).into());
    let mut b = plain.as_bytes().to_vec();
    b.resize(b.len().div_ceil(16) * 16, 0);
    for chunk in b.chunks_mut(16) {
        c.encrypt_block(chunk.into());
    }
    base64::engine::general_purpose::STANDARD.encode(b)
}

pub fn wm_decrypt(key: &str, data: &str) -> Result<String, String> {
    use aes::cipher::{BlockDecrypt, KeyInit};
    use base64::Engine;
    let mut b = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|_| "bad_response")?;
    if b.len() % 16 != 0 {
        return Err("bad_response".into());
    }
    let c = aes::Aes256::new(&aes_key(key).into());
    for chunk in b.chunks_mut(16) {
        c.decrypt_block(chunk.into());
    }
    while b.last() == Some(&0) {
        b.pop();
    }
    String::from_utf8(b).map_err(|_| "bad_response".into())
}

/// Token key and signature from `get_token`'s reply and the admin password.
pub fn wm_token(password: &str, msg: &Value) -> Option<(String, String)> {
    let (salt, newsalt, time) = (
        msg["salt"].as_str()?,
        msg["newsalt"].as_str()?,
        msg["time"].as_str()?,
    );
    let key = crypt_part(password, salt);
    let sign = crypt_part(&format!("{key}{time}"), newsalt);
    Some((key, sign))
}

fn wm_send(host: &str, port: u16, req: &Value) -> Result<Value, String> {
    let addr = format!("{host}:{port}")
        .parse::<std::net::SocketAddr>()
        .map_err(|_| "bad_address")?;
    let mut s = TcpStream::connect_timeout(&addr, TIMEOUT).map_err(|_| "asic_unreachable")?;
    s.set_read_timeout(Some(TIMEOUT)).ok();
    s.write_all(req.to_string().as_bytes())
        .map_err(|e| e.to_string())?;
    let mut buf = vec![];
    let _ = s.take(1 << 20).read_to_end(&mut buf);
    crate::asic::parse_reply(&buf)
}

/// One btminer write command (`reboot`, `update_pools`, `power_off`, …) with its params.
pub fn whatsminer(
    host: &str,
    port: u16,
    login: &Login,
    cmd: &str,
    params: Value,
) -> Result<Value, String> {
    let t = wm_send(host, port, &json!({"cmd": "get_token"}))?;
    let msg = &t["Msg"];
    if msg.is_string() || t["STATUS"] == "E" {
        // "over max connect", "api disabled"…
        return Err("whatsminer_api_disabled".into());
    }
    let (key, sign) = wm_token(&login.password, msg).ok_or("bad_response")?;
    let mut c = json!({"cmd": cmd, "token": sign});
    if let (Some(m), Some(p)) = (c.as_object_mut(), params.as_object()) {
        m.extend(p.clone());
    }
    let r = wm_send(
        host,
        port,
        &json!({"enc": 1, "data": wm_encrypt(&key, &c.to_string())}),
    )?;
    let r = match r["enc"].as_str() {
        Some(e) => {
            serde_json::from_str::<Value>(&wm_decrypt(&key, e)?).map_err(|_| "bad_response")?
        }
        None => r,
    };
    match (r["STATUS"].as_str(), r["Code"].as_i64()) {
        (Some("S"), _) => Ok(json!({"state": "accepted"})),
        (_, Some(23 | 45 | 132 | 135 | 136)) => Err("asic_login_failed".into()),
        _ => Err(format!(
            "asic_refused:{}",
            r["Msg"].as_str().unwrap_or("error")
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5crypt_matches_openssl() {
        // `openssl passwd -1 -salt <salt> <password>`
        assert_eq!(
            md5crypt("password", "saltsalt"),
            "$1$saltsalt$qjXMvbEw8oaL.CzflDtaK/"
        );
        assert_eq!(
            md5crypt("admin", "BQ5hoXV9"),
            "$1$BQ5hoXV9$RxmaDUO33TS7O26yeMHZ81"
        );
    }

    #[test]
    fn whatsminer_token_and_encryption_match_openssl() {
        let msg = json!({"salt": "BQ5hoXV9", "newsalt": "lkxLs8zV", "time": "1700000000"});
        let (key, sign) = wm_token("admin", &msg).unwrap();
        assert_eq!(key, "RxmaDUO33TS7O26yeMHZ81");
        assert_eq!(sign, "4P51W87phz8x80Vq3/LFx1");
        // `openssl enc -aes-256-ecb -K sha256(key) -nopad` of the zero-padded JSON.
        let plain = r#"{"cmd":"reboot","token":"4P51W87phz8x80Vq3/LFx1"}"#;
        let enc = wm_encrypt(&key, plain);
        assert_eq!(
            enc,
            "eueoy6m7l/fNCJ0Xjzk3qtBEkdD+vsIWR2E/XLkk0mU2bUIV4qwJUfKSkgEoY1N6AHplq5zYpvUof8m24K84GA=="
        );
        assert_eq!(wm_decrypt(&key, &enc).unwrap(), plain);
        assert_eq!(json!({"cmd": "reboot", "token": sign}).to_string(), plain);
    }

    #[test]
    fn digest_matches_rfc_2617() {
        let login = Login {
            user: "Mufasa".into(),
            password: "Circle Of Life".into(),
        };
        let ch = r#"Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41""#;
        let a = digest("GET", "/dir/index.html", &login, ch, "0a4f113b").unwrap();
        assert!(
            a.contains(r#"response="6629fae49393a05397450978507c4ef1""#),
            "{a}"
        );
        assert!(digest("GET", "/", &login, "Basic realm=x", "c").is_none());
    }

    #[test]
    fn antminer_config_keeps_what_it_doesnt_change() {
        let cur = json!({
            "pools": [{"url": "stratum+tcp://a:3333", "user": "w.1", "pass": "x"}],
            "bitmain-fan-ctrl": true, "bitmain-fan-pwm": "80", "bitmain-freq-level": "100",
            "bitmain-work-mode": "0"
        });
        let c = antminer_conf(&cur, Some(Mode::Sleep), None);
        assert_eq!(c["miner-mode"], "1");
        assert_eq!(c["bitmain-fan-pwm"], "80");
        assert_eq!(c["bitmain-fan-ctrl"], true);
        assert_eq!(c["pools"][0]["user"], "w.1");
        assert_eq!(c["pools"].as_array().unwrap().len(), 3);
        assert_eq!(
            antminer_conf(&cur, Some(Mode::Low), None)["miner-mode"],
            "3"
        );
        let p = [(
            "stratum+tcp://b:1".to_string(),
            "u.2".to_string(),
            "x".to_string(),
        )];
        let c = antminer_conf(&cur, None, Some(&p));
        assert_eq!(
            (c["miner-mode"].as_str(), c["pools"][0]["url"].as_str()),
            (Some("0"), Some("stratum+tcp://b:1"))
        );
    }
}
