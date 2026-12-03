//! Erebor Mobile's controller: the same `controller::Fleet` the desktop app runs (pairing
//! by code, pinned TLS, iroh outside the LAN), behind three C functions that pass JSON
//! strings, so the Swift/Kotlin glue stays a few lines. Replies are `{"ok": …}` or
//! `{"err": "<code>"}`, like Tauri's `call`.

use erebor_core::controller::{self, Fleet};
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
use std::path::Path;
use std::sync::{Arc, OnceLock};

static FLEET: OnceLock<Arc<Fleet>> = OnceLock::new();

/// Open the controller in `data_dir` (the app's private storage) and start watching the
/// paired devices. `name` is how the agents list this phone. Calling it again is a no-op.
pub fn init(data_dir: &Path, name: &str) -> Result<(), String> {
    if FLEET.get().is_some() {
        return Ok(());
    }
    std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    if !name.trim().is_empty() {
        erebor_core::fleet::set_name(data_dir, name.trim())?;
    }
    let fleet = Fleet::open(data_dir, None)?;
    fleet.start();
    let _ = FLEET.set(fleet);
    Ok(())
}

/// Run one `fleet_*` command. Only those: the phone has no engine of its own.
pub fn call(cmd: &str, args: &Value) -> Value {
    let reply = match FLEET.get() {
        None => Err(Value::from("not_initialized")),
        Some(_) if !cmd.starts_with("fleet_") => Err(Value::from("unknown_command")),
        Some(f) => controller::call(f, cmd, args),
    };
    match reply {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "err": e }),
    }
}

/// # Safety
/// `p` is null or a NUL-terminated string valid for this call.
unsafe fn arg(p: *const c_char) -> String {
    if p.is_null() {
        return String::new();
    }
    unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned()
}

fn out(v: Value) -> *mut c_char {
    // JSON never contains a NUL byte (it would be escaped), so this can't fail.
    CString::new(v.to_string()).unwrap_or_default().into_raw()
}

/// `{"ok":null}` or `{"err":…}`. Free the result with `erebor_free`.
///
/// # Safety
/// Both arguments are null or NUL-terminated strings valid for this call.
#[no_mangle]
pub unsafe extern "C" fn erebor_init(data_dir: *const c_char, name: *const c_char) -> *mut c_char {
    let (dir, name) = unsafe { (arg(data_dir), arg(name)) };
    out(match init(Path::new(&dir), &name) {
        Ok(()) => json!({ "ok": null }),
        Err(e) => json!({ "err": e }),
    })
}

/// Blocking (network): call it off the main thread. Free the result with `erebor_free`.
///
/// # Safety
/// Both arguments are null or NUL-terminated strings valid for this call.
#[no_mangle]
pub unsafe extern "C" fn erebor_call(cmd: *const c_char, args: *const c_char) -> *mut c_char {
    let (cmd, args) = unsafe { (arg(cmd), arg(args)) };
    out(call(
        &cmd,
        &serde_json::from_str(&args).unwrap_or(Value::Null),
    ))
}

/// # Safety
/// `s` is null or a string this library returned and that wasn't freed yet.
#[no_mangle]
pub unsafe extern "C" fn erebor_free(s: *mut c_char) {
    if !s.is_null() {
        drop(unsafe { CString::from_raw(s) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(s: &str) -> CString {
        CString::new(s).unwrap()
    }

    fn ffi(cmd: &str, args: &str) -> Value {
        unsafe {
            let p = erebor_call(c(cmd).as_ptr(), c(args).as_ptr());
            let v = serde_json::from_str(&arg(p)).unwrap();
            erebor_free(p);
            v
        }
    }

    #[test]
    fn calls_go_through_the_c_abi_to_the_controller() {
        // Before init every call is refused instead of crashing.
        assert_eq!(ffi("fleet_list", "{}")["err"], "not_initialized");

        let dir = tempfile::tempdir().unwrap();
        let path = c(dir.path().to_str().unwrap());
        unsafe {
            let p = erebor_init(path.as_ptr(), c("Test iPhone").as_ptr());
            assert_eq!(arg(p), r#"{"ok":null}"#);
            erebor_free(p);
        }
        assert_eq!(
            erebor_core::fleet::device(dir.path()).unwrap().name,
            "Test iPhone"
        );

        // A fresh phone manages nothing, and has no local computer to show.
        let list = ffi("fleet_list", "{}");
        assert_eq!(list["ok"]["devices"], json!([]));
        assert!(list["ok"]["identity"]
            .as_str()
            .is_some_and(|s| !s.is_empty()));

        // Only fleet commands; bad arguments come back as error codes.
        assert_eq!(ffi("start_mining", "{}")["err"], "unknown_command");
        assert_eq!(ffi("fleet_remove", "{}")["err"], "bad_argument:id");
        assert!(ffi("fleet_list", "not json")["ok"].is_object());
        // No computers paired: pushing a token reaches nobody, and that's fine.
        assert_eq!(ffi("fleet_push", r#"{"token":null}"#)["ok"], json!([]));
    }
}
