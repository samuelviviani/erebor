//! Payout identifiers: Monero addresses (syntax, Monero base58, Keccak checksum,
//! network), Bitcoin mainnet addresses (bech32/bech32m or base58check) and Kryptex
//! account IDs (`krx…`, earnings credited to the Kryptex account).
//! Only public payout identifiers are handled.

use serde::Serialize;
use tiny_keccak::{Hasher, Keccak};

const ALPHABET: &[u8] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/// Encoded length (chars) for a block of N bytes, N = index.
const ENCODED_BLOCK_SIZES: [usize; 9] = [0, 2, 3, 5, 6, 7, 9, 10, 11];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Network {
    Mainnet,
    Testnet,
    Stagenet,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AddressKind {
    Standard,
    Integrated,
    Subaddress,
    /// Kryptex "Mining Username" (account mining, paid out by Kryptex).
    Kryptex,
    /// Bitcoin mainnet address (paid out in BTC by a converting pool).
    Bitcoin,
    /// `TICKER:address` for another coin unMineable pays out in (see `UNMINEABLE_PAYOUTS`).
    Converted,
}

/// Coins unMineable can pay the main payout in besides BTC, in unMineable's own
/// `TICKER:address` syntax. Chosen for low payout thresholds (api.unminable.com/v4/coin,
/// 2026-11-25: LTC 0.00075 LTC, DOGE 30, USDT 1.5 on TRC20, its default chain; BTC
/// needs 0.00075 BTC). Monero is left out: an XMR address already means "Monero pool".
pub const UNMINEABLE_PAYOUTS: &[&str] = &["LTC", "DOGE", "USDT"];

/// `TICKER:address` with a ticker of `UNMINEABLE_PAYOUTS`, checked against unMineable's
/// published address patterns.
fn validate_converted(input: &str) -> Option<Result<(), WalletError>> {
    let (ticker, addr) = input.split_once(':')?;
    let ticker = UNMINEABLE_PAYOUTS
        .iter()
        .find(|t| t.eq_ignore_ascii_case(ticker))?;
    let b58 = |t: &str| t.bytes().all(|b| ALPHABET.contains(&b));
    let alnum = |t: &str| t.bytes().all(|b| b.is_ascii_alphanumeric());
    let ok = match *ticker {
        // ^(L|M|3)[A-Za-z0-9]{33}$|^(ltc1)[0-9A-Za-z]{39}$
        "LTC" => {
            (addr.len() == 34 && matches!(addr.as_bytes()[0], b'L' | b'M' | b'3') && alnum(addr))
                || (addr.len() == 43 && addr.starts_with("ltc1") && alnum(addr))
        }
        // ^(D|A|9)[base58]{33,34}$
        "DOGE" => {
            (34..=35).contains(&addr.len())
                && matches!(addr.as_bytes()[0], b'D' | b'A' | b'9')
                && b58(addr)
        }
        // TRC20: ^T[base58]{33}$
        _ => addr.len() == 34 && addr.starts_with('T') && b58(addr),
    };
    Some(if ok {
        Ok(())
    } else {
        Err(WalletError::UnknownPrefix)
    })
}

/// Paid through unMineable (BTC or a converted coin): the payout reaches every coin
/// unMineable mines.
pub fn via_unmineable(kind: Option<AddressKind>) -> bool {
    matches!(kind, Some(AddressKind::Bitcoin | AddressKind::Converted))
}

/// Why the payout cannot reach `coin`, if so: the one rule the engine (start, automatic
/// choice, coin list) and `AppConfig::validate` share. `own` is a wallet of that coin
/// set by the user, `main` the main payout; demo mode mines without a wallet.
/// Kryptex mines every coin to a Kryptex ID; unMineable converts what it mines into the
/// BTC (or LTC/DOGE/USDT) payout; any other address is a Monero wallet for XMR only.
pub fn payout_blocker(
    coin: &crate::coins::Coin,
    main: &str,
    own: bool,
    demo: bool,
) -> Option<&'static str> {
    if own {
        return None;
    }
    if !coin.on_main_payout() {
        return Some("own_wallet_required");
    }
    if main.is_empty() && !demo {
        return Some("wallet_missing");
    }
    let payout = payout_kind(main);
    let unmineable = via_unmineable(payout);
    if coin.own_endpoint() && payout != Some(AddressKind::Kryptex) && !unmineable {
        return Some("kryptex_or_btc_required");
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AddressInfo {
    pub network: Network,
    pub kind: AddressKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum WalletError {
    Empty,
    InvalidCharacters,
    InvalidLength,
    InvalidEncoding,
    UnknownPrefix,
    BadChecksum,
    WrongNetwork {
        network: Network,
    },
    /// Main payout: only a Kryptex ID or a Bitcoin address (other coins: per-coin wallets).
    KryptexOnly,
}

fn decode_block(block: &[u8], out_size: usize) -> Option<Vec<u8>> {
    let mut num: u128 = 0;
    for &c in block {
        let digit = ALPHABET.iter().position(|&a| a == c)? as u128;
        num = num.checked_mul(58)?.checked_add(digit)?;
    }
    if out_size < 8 && num >= 1u128 << (8 * out_size) {
        return None;
    }
    if num > u64::MAX as u128 {
        return None;
    }
    let bytes = (num as u64).to_be_bytes();
    Some(bytes[8 - out_size..].to_vec())
}

/// Monero-flavoured base58 (8-byte blocks -> 11 chars).
fn base58_decode(s: &str) -> Option<Vec<u8>> {
    let raw = s.as_bytes();
    let full = raw.len() / 11;
    let rem = raw.len() % 11;
    let last_size = ENCODED_BLOCK_SIZES.iter().position(|&n| n == rem)?;
    let mut out = Vec::with_capacity(full * 8 + last_size);
    for i in 0..full {
        out.extend(decode_block(&raw[i * 11..i * 11 + 11], 8)?);
    }
    if rem > 0 {
        out.extend(decode_block(&raw[full * 11..], last_size)?);
    }
    Some(out)
}

fn keccak256(data: &[u8]) -> [u8; 32] {
    let mut k = Keccak::v256();
    k.update(data);
    let mut out = [0u8; 32];
    k.finalize(&mut out);
    out
}

fn prefix_info(prefix: u8) -> Option<(Network, AddressKind)> {
    use AddressKind::*;
    use Network::*;
    Some(match prefix {
        18 => (Mainnet, Standard),
        19 => (Mainnet, Integrated),
        42 => (Mainnet, Subaddress),
        53 => (Testnet, Standard),
        54 => (Testnet, Integrated),
        63 => (Testnet, Subaddress),
        24 => (Stagenet, Standard),
        25 => (Stagenet, Integrated),
        36 => (Stagenet, Subaddress),
        _ => return None,
    })
}

/// Parse any Monero address (any network).
fn parse_monero_address(input: &str) -> Result<AddressInfo, WalletError> {
    let s = input.trim();
    if s.is_empty() {
        return Err(WalletError::Empty);
    }
    if !s.bytes().all(|b| ALPHABET.contains(&b)) {
        return Err(WalletError::InvalidCharacters);
    }
    if s.len() != 95 && s.len() != 106 {
        return Err(WalletError::InvalidLength);
    }
    let data = base58_decode(s).ok_or(WalletError::InvalidEncoding)?;
    let (network, kind) = prefix_info(data[0]).ok_or(WalletError::UnknownPrefix)?;
    let expected_len = match kind {
        AddressKind::Integrated => 1 + 64 + 8 + 4,
        _ => 1 + 64 + 4,
    };
    if data.len() != expected_len {
        return Err(WalletError::InvalidLength);
    }
    let (body, checksum) = data.split_at(data.len() - 4);
    if keccak256(body)[..4] != *checksum {
        return Err(WalletError::BadChecksum);
    }
    Ok(AddressInfo { network, kind })
}

/// Kryptex Mining Username: `krx` + Latin letters/digits (case-insensitive).
pub fn is_kryptex_id(input: &str) -> bool {
    let s = input.trim();
    s.len() >= 6
        && s.len() <= 32
        && s[..3].eq_ignore_ascii_case("krx")
        && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// Main payout a user may enter: a Kryptex ID or a Bitcoin address (unMineable). Coins
/// paid in themselves go through per-coin wallets instead.
pub fn validate_user_payout(input: &str) -> Result<AddressInfo, WalletError> {
    if input.trim().is_empty() {
        return Err(WalletError::Empty);
    }
    match validate_payout(input) {
        Ok(i)
            if matches!(
                i.kind,
                AddressKind::Kryptex | AddressKind::Bitcoin | AddressKind::Converted
            ) =>
        {
            Ok(i)
        }
        _ => Err(WalletError::KryptexOnly),
    }
}

/// Validate what the user mines to: a Kryptex ID, a Bitcoin or a Monero mainnet address.
pub fn validate_payout(input: &str) -> Result<AddressInfo, WalletError> {
    if is_kryptex_id(input) {
        return Ok(AddressInfo {
            network: Network::Mainnet,
            kind: AddressKind::Kryptex,
        });
    }
    let s = input.trim();
    if let Some(r) = validate_converted(s) {
        return r.map(|_| AddressInfo {
            network: Network::Mainnet,
            kind: AddressKind::Converted,
        });
    }
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("bc1")
        || lower.starts_with("tb1")
        || s.starts_with('1')
        || s.starts_with('3')
    {
        return validate_bitcoin_address(s).map(|_| AddressInfo {
            network: Network::Mainnet,
            kind: AddressKind::Bitcoin,
        });
    }
    validate_mainnet_address(input)
}

/// Own wallet address for a specific coin (mined on Kryptex as `address/worker`).
/// Formats from unMineable's published patterns (api.unminable.com/v4/coin/<TICKER>);
/// Monero gets the full checksum check.
pub fn validate_coin_address(coin: &str, input: &str) -> Result<(), WalletError> {
    let s = input.trim();
    if s.is_empty() {
        return Err(WalletError::Empty);
    }
    if s.contains(char::is_whitespace) {
        return Err(WalletError::UnknownPrefix);
    }
    let ok = match coin {
        "XMR" => return validate_mainnet_address(s).map(|_| ()),
        // Same formats and prefixes as Bitcoin's: only the user knows which wallet it is.
        "QUBITCOIN" => return validate_bitcoin_address(s).map(|_| ()),
        // The pool takes a mistyped one without a word: the checksum is checked here.
        "DCR" => return validate_decred(s),
        "PRL" => {
            s.len() == 63
                && s.starts_with("prl1p")
                && s[5..]
                    .bytes()
                    .all(|b| b"023456789acdefghjklmnpqrstuvwxyz".contains(&b))
        }
        // Kryptex's guide: "qz…", an SS58 (base58) address.
        "QUANTUS" => {
            (40..=64).contains(&s.len())
                && s.starts_with("qz")
                && s.bytes().all(|b| ALPHABET.contains(&b))
        }
        // `cfx:…` (base32), or the older hex form of a user address (0x1…).
        "CFX" => {
            let low = s.to_ascii_lowercase();
            match low.strip_prefix("cfx:") {
                Some(a) => {
                    a.len() >= 42
                        && a.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b".:".contains(&b))
                }
                None => {
                    low.len() == 42
                        && low.starts_with("0x1")
                        && low[2..].bytes().all(|b| b.is_ascii_hexdigit())
                }
            }
        }
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err(WalletError::UnknownPrefix)
    }
}

/// What one pasted string is: the main payout (`payout` set, `wallet` normalised, e.g.
/// `LTC:` added to a bare Litecoin address) or a wallet for the coins it fits (`coins`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Recognised {
    pub wallet: String,
    pub payout: Option<AddressKind>,
    pub coins: Vec<&'static str>,
}

/// One field for every destination: the user pastes, the app works out where it goes.
pub fn recognise(input: &str) -> Result<Recognised, WalletError> {
    let s = input.trim();
    let payout = |wallet: String, kind| Recognised {
        wallet,
        payout: Some(kind),
        coins: Vec::new(),
    };
    match validate_user_payout(s) {
        Ok(i) => return Ok(payout(s.to_string(), i.kind)),
        Err(WalletError::Empty) => return Err(WalletError::Empty),
        Err(_) => {}
    }
    // A bare LTC/DOGE/USDT address: paid out by unMineable in that coin. Bitcoin went
    // first, so a "3…" address stays Bitcoin.
    if let Some(w) = UNMINEABLE_PAYOUTS
        .iter()
        .map(|t| format!("{t}:{s}"))
        // A Decred address passes for a Dogecoin one, whose checksum is not verified.
        .find(|w| validate_decred(s).is_err() && validate_converted(w) == Some(Ok(())))
    {
        return Ok(payout(w, AddressKind::Converted));
    }
    // Clearly meant as a Kryptex ID or a Bitcoin address: say what is wrong with it.
    let lower = s.to_ascii_lowercase();
    if lower.starts_with("krx") || lower.starts_with("bc1") {
        return validate_user_payout(s).map(|i| payout(s.to_string(), i.kind));
    }
    let coins: Vec<&'static str> = crate::coins::COINS
        .iter()
        .filter(|c| validate_coin_address(c.id, s).is_ok())
        .map(|c| c.id)
        .collect();
    if coins.is_empty() {
        return Err(WalletError::UnknownPrefix);
    }
    Ok(Recognised {
        wallet: s.to_string(),
        payout: None,
        coins,
    })
}

/// What kind of payout a (validated) wallet string is.
pub fn payout_kind(input: &str) -> Option<AddressKind> {
    validate_payout(input).ok().map(|i| i.kind)
}

// ---------- Decred ----------

/// Mainnet address (`Ds…`, `Dc…`): base58 of 2 + 20 bytes and 4 of a double BLAKE-256.
fn validate_decred(s: &str) -> Result<(), WalletError> {
    let mut raw = [0u8; 26];
    for c in s.bytes() {
        let mut carry = ALPHABET
            .iter()
            .position(|a| *a == c)
            .ok_or(WalletError::InvalidCharacters)?;
        for b in raw.iter_mut().rev() {
            carry += *b as usize * 58;
            *b = carry as u8;
            carry >>= 8;
        }
        if carry != 0 {
            return Err(WalletError::InvalidLength);
        }
    }
    if !matches!(raw[..2], [0x07, 0x3f] | [0x07, 0x1a]) {
        return Err(WalletError::UnknownPrefix);
    }
    if blake256(&blake256(&raw[..22]))[..4] != raw[22..] {
        return Err(WalletError::BadChecksum);
    }
    Ok(())
}

/// BLAKE-256 (the SHA-3 finalist, not BLAKE2 or 3) of at most 55 bytes: one block.
fn blake256(msg: &[u8]) -> [u8; 32] {
    const IV: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    const C: [u32; 16] = [
        0x243f6a88, 0x85a308d3, 0x13198a2e, 0x03707344, 0xa4093822, 0x299f31d0, 0x082efa98,
        0xec4e6c89, 0x452821e6, 0x38d01377, 0xbe5466cf, 0x34e90c6c, 0xc0ac29b7, 0xc97c50dd,
        0x3f84d5b5, 0xb5470917,
    ];
    const SIGMA: [[usize; 16]; 10] = [
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
        [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
        [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
        [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
        [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
        [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
        [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
        [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
        [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
    ];
    const MIX: [[usize; 4]; 8] = [
        [0, 4, 8, 12],
        [1, 5, 9, 13],
        [2, 6, 10, 14],
        [3, 7, 11, 15],
        [0, 5, 10, 15],
        [1, 6, 11, 12],
        [2, 7, 8, 13],
        [3, 4, 9, 14],
    ];
    assert!(msg.len() <= 55);
    let bits = msg.len() as u32 * 8;
    let mut block = [0u8; 64];
    block[..msg.len()].copy_from_slice(msg);
    block[msg.len()] = 0x80;
    block[55] |= 1;
    block[60..].copy_from_slice(&bits.to_be_bytes());
    let m: [u32; 16] =
        std::array::from_fn(|i| u32::from_be_bytes(block[i * 4..][..4].try_into().unwrap()));
    let mut v = [0u32; 16];
    v[..8].copy_from_slice(&IV);
    v[8..].copy_from_slice(&C[..8]);
    v[12] ^= bits;
    v[13] ^= bits;
    for round in 0..14 {
        let s = &SIGMA[round % 10];
        for (i, [a, b, c, d]) in MIX.into_iter().enumerate() {
            let (x, y) = (s[i * 2], s[i * 2 + 1]);
            for (k, r1, r2) in [(m[x] ^ C[y], 16, 12), (m[y] ^ C[x], 8, 7)] {
                v[a] = v[a].wrapping_add(v[b]).wrapping_add(k);
                v[d] = (v[d] ^ v[a]).rotate_right(r1);
                v[c] = v[c].wrapping_add(v[d]);
                v[b] = (v[b] ^ v[c]).rotate_right(r2);
            }
        }
    }
    let mut out = [0u8; 32];
    for i in 0..8 {
        out[i * 4..][..4].copy_from_slice(&(IV[i] ^ v[i] ^ v[i + 8]).to_be_bytes());
    }
    out
}

// ---------- Bitcoin ----------

fn bech32_polymod(values: &[u8]) -> u32 {
    const GEN: [u32; 5] = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let mut chk: u32 = 1;
    for v in values {
        let b = chk >> 25;
        chk = ((chk & 0x1ffffff) << 5) ^ *v as u32;
        for (i, g) in GEN.iter().enumerate() {
            if (b >> i) & 1 == 1 {
                chk ^= g;
            }
        }
    }
    chk
}

/// Segwit address (BIP173 bech32 for v0, BIP350 bech32m for v1+), mainnet only.
fn validate_segwit(s: &str) -> Result<(), WalletError> {
    const CHARSET: &[u8] = b"qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    if s.chars().any(|c| c.is_ascii_lowercase()) && s.chars().any(|c| c.is_ascii_uppercase()) {
        return Err(WalletError::InvalidCharacters);
    }
    let s = s.to_ascii_lowercase();
    let (hrp, data) = s.rsplit_once('1').ok_or(WalletError::InvalidEncoding)?;
    if hrp != "bc" {
        return Err(WalletError::WrongNetwork {
            network: Network::Testnet,
        });
    }
    if !(14..=74).contains(&s.len()) || data.len() < 7 {
        return Err(WalletError::InvalidLength);
    }
    let values: Vec<u8> = data
        .bytes()
        .map(|c| CHARSET.iter().position(|x| *x == c).map(|p| p as u8))
        .collect::<Option<_>>()
        .ok_or(WalletError::InvalidCharacters)?;
    let mut expanded: Vec<u8> = hrp.bytes().map(|b| b >> 5).collect();
    expanded.push(0);
    expanded.extend(hrp.bytes().map(|b| b & 31));
    expanded.extend(&values);
    let version = values[0];
    let constant = match bech32_polymod(&expanded) {
        1 => 1,
        0x2bc830a3 => 0x2bc830a3,
        _ => return Err(WalletError::BadChecksum),
    };
    // v0 must use bech32, v1+ bech32m.
    if (version == 0) != (constant == 1) || version > 16 {
        return Err(WalletError::BadChecksum);
    }
    // Witness program: convert 5-bit groups (without version and checksum) to bytes.
    let (mut acc, mut bits, mut prog) = (0u32, 0u32, Vec::new());
    for v in &values[1..values.len() - 6] {
        acc = (acc << 5) | *v as u32;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            prog.push((acc >> bits) as u8);
        }
    }
    if bits >= 5 || (acc & ((1 << bits) - 1)) != 0 {
        return Err(WalletError::InvalidEncoding);
    }
    let ok = match version {
        0 => prog.len() == 20 || prog.len() == 32,
        _ => (2..=40).contains(&prog.len()),
    };
    if ok {
        Ok(())
    } else {
        Err(WalletError::InvalidLength)
    }
}

/// Standard (big-integer) base58 decode, as used by Bitcoin.
fn base58_decode_btc(s: &str) -> Option<Vec<u8>> {
    let mut out: Vec<u8> = Vec::new();
    for c in s.bytes() {
        let mut carry = ALPHABET.iter().position(|x| *x == c)? as u32;
        for b in out.iter_mut().rev() {
            carry += (*b as u32) * 58;
            *b = (carry & 0xff) as u8;
            carry >>= 8;
        }
        while carry > 0 {
            out.insert(0, (carry & 0xff) as u8);
            carry >>= 8;
        }
    }
    let zeros = s.bytes().take_while(|c| *c == b'1').count();
    let mut v = vec![0u8; zeros];
    v.extend(out);
    Some(v)
}

/// Bitcoin mainnet address: bech32/bech32m (`bc1…`) or base58check P2PKH/P2SH (`1…`/`3…`).
pub fn validate_bitcoin_address(input: &str) -> Result<(), WalletError> {
    use sha2::{Digest, Sha256};
    let s = input.trim();
    if s.is_empty() {
        return Err(WalletError::Empty);
    }
    if s.to_ascii_lowercase().starts_with("bc1") || s.to_ascii_lowercase().starts_with("tb1") {
        return validate_segwit(s);
    }
    if !s.bytes().all(|b| ALPHABET.contains(&b)) {
        return Err(WalletError::InvalidCharacters);
    }
    if !(26..=35).contains(&s.len()) {
        return Err(WalletError::InvalidLength);
    }
    let data = base58_decode_btc(s).ok_or(WalletError::InvalidEncoding)?;
    if data.len() != 25 {
        return Err(WalletError::InvalidLength);
    }
    let (body, checksum) = data.split_at(21);
    if Sha256::digest(Sha256::digest(body))[..4] != *checksum {
        return Err(WalletError::BadChecksum);
    }
    match body[0] {
        0x00 | 0x05 => Ok(()),
        _ => Err(WalletError::WrongNetwork {
            network: Network::Testnet,
        }),
    }
}

/// Validate an address for mining on Monero mainnet.
pub fn validate_mainnet_address(input: &str) -> Result<AddressInfo, WalletError> {
    let info = parse_monero_address(input)?;
    if info.network != Network::Mainnet {
        return Err(WalletError::WrongNetwork {
            network: info.network,
        });
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Public donation address published in the XMRig README. Used only as a
    // validation test vector, never as a mining destination.
    const XMRIG_DONATION: &str = "48edfHu7V9Z84YzzMa6fUueoELZ9ZRXq9VetWzYGzKt52XU5xvqgzYnDK9URnRoJMk1j8nLwEVsaSWJ4fhdUyZijBGUicoD";

    #[test]
    fn accepts_valid_mainnet_standard_address() {
        let info = validate_mainnet_address(XMRIG_DONATION).unwrap();
        assert_eq!(info.kind, AddressKind::Standard);
    }

    #[test]
    fn trims_whitespace() {
        assert!(validate_mainnet_address(&format!("  {XMRIG_DONATION}\n")).is_ok());
    }

    #[test]
    fn rejects_bad_checksum() {
        let mut s = XMRIG_DONATION.to_string();
        // Change the last char to another valid base58 char.
        let last = s.pop().unwrap();
        s.push(if last == 'D' { 'E' } else { 'D' });
        assert!(matches!(
            validate_mainnet_address(&s),
            Err(WalletError::BadChecksum) | Err(WalletError::InvalidEncoding)
        ));
    }

    #[test]
    fn rejects_garbage() {
        assert_eq!(validate_mainnet_address(""), Err(WalletError::Empty));
        assert_eq!(
            validate_mainnet_address("0OIl"),
            Err(WalletError::InvalidCharacters)
        );
        assert_eq!(
            validate_mainnet_address("48edf"),
            Err(WalletError::InvalidLength)
        );
    }

    #[test]
    fn rejects_non_addresses() {
        assert!(validate_mainnet_address("not an address").is_err());
        assert!(validate_mainnet_address(&"a".repeat(64)).is_err());
        assert!(validate_user_payout("not an address").is_err());
    }

    #[test]
    fn base58_block_roundtrip_sizes() {
        // "11" decodes to a single zero byte (2 chars -> 1 byte).
        assert_eq!(base58_decode("11"), Some(vec![0]));
        // Invalid trailing length (1 char) is rejected.
        assert_eq!(base58_decode("1"), None);
    }

    #[test]
    fn converted_payouts() {
        let ok = [
            "LTC:LQ3B36Yv2rBTxdgAdYpU2UcEZsaNwXeATk",
            "LTC:ltc1qg42tkwuuxefutzxezdkdel39gfstuap288mfea",
            "DOGE:DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L",
            "usdt:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
        ];
        for w in ok {
            assert_eq!(
                validate_user_payout(w).unwrap().kind,
                AddressKind::Converted,
                "{w}"
            );
        }
        for w in [
            "LTC:bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh",
            "DOGE:D0000",
            "USDT:0x52908400098527886E0F7030069857D2E4169EE7",
            "XMR:48edfHu7V9Z84YzzMa6fUueoELZ9ZRXq9VetWzYGzKt52XU5xvqgzYnDK9URnRoJMk1j8nLwEVsaSWJ4fhdUyZijBGUicoD",
        ] {
            assert!(validate_user_payout(w).is_err(), "{w}");
        }
        assert!(via_unmineable(payout_kind(
            "DOGE:DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L"
        )));
        assert!(!via_unmineable(payout_kind("krx1a2b3c")));
    }

    #[test]
    fn kryptex_ids() {
        assert_eq!(
            validate_payout("krx1a2b3c").unwrap().kind,
            AddressKind::Kryptex
        );
        assert!(is_kryptex_id("KRXABCDEF"));
        assert!(!is_kryptex_id("krx12"));
        assert!(!is_kryptex_id("krx12/worker"));
        assert!(!is_kryptex_id("krx12 34567"));
        assert!(validate_payout("krx").is_err());
    }

    #[test]
    fn bitcoin_addresses() {
        // Synthetic vectors built with the BIP173/BIP350 reference encoder.
        let v0 = "bc1qqqqsyqcyq5rqwzqfpg9scrgwpugpzysn4v0345";
        let v1 = "bc1pqqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0sg5tmnz";
        assert_eq!(validate_payout(v0).unwrap().kind, AddressKind::Bitcoin);
        assert_eq!(
            validate_payout(&v0.to_uppercase()).unwrap().kind,
            AddressKind::Bitcoin
        );
        assert!(validate_bitcoin_address(v1).is_ok());
        // Genesis block P2PKH address (base58check, version 0x00).
        assert!(validate_bitcoin_address("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa").is_ok());
        // One character changed: checksum fails.
        assert_eq!(
            validate_bitcoin_address("bc1qqqqsyqcyq5rqwzqfpg9scrgwpugpzysn4v0346"),
            Err(WalletError::BadChecksum)
        );
        assert_eq!(
            validate_bitcoin_address("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb"),
            Err(WalletError::BadChecksum)
        );
        // Testnet and mixed case are rejected.
        assert!(matches!(
            validate_payout("tb1qqqqsyqcyq5rqwzqfpg9scrgwpugpzysnl25zw8"),
            Err(WalletError::WrongNetwork { .. })
        ));
        assert!(validate_bitcoin_address("bc1Qqqqsyqcyq5rqwzqfpg9scrgwpugpzysn4v0345").is_err());
    }

    #[test]
    fn coin_addresses() {
        let prl = format!("prl1p{}", "q".repeat(58));
        assert!(validate_coin_address("PRL", &prl).is_ok());
        assert!(validate_coin_address("PRL", "prl1pbad").is_err());
        let cfx = format!("cfx:aa{}", "k".repeat(40));
        assert!(validate_coin_address("CFX", &cfx).is_ok());
        assert!(validate_coin_address("CFX", &format!("0x1{}", "a1".repeat(19) + "b")).is_ok());
        assert!(validate_coin_address("CFX", &format!("0x5{}", "a1".repeat(19) + "b")).is_err());
        let qz = format!("qz{}", "k".repeat(46));
        assert!(validate_coin_address("QUANTUS", &qz).is_ok());
        assert!(
            validate_coin_address("QUANTUS", "0x52908400098527886E0F7030069857D2E4169EE7").is_err()
        );
        assert!(validate_coin_address("PRL", "not an address").is_err());
        assert!(validate_coin_address("BTC", "anything").is_err());
        let dcr = "DsgtH6CdzrKGbhMzeFKTrRfrBCYvM9WaENP";
        assert_eq!(validate_coin_address("DCR", dcr), Ok(()));
        assert_eq!(recognise(dcr).unwrap().coins, ["DCR"]);
        let typo = dcr.replace("WaENP", "WaENQ");
        assert_eq!(
            validate_coin_address("DCR", &typo),
            Err(WalletError::BadChecksum)
        );
        let bc1 = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh";
        assert!(validate_coin_address("QUBITCOIN", bc1).is_ok());
        assert!(validate_coin_address("DCR", bc1).is_err());
    }

    #[test]
    fn one_field_recognises_where_an_address_goes() {
        let r = |a: &str| recognise(a).unwrap();
        assert_eq!(r("krxXKR8PJ6").payout, Some(AddressKind::Kryptex));
        let btc = r("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh");
        assert_eq!(btc.payout, Some(AddressKind::Bitcoin));
        // A bare Litecoin address gets unMineable's `LTC:` prefix.
        let ltc = r(" LQ3B36Yv2rBTxdgAdYpU2UcEZsaNwXeATk ");
        assert_eq!(ltc.wallet, "LTC:LQ3B36Yv2rBTxdgAdYpU2UcEZsaNwXeATk");
        assert_eq!(ltc.payout, Some(AddressKind::Converted));
        // Coins paid in themselves: the wallet of the coin it fits.
        assert_eq!(r(XMRIG_DONATION).coins, ["XMR"]);
        assert_eq!(r(&format!("cfx:aa{}", "k".repeat(40))).coins, ["CFX"]);
        assert_eq!(r(&format!("qz{}", "k".repeat(46))).coins, ["QUANTUS"]);
        // A coin Erebor doesn't mine: refused, not guessed.
        assert!(recognise("0x52908400098527886E0F7030069857D2E4169EE7").is_err());
        // Meant as Bitcoin but broken: the Bitcoin error, not a guess at another coin.
        assert!(recognise("bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlX").is_err());
        assert_eq!(recognise("  "), Err(WalletError::Empty));
    }
}
