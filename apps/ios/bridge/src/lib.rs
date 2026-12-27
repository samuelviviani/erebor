//! What the iPhone app calls (`include.h`): the same device controller as the desktop app,
//! without an engine of its own. JSON text in, JSON text out.

use erebor_core::controller::{self, Fleet};
use erebor_core::remote::p2p;
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
use std::path::Path;
use std::sync::{Arc, Mutex};

static FLEET: Mutex<Option<Arc<Fleet>>> = Mutex::new(None);

fn open(dir: &Path, name: &str) -> Result<(), String> {
    let mut fleet = erebor_core::lock(&FLEET);
    if fleet.is_some() {
        return Ok(());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // How computers list this phone among the ones they trust.
    erebor_core::fleet::set_name(dir, name)?;
    let f = Fleet::open(dir, None)?;
    f.start();
    *fleet = Some(f);
    Ok(())
}

fn close() {
    if let Some(f) = erebor_core::lock(&FLEET).take() {
        f.stop();
        p2p::close(&f.data_dir);
    }
}

fn call(cmd: &str, args: &str) -> Value {
    // The lock is only for the handle: slow commands run side by side.
    let fleet = erebor_core::lock(&FLEET).clone();
    let r = match (fleet, serde_json::from_str::<Value>(args)) {
        (Some(f), Ok(args)) => controller::call(&f, cmd, &args),
        (None, _) => Err("fleet_unavailable".into()),
        (_, Err(_)) => Err("bad_arguments".into()),
    };
    match r {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "err": e }),
    }
}

/// # Safety
/// `p` is null or a NUL-terminated string.
unsafe fn text(p: *const c_char) -> String {
    if p.is_null() {
        return String::new();
    }
    CStr::from_ptr(p).to_string_lossy().into_owned()
}

fn give(s: String) -> *mut c_char {
    CString::new(s.replace('\0', ""))
        .unwrap_or_default()
        .into_raw()
}

/// # Safety
/// Both arguments are NUL-terminated strings.
#[no_mangle]
pub unsafe extern "C" fn erebor_open(dir: *const c_char, name: *const c_char) -> *mut c_char {
    match open(Path::new(&text(dir)), &text(name)) {
        Ok(()) => std::ptr::null_mut(),
        Err(e) => give(e),
    }
}

#[no_mangle]
pub extern "C" fn erebor_close() {
    close();
}

/// # Safety
/// Both arguments are NUL-terminated strings.
#[no_mangle]
pub unsafe extern "C" fn erebor_call(cmd: *const c_char, args: *const c_char) -> *mut c_char {
    give(call(&text(cmd), &text(args)).to_string())
}

/// # Safety
/// `s` came from this library and is freed once.
#[no_mangle]
pub unsafe extern "C" fn erebor_free(s: *mut c_char) {
    if !s.is_null() {
        drop(CString::from_raw(s));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_answers_and_closes() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(call("fleet_list", "null")["err"], "fleet_unavailable");
        open(d.path(), "iPhone").unwrap();
        open(d.path(), "iPhone").unwrap();
        let list = call("fleet_list", "null");
        assert_eq!(list["ok"]["devices"], json!([]));
        assert_eq!(call("fleet_list", "{")["err"], "bad_arguments");
        assert_eq!(call("nope", "null")["err"], "unknown_command");
        close();
        assert_eq!(call("fleet_list", "null")["err"], "fleet_unavailable");
        // Back on the screen: the same registry opens again.
        open(d.path(), "iPhone").unwrap();
        assert!(call("fleet_list", "null")["ok"].is_object());
        close();
    }
}
