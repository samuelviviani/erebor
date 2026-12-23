//! The device registry: devices, export and import.

use super::*;

impl Fleet {
    pub fn devices(&self) -> Vec<DeviceRec> {
        let db = self.db();
        let Ok(mut st) = db.prepare(
            "SELECT id, kind, name, address, fingerprint, added_at, last_seen
             FROM devices ORDER BY CASE kind WHEN 'local_pc' THEN 0 ELSE 1 END, name COLLATE NOCASE",
        ) else {
            return vec![];
        };
        let rows = st.query_map([], |r| {
            let kind: String = r.get(1)?;
            Ok(DeviceRec {
                id: r.get(0)?,
                kind: serde_json::from_value(json!(kind)).unwrap_or(DeviceKind::RemotePc),
                name: r.get(2)?,
                address: r.get(3)?,
                fingerprint: r.get(4)?,
                added_at: r.get(5)?,
                last_seen: r.get(6)?,
            })
        });
        rows.into_iter().flatten().flatten().collect()
    }

    /// By id, else by name (refused when several devices share it).
    pub fn device(&self, id: &str) -> Result<DeviceRec, String> {
        let devs = self.devices();
        if let Some(d) = devs.iter().find(|d| d.id == id) {
            return Ok(d.clone());
        }
        let mut named = devs.into_iter().filter(|d| d.name.eq_ignore_ascii_case(id));
        match (named.next(), named.next()) {
            (Some(d), None) => Ok(d),
            (Some(_), Some(_)) => Err("device_ambiguous".into()),
            _ => Err("device_not_found".into()),
        }
    }

    pub(super) fn insert(&self, d: &DeviceRec) -> Result<(), String> {
        let n = self
            .db()
            .execute(
                "INSERT OR IGNORE INTO devices (id, kind, name, address, fingerprint, added_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    d.id,
                    kind_str(d.kind),
                    d.name,
                    d.address,
                    d.fingerprint,
                    d.added_at
                ],
            )
            .map_err(db_err)?;
        if n == 0 {
            return Err("device_exists".into());
        }
        self.event(Some(&d.id), "info", "device_added", None);
        Ok(())
    }

    /// Pair with an agent and add it. `address` empty: found by its code alone, from
    /// anywhere (p2p). `kind`: only for simulated agents; a real one says what it is
    /// (`rows::kind_of`).
    pub fn add_agent(
        &self,
        address: &str,
        code: &str,
        kind: Option<DeviceKind>,
    ) -> Result<DeviceRec, String> {
        let me = crate::fleet::device(&self.data_dir)?.name;
        let (p, mut l) = client::pair_link(&self.identity, &self.data_dir, address, code, &me)?;
        // Swap iroh ids now, so it is reachable from anywhere from the first minute.
        let peer = remote::p2p::id(&self.data_dir)
            .ok()
            .and_then(|mine| l.call("p2p", &json!({ "id": mine })).ok())
            .and_then(|r| r["id"].as_str().map(str::to_string))
            .filter(|id| remote::p2p::valid_id(id));
        let d = DeviceRec {
            id: format!("agent:{}", p.device.id),
            kind: kind
                .filter(|k| !matches!(k, DeviceKind::LocalPc))
                .unwrap_or(DeviceKind::RemotePc),
            name: p.device.name,
            address: address.trim().into(),
            fingerprint: Some(p.fingerprint),
            added_at: crate::now_unix(),
            last_seen: Some(crate::now_unix()),
        };
        // Paired again (new code, new address): keep the record, refresh the trust.
        let updated = self
            .db()
            .execute(
                "UPDATE devices SET address = ?2, fingerprint = ?3, p2p = NULL WHERE id = ?1",
                params![d.id, d.address, d.fingerprint],
            )
            .map_err(db_err)?;
        if updated == 0 {
            self.insert(&d)?;
        } else {
            self.event(Some(&d.id), "info", "device_repaired", None);
        }
        let _ = self.db().execute(
            "UPDATE devices SET p2p = ?2 WHERE id = ?1",
            params![d.id, peer],
        );
        self.device(&d.id)
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let d = self.device(id)?;
        if d.id == LOCAL_ID {
            return Err("cannot_remove_local".into());
        }
        // Best effort: tell the agent to forget us; its kept connection goes with it.
        let _ = self.agent_call(&d, "unpair", &Value::Null);
        crate::lock(&self.idle).remove(&d.id);
        self.db()
            .execute("DELETE FROM devices WHERE id = ?1", params![d.id])
            .map_err(db_err)?;
        self.live().remove(&d.id);
        if let Some(stop) = crate::lock(&self.watchers).remove(&d.id) {
            stop.store(true, Ordering::SeqCst);
        }
        self.event(None, "info", "device_removed", Some(&d.name));
        Ok(())
    }

    pub fn rename(&self, id: &str, name: &str) -> Result<(), String> {
        if !valid_name(name) {
            return Err("invalid_device_name".into());
        }
        let d = self.device(id)?;
        // Its own name, the one on the pool too: every controller sees the same.
        if d.id == LOCAL_ID {
            let _ = self.local_call("set_device_name", &json!({"name": name.trim()}));
        } else {
            self.agent_call(&d, "device.rename", &json!({"name": name.trim()}))?;
        }
        if let Some(t) = self
            .live()
            .get_mut(&d.id)
            .and_then(|l| l.telemetry.as_mut())
        {
            t.device.name = name.trim().into();
        }
        self.db()
            .execute(
                "UPDATE devices SET name = ?2 WHERE id = ?1",
                params![d.id, name.trim()],
            )
            .map(|_| ())
            .map_err(db_err)
    }

    // ---------- export / import ----------

    /// Devices and settings as JSON. No private key is ever exported.
    pub fn export(&self) -> Value {
        json!({
            "erebor": "controller-export", "version": 1, "exportedAt": crate::now_unix(),
            "settings": self.settings(),
            "devices": self.devices().iter().filter(|d| d.id != LOCAL_ID).map(|d| json!({
                "id": d.id, "kind": d.kind, "name": d.name, "address": d.address,
                "fingerprint": d.fingerprint,
            })).collect::<Vec<_>>(),
        })
    }

    /// Merge an export into this registry (existing names and ids are kept). Paired agents
    /// trust the certificate of the installation that paired them: on another computer
    /// they show as unauthorized until paired again.
    pub fn import(&self, v: &Value) -> Result<Value, String> {
        if v["erebor"] != "controller-export" {
            return Err("not_an_export".into());
        }
        if let Ok(s) = serde_json::from_value::<Settings>(v["settings"].clone()) {
            self.set_settings(&s)?;
        }
        let mut added = 0;
        for d in v["devices"].as_array().into_iter().flatten() {
            // An export from a version that still managed ASICs.
            if d["kind"] == "asic" {
                continue;
            }
            let rec = DeviceRec {
                id: d["id"].as_str().ok_or("bad_device")?.into(),
                kind: serde_json::from_value(d["kind"].clone()).map_err(|_| "bad_device")?,
                name: d["name"]
                    .as_str()
                    .filter(|n| valid_name(n))
                    .ok_or("bad_device")?
                    .into(),
                address: d["address"].as_str().ok_or("bad_device")?.into(),
                fingerprint: d["fingerprint"].as_str().map(str::to_string),
                added_at: crate::now_unix(),
                last_seen: None,
            };
            if rec.kind != DeviceKind::LocalPc && self.insert(&rec).is_ok() {
                added += 1;
            }
        }
        Ok(json!({ "added": added }))
    }
}
