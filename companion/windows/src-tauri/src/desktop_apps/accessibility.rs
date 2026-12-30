//! Bounded application-local UI Automation. Tokens never expose HWND, process
//! identity, UIA runtime IDs or raw provider errors to the webview.
use super::{novo_account, WindowTarget};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
    time::Instant,
};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ObservedControl {
    runtime_id: Vec<i32>,
    label: String,
    role: String,
    enabled: bool,
    can_focus: bool,
    toggle_state: Option<String>,
    selected: Option<bool>,
    #[serde(default)]
    can_invoke: bool,
    #[serde(default)]
    can_set_text: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Observation {
    root_runtime_id: Vec<i32>,
    controls: Vec<ObservedControl>,
    truncated: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementChoice {
    id: String,
    label: String,
    role: String,
    enabled: bool,
    can_focus: bool,
    toggle_state: Option<String>,
    selected: Option<bool>,
    can_invoke: bool,
    can_set_text: bool,
}
#[derive(Serialize)]
pub struct ElementSnapshot {
    controls: Vec<ElementChoice>,
    truncated: bool,
}
#[derive(Clone)]
pub struct ElementGrant {
    pub target: WindowTarget,
    pub app_id: String,
    pub epoch: u64,
    pub issued: Instant,
    root_runtime_id: Vec<i32>,
    control: ObservedControl,
}
#[derive(Default)]
pub struct ElementRegistry(Mutex<HashMap<String, ElementGrant>>);
fn invalid() -> novo_account::SafeError {
    novo_account::SafeError::new("invalid_request")
}
impl ObservedControl {
    fn valid(&self) -> bool {
        !self.runtime_id.is_empty()
            && self.runtime_id.len() <= 32
            && !self.label.trim().is_empty()
            && self.label.chars().count() <= 160
            && !self.label.chars().any(char::is_control)
            && [
                "button", "checkbox", "combobox", "field", "link", "menuitem", "radio", "slider",
                "tab",
            ]
            .contains(&self.role.as_str())
            && (!self.can_invoke
                || (self.enabled && ["button", "link", "menuitem"].contains(&self.role.as_str())))
            && (!self.can_set_text || (self.enabled && self.role == "field"))
            && (!self.can_focus || (self.enabled && self.role != "field"))
            && self.toggle_state.as_deref().is_none_or(|state| {
                ["checkbox", "button"].contains(&self.role.as_str())
                    && self.enabled
                    && ["on", "off"].contains(&state)
            })
            && self
                .selected
                .is_none_or(|_| self.enabled && ["tab", "radio"].contains(&self.role.as_str()))
    }
}
impl ElementRegistry {
    pub fn replace(
        &self,
        mut observation: Observation,
        target: WindowTarget,
        app_id: String,
        epoch: u64,
    ) -> Result<ElementSnapshot, novo_account::SafeError> {
        let mut held = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        held.clear();
        if observation.root_runtime_id.is_empty()
            || observation.root_runtime_id.len() > 32
            || observation.controls.len() > 48
            || observation.controls.iter().any(|c| !c.valid())
        {
            return Err(invalid());
        }
        let mut seen = HashSet::new();
        if observation
            .controls
            .iter()
            .any(|c| !seen.insert(c.runtime_id.clone()))
        {
            return Err(invalid());
        }
        let controls = observation
            .controls
            .drain(..)
            .map(|control| {
                let id = uuid::Uuid::new_v4().to_string();
                let choice = ElementChoice {
                    id: id.clone(),
                    label: control.label.clone(),
                    role: control.role.clone(),
                    enabled: control.enabled,
                    can_focus: control.can_focus,
                    toggle_state: control.toggle_state.clone(),
                    selected: control.selected,
                    can_invoke: control.can_invoke,
                    can_set_text: control.can_set_text,
                };
                held.insert(
                    id,
                    ElementGrant {
                        target,
                        app_id: app_id.clone(),
                        epoch,
                        issued: Instant::now(),
                        root_runtime_id: observation.root_runtime_id.clone(),
                        control,
                    },
                );
                choice
            })
            .collect();
        Ok(ElementSnapshot {
            controls,
            truncated: observation.truncated,
        })
    }
    pub fn take(&self, id: &str, epoch: u64) -> Result<ElementGrant, novo_account::SafeError> {
        let mut held = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let grant = held.remove(id).ok_or_else(invalid)?;
        // One action per observation, including failures and other selected tokens.
        held.clear();
        if grant.epoch != epoch || grant.issued.elapsed() > std::time::Duration::from_secs(30) {
            return Err(novo_account::SafeError::new("request_expired"));
        }
        Ok(grant)
    }
    pub fn clear(&self) {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
    }
}
impl ElementGrant {
    fn request(&self, mode: &str) -> Result<serde_json::Value, novo_account::SafeError> {
        let expected = self.control.toggle_state.as_deref();
        let desired = match (mode, expected) {
            ("point", _) if self.control.enabled => None,
            ("focus", _) if self.control.can_focus => None,
            ("select", _) if self.control.selected == Some(false) => None,
            ("invoke", _) if self.control.can_invoke => None,
            ("set-text", _) if self.control.can_set_text => None,
            ("toggle", Some("on")) => Some("off"),
            ("toggle", Some("off")) => Some("on"),
            _ => return Err(invalid()),
        };
        Ok(
            serde_json::json!({"mode":mode,"hwnd":self.target.handle,"targetPid":self.target.pid,
        "started":self.target.started.ok_or_else(invalid)?.to_string(),"runtimeId":self.control.runtime_id,"rootRuntimeId":self.root_runtime_id,
        "label":self.control.label,"role":self.control.role,"expected":expected,"desired":desired}),
        )
    }
}
#[cfg(windows)]
pub async fn inspect(
    target: WindowTarget,
    ticket: &novo_account::StreamTicket,
) -> Result<Observation, novo_account::SafeError> {
    run(
        serde_json::json!({"mode":"inspect","hwnd":target.handle,"targetPid":target.pid,
        "started":target.started.ok_or_else(invalid)?.to_string()}),
        ticket,
    )
    .await
}
#[cfg(windows)]
pub async fn apply(
    grant: &ElementGrant,
    mode: &str,
    text: Option<&str>,
    ticket: &novo_account::StreamTicket,
) -> Result<(), novo_account::SafeError> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Receipt {
        verified: bool,
        point: Option<[i32; 2]>,
    }
    let mut req = grant.request(mode)?;
    if mode == "set-text" {
        let value = text
            .filter(|value| {
                !value.is_empty()
                    && value.encode_utf16().count() <= 512
                    && !value.chars().any(char::is_control)
            })
            .ok_or_else(invalid)?;
        req["text"] = serde_json::Value::String(value.to_owned());
    } else if text.is_some() {
        return Err(invalid());
    }
    let receipt: Receipt = run(req, ticket).await?;
    if !receipt.verified {
        return Err(novo_account::SafeError::new("unavailable"));
    }
    if *ticket.cancelled.borrow() {
        return Err(novo_account::SafeError::new("cancelled"));
    }
    let shown = receipt.point.is_some_and(|[x, y]| super::pointer::show(grant.target, x, y));
    if mode == "point" && !shown {
        return Err(novo_account::SafeError::new("unavailable"));
    }
    Ok(())
}
#[cfg(windows)]
async fn run<T: serde::de::DeserializeOwned>(
    request: serde_json::Value,
    ticket: &novo_account::StreamTicket,
) -> Result<T, novo_account::SafeError> {
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    let cancel = Arc::new(AtomicBool::new(*ticket.cancelled.borrow()));
    if cancel.load(Ordering::SeqCst) {
        return Err(novo_account::SafeError::new("cancelled"));
    }
    let flag = cancel.clone();
    let bytes = serde_json::to_vec(&request).map_err(|_| invalid())?;
    let mut worker = tauri::async_runtime::spawn_blocking(move || {
        let exe = std::path::PathBuf::from(
            std::env::var_os("WINDIR").unwrap_or_else(|| "C:\\Windows".into()),
        )
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let args = [
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-Command",
            include_str!("accessibility.ps1"),
        ]
        .map(String::from);
        crate::project_work::process::run_guarded(
            &exe,
            &args,
            None,
            Some(&bytes),
            8,
            128 * 1024,
            flag,
        )
    });
    let mut cancelled = ticket.cancelled.clone();
    let result=tokio::select!{
        result=&mut worker => result,
        _=cancelled.changed()=>{cancel.store(true,Ordering::SeqCst);let _=worker.await;return Err(novo_account::SafeError::new("cancelled"));}
    }.map_err(|_|novo_account::SafeError::new("unavailable"))?
    .map_err(|_|novo_account::SafeError::new("unavailable"))?;
    if !result.success || *ticket.cancelled.borrow() {
        return Err(novo_account::SafeError::new("unavailable"));
    }
    serde_json::from_slice(&result.bytes).map_err(|_| novo_account::SafeError::new("unavailable"))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn target() -> WindowTarget {
        WindowTarget {
            handle: 12,
            pid: 42,
            started: Some(100),
        }
    }
    fn observation() -> Observation {
        serde_json::from_value(serde_json::json!({"rootRuntimeId":[42],"controls":[{"runtimeId":[1,2],"label":"Enable option","role":"checkbox","enabled":true,"canFocus":true,"toggleState":"off"}],"truncated":false})).unwrap()
    }
    #[test]
    fn one_use_and_epoch_bound() {
        let r = ElementRegistry::default();
        let s = r.replace(observation(), target(), "app".into(), 7).unwrap();
        assert!(r.take(&s.controls[0].id, 8).is_err());
        let s = r.replace(observation(), target(), "app".into(), 7).unwrap();
        let grant = r.take(&s.controls[0].id, 7).unwrap();
        assert_eq!(grant.request("toggle").unwrap()["desired"], "on");
        assert!(grant.request("invoke").is_err());
        assert!(grant.request("select").is_err());
        assert!(r.take(&s.controls[0].id, 7).is_err());
    }
    #[test]
    fn switch_buttons_preserve_the_observed_transition_and_single_use() {
        let registry = ElementRegistry::default();
        let mut observed = observation();
        observed.controls[0].role = "button".into();
        observed.controls[0].label = "Wi-Fi".into();
        let snapshot = registry
            .replace(observed, target(), "settings".into(), 7)
            .unwrap();
        let id = &snapshot.controls[0].id;
        let grant = registry.take(id, 7).unwrap();
        let request = grant.request("toggle").unwrap();
        assert_eq!(request["expected"], "off");
        assert_eq!(request["desired"], "on");
        assert!(registry.take(id, 7).is_err());
    }
    #[test]
    fn reject_untrusted_properties_and_duplicates() {
        let r = ElementRegistry::default();
        let mut o = observation();
        o.controls[0].role = "document".into();
        assert!(r.replace(o, target(), "app".into(), 7).is_err());
        let mut o = observation();
        o.controls.push(o.controls[0].clone());
        assert!(r.replace(o, target(), "app".into(), 7).is_err());
    }
}
