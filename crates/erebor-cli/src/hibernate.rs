//! `erebor hibernate`: power this computer off with its work kept, and the permission for it.

use super::*;
use anstream::println;

pub(super) fn hibernate(dir: &Path, cmd: Option<HibernateCmd>, json: bool) -> Result<(), Fail> {
    let said = match cmd {
        None => {
            admin::sleep(json)?;
            call(dir, "hibernate_now", Value::Null)?;
            "Going to sleep in 10 seconds. Keep it on: erebor sleep cancel"
        }
        Some(HibernateCmd::Cancel) => {
            call(dir, "cancel_hibernate", Value::Null)?;
            "It stays on."
        }
        Some(HibernateCmd::Allow) => {
            erebor_core::hibernate::allow("sudo").map_err(Fail::from)?;
            "Erebor can hibernate this computer. Outside its mining hours: erebor schedule 22:00-07:00 --sleep"
        }
    };
    if json {
        print_json(&json!({ "ok": true }));
    } else {
        println!("{}", ui::ok(said));
    }
    Ok(())
}
