//! Bulk operations (start, stop, restart), per-device config and queries.

use super::*;

impl Fleet {
    // ---------- operations ----------

    /// Run `f` on each device, at most `CONCURRENCY` at a time; one failure never stops
    /// the others.
    pub(super) fn for_each(
        &self,
        devs: &[DeviceRec],
        f: impl Fn(&DeviceRec) -> Result<Value, String> + Sync,
    ) -> Vec<OpResult> {
        let next = AtomicUsize::new(0);
        let out = Mutex::new(Vec::new());
        std::thread::scope(|s| {
            for _ in 0..CONCURRENCY.min(devs.len()) {
                s.spawn(|| loop {
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    let Some(d) = devs.get(i) else { return };
                    let r = f(d);
                    let (state, error, detail) = match r {
                        Ok(v) => ("completed".to_string(), None, v),
                        Err(e) => ("failed".to_string(), Some(e), Value::Null),
                    };
                    crate::lock(&out).push((
                        i,
                        OpResult {
                            id: d.id.clone(),
                            name: d.name.clone(),
                            state,
                            error,
                            detail,
                        },
                    ));
                });
            }
        });
        let mut v = out.into_inner().unwrap_or_default();
        v.sort_by_key(|(i, _)| *i);
        v.into_iter().map(|(_, r)| r).collect()
    }

    /// Devices by id or name, or all.
    pub fn select(&self, ids: &[String], all: bool) -> Result<Vec<DeviceRec>, String> {
        if all {
            return Ok(self.devices());
        }
        ids.iter()
            .map(|i| self.device(i).map_err(|e| format!("{e}:{i}")))
            .collect()
    }

    /// Hand this phone's push token to every paired computer (`None`: take it back), so
    /// each pushes its own problems here (`notify::expo`).
    pub fn push_token(&self, token: Option<&str>) -> Vec<OpResult> {
        let agents: Vec<DeviceRec> = self
            .devices()
            .into_iter()
            .filter(|d| d.fingerprint.is_some())
            .collect();
        self.for_each(&agents, |d| {
            self.agent_call(d, "push.register", &json!({ "token": token }))
        })
    }

    /// "start" | "stop" | "restart" on many devices.
    pub fn mining(&self, devs: &[DeviceRec], action: &str) -> Vec<OpResult> {
        let (pending, cmd) = match action {
            "start" => (Mining::Starting, "mining.start"),
            "stop" => (Mining::Stopping, "mining.stop"),
            "restart" => (Mining::Starting, "mining.restart"),
            _ => return vec![],
        };
        let res = self.for_each(devs, |d| {
            let now = crate::now_unix();
            self.set_live(&d.id, |l| l.pending = Some((pending, now)));
            let r = self.computer(d, cmd, &Value::Null);
            self.set_live(&d.id, |l| l.pending = None);
            if let Ok(v) = &r {
                if let Ok(s) =
                    serde_json::from_value::<crate::fleet::Snapshot>(v["snapshot"].clone())
                {
                    self.set_live(&d.id, |l| {
                        if let Some(t) = &mut l.telemetry {
                            t.snapshot = s;
                        }
                    });
                }
            }
            r
        });
        for r in &res {
            self.event(
                Some(&r.id),
                if r.error.is_some() { "warning" } else { "info" },
                &format!("command_{action}"),
                r.error.as_deref(),
            );
        }
        res
    }

    pub fn config(&self, id: &str) -> Result<Value, String> {
        let d = self.device(id)?;
        self.computer(&d, "mining.config", &Value::Null)
    }

    pub fn set_config(&self, id: &str, config: &Value) -> Result<Value, String> {
        let d = self.device(id)?;
        let r = self.computer(&d, "mining.config.set", &json!({"config": config}));
        self.event(
            Some(&d.id),
            if r.is_ok() { "info" } else { "warning" },
            "config_changed",
            r.as_ref().err().map(String::as_str),
        );
        r
    }

    /// Any desktop page command (`rpc::call`) on one computer, so every page works on the
    /// device the user picked. Errors come back untouched (the UI translates them).
    pub fn engine(&self, id: &str, cmd: &str, args: &Value) -> Result<Value, Value> {
        let d = self.device(id)?;
        if d.id == LOCAL_ID {
            let f = self.local.as_ref().ok_or("local_unavailable")?;
            return f(cmd, args);
        }
        match self.pooled(&d, |l| l.call("engine", &json!({"cmd": cmd, "args": args}))) {
            // An agent from before `engine`.
            Err(e) if e == "unknown_command" => Err("agent_update_required".into()),
            r => r,
        }
    }

    /// A `fleet_*` command run by the device controller of agent `id` (an always-on
    /// controller, e.g. a farm's on a headless box), as if it were this one.
    pub fn controller(&self, id: &str, cmd: &str, args: &Value) -> Result<Value, Value> {
        let d = self.device(id)?;
        if d.id == LOCAL_ID {
            return Err("no_controller".into());
        }
        self.pooled(&d, |l| {
            if l.hello["controller"] != true {
                return Err("no_controller".into());
            }
            l.call("controller", &json!({"cmd": cmd, "args": args}))
        })
    }

    /// Read-only commands for one device: logs, coins, stats, miners, telemetry.
    pub fn query(&self, id: &str, cmd: &str, args: &Value) -> Result<Value, String> {
        let d = self.device(id)?;
        match cmd {
            "logs" | "coins" | "stats" | "miners" | "telemetry" | "controllers" | "audit"
            | "hardware" => {
                if d.id == LOCAL_ID && matches!(cmd, "controllers" | "audit") {
                    return Ok(json!(crate::remote::audit_tail(&self.data_dir, 200)));
                }
                if d.id == LOCAL_ID && cmd == "hardware" {
                    return self.local_call("detect_hardware", args);
                }
                self.computer(&d, cmd, args)
            }
            _ => Err("unknown_command".into()),
        }
    }
}
