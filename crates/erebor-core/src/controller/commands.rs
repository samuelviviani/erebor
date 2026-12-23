//! The GUI's `fleet_*` commands and LAN discovery.

use super::*;

/// LAN discovery, with whether each agent is already in the registry.
pub fn discover(f: &Fleet) -> Result<Value, String> {
    if !f.settings().discovery {
        return Err("discovery_disabled".into());
    }
    let known: Vec<String> = f.devices().into_iter().map(|d| d.id).collect();
    let own_id = crate::fleet::device(&f.data_dir)?.id;
    let found = client::discover(remote::PORT, Duration::from_millis(1500))?;
    Ok(json!(found
        .into_iter()
        .filter(|x| x.id != own_id)
        .map(|x| {
            let paired = known.contains(&format!("agent:{}", x.id));
            json!({"found": x, "paired": paired})
        })
        .collect::<Vec<_>>()))
}

use crate::rpc::arg;

/// The GUI's fleet commands (`fleet_*`), same shape as `rpc::call`.
pub fn call(f: &Fleet, cmd: &str, args: &Value) -> Result<Value, Value> {
    let ids = || -> Result<Vec<DeviceRec>, Value> {
        let ids: Vec<String> = arg(args, "ids")?;
        f.select(&ids, false).map_err(Value::from)
    };
    if cmd == "fleet_controller" {
        return f.controller(
            &arg::<String>(args, "id")?,
            &arg::<String>(args, "cmd")?,
            args.get("args").unwrap_or(&Value::Null),
        );
    }
    if cmd == "fleet_engine" {
        let args_ = args.get("args").unwrap_or(&Value::Null);
        return f.engine(
            &arg::<String>(args, "id")?,
            &arg::<String>(args, "cmd")?,
            args_,
        );
    }
    let r: Result<Value, String> = match cmd {
        "fleet_list" => {
            let rows = f.rows();
            Ok(
                json!({"overview": f.overview(&rows), "licence": f.licence(&rows), "devices": rows, "identity": remote::short_fp(&f.identity.fingerprint)}),
            )
        }
        "fleet_refresh" => {
            f.refresh_once();
            Ok(Value::Null)
        }
        "fleet_discover" => discover(f),
        "fleet_add_agent" => f
            .add_agent(
                &arg::<String>(args, "address").unwrap_or_default(),
                &arg::<String>(args, "code")?,
                arg(args, "kind").ok(),
            )
            .map(|d| json!(d)),
        "fleet_remove" => f.remove(&arg::<String>(args, "id")?).map(|_| Value::Null),
        "fleet_rename" => f
            .rename(&arg::<String>(args, "id")?, &arg::<String>(args, "name")?)
            .map(|_| Value::Null),
        "fleet_mining" => Ok(json!(f.mining(&ids()?, &arg::<String>(args, "action")?))),
        "fleet_push" => Ok(json!(
            f.push_token(arg::<Option<String>>(args, "token")?.as_deref())
        )),
        "fleet_config" => f.config(&arg::<String>(args, "id")?),
        "fleet_set_config" => {
            f.set_config(&arg::<String>(args, "id")?, &arg::<Value>(args, "config")?)
        }
        "fleet_query" => f.query(
            &arg::<String>(args, "id")?,
            &arg::<String>(args, "cmd")?,
            args.get("args").unwrap_or(&Value::Null),
        ),
        "fleet_history" => f.history(
            arg::<Option<String>>(args, "id")?.as_deref(),
            arg(args, "rangeSecs")?,
        ),
        "fleet_events" => Ok(json!(f.events(
            arg::<Option<i64>>(args, "sinceId")?.unwrap_or(0),
            arg::<Option<i64>>(args, "limit")?.unwrap_or(200)
        ))),
        "fleet_settings" => Ok(json!(f.settings())),
        "fleet_set_settings" => f
            .set_settings(&arg(args, "settings")?)
            .map(|_| json!(f.settings())),
        "fleet_export" => Ok(f.export()),
        "fleet_import" => f.import(&arg::<Value>(args, "data")?),
        _ => return Err("unknown_command".into()),
    };
    r.map_err(Value::from)
}
