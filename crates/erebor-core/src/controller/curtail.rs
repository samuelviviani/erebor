//! Energy curtailment for the ASIC fleet: when a kWh costs more than the farm's limit
//! (this computer's price now: dynamic tariff, bands, solar), its ASICs sleep or go to
//! low power; when it falls back, the ones Erebor curtailed resume. Machines someone
//! stopped by hand are never woken.

use super::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Curtail {
    pub enabled: bool,
    /// Price per kWh above which the ASICs are curtailed.
    pub above: f64,
    /// Low power instead of sleep.
    pub low_power: bool,
}

impl Default for Curtail {
    fn default() -> Self {
        Self {
            enabled: false,
            above: 0.15,
            low_power: false,
        }
    }
}

impl Fleet {
    /// The price per kWh now: this computer's engine (it follows the energy settings),
    /// else the farm's fixed price.
    fn price_now(&self) -> Option<f64> {
        self.local_call("get_status", &Value::Null)
            .ok()
            .and_then(|s| s["energyPrice"].as_f64())
            .or(self.settings().energy_price)
    }

    pub(super) fn curtailed(&self) -> Vec<String> {
        self.db()
            .query_row("SELECT v FROM settings WHERE k = 'curtailed'", [], |r| {
                r.get::<_, String>(0)
            })
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn set_curtailed(&self, ids: &[String]) {
        let _ = self.db().execute(
            "INSERT OR REPLACE INTO settings (k, v) VALUES ('curtailed', ?1)",
            params![json!(ids).to_string()],
        );
    }

    /// One check (every minute from the live loop). Returns what it did, for tests.
    pub(super) fn curtail_check(&self) -> Option<&'static str> {
        let c = self.settings().curtail;
        let held = self.curtailed();
        let over = c.enabled && self.price_now()? > c.above;
        if over == !held.is_empty() {
            return None;
        }
        let asics: Vec<DeviceRec> = self
            .devices()
            .into_iter()
            .filter(|d| d.kind == DeviceKind::Asic)
            .collect();
        if over {
            let on: Vec<String> = self
                .rows()
                .into_iter()
                .filter(|r| r.mining == Mining::Mining)
                .map(|r| r.id)
                .collect();
            let mining: Vec<DeviceRec> = asics.into_iter().filter(|d| on.contains(&d.id)).collect();
            if mining.is_empty() {
                return None;
            }
            let a = if c.low_power {
                AsicAction::PowerMode { low: true }
            } else {
                AsicAction::Sleep
            };
            let done = self.for_each(&mining, |d| self.asic_action(d, &a));
            let ids: Vec<String> = done
                .iter()
                .filter(|r| r.error.is_none())
                .map(|r| r.id.clone())
                .collect();
            self.event(None, "info", "curtail_on", Some(&ids.len().to_string()));
            self.set_curtailed(&ids);
            Some("curtailed")
        } else {
            let back: Vec<DeviceRec> = asics.into_iter().filter(|d| held.contains(&d.id)).collect();
            let a = if c.low_power {
                AsicAction::PowerMode { low: false }
            } else {
                AsicAction::Wake
            };
            let failed: Vec<String> = self
                .for_each(&back, |d| self.asic_action(d, &a))
                .into_iter()
                .filter(|r| r.error.is_some())
                .map(|r| r.id)
                .collect();
            self.event(
                None,
                "info",
                "curtail_off",
                Some(&(back.len() - failed.len()).to_string()),
            );
            // The ones that didn't answer are tried again next minute.
            self.set_curtailed(&failed);
            Some("resumed")
        }
    }
}
