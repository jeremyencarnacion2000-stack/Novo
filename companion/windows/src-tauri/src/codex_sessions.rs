//! Per-process provenance for sessions Novo may resume through the Codex CLI.
//!
//! Entries are created only from this user's authenticated hook relay, and only
//! when the hook explicitly identifies Codex plus an existing local directory.
//! This is intentionally in-memory: after Companion restarts, a new hook event
//! must re-establish provenance before a session can be resumed.

use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde_json::Value;

const MAX_OBSERVED: usize = 64;
static OBSERVED: Mutex<Vec<(String, PathBuf)>> = Mutex::new(Vec::new());

/// Record one exact Codex session and the canonical working directory reported
/// by its installed hook. Other agents and incomplete hook payloads are ignored.
pub fn observe_hook(payload: &Value) {
    if payload.get("coucou_agent").and_then(Value::as_str) != Some("codex") {
        return;
    }
    let Some(raw_id) = payload.get("session_id").and_then(Value::as_str) else {
        return;
    };
    let Ok(args) = crate::project_work::codex_resume_args(raw_id) else {
        return;
    };
    let Some(id) = args.get(1) else { return };
    let Some(raw_cwd) = payload.get("cwd").and_then(Value::as_str) else {
        return;
    };
    let Some(cwd) = verified_directory(Path::new(raw_cwd)) else {
        return;
    };

    let Ok(mut sessions) = OBSERVED.lock() else {
        return;
    };
    if sessions.iter().any(|(known_id, _)| known_id == id) {
        // Never let a later payload silently retarget an already observed ID.
        return;
    }
    sessions.push((id.clone(), cwd));
    if sessions.len() > MAX_OBSERVED {
        sessions.remove(0);
    }
}

/// Return the exact, still-existing directory observed for this UUID.
pub fn workspace_for(raw_id: &str) -> Result<PathBuf, String> {
    let args = crate::project_work::codex_resume_args(raw_id)?;
    let id = args.get(1).ok_or("invalid_session")?;
    let sessions = OBSERVED
        .lock()
        .map_err(|_| "session_registry_unavailable")?;
    let saved = sessions
        .iter()
        .find(|(known_id, _)| known_id == id)
        .map(|(_, cwd)| cwd.clone())
        .ok_or("session_not_observed")?;
    let current = verified_directory(&saved).ok_or("session_workspace_unavailable")?;
    if current != saved {
        return Err("session_workspace_unavailable".into());
    }
    Ok(current)
}

fn verified_directory(path: &Path) -> Option<PathBuf> {
    let canonical = path.canonicalize().ok()?;
    canonical.is_dir().then_some(canonical)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    fn scratch_dir() -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("novo-codex-provenance-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        path
    }

    #[test]
    fn only_a_codex_hook_with_a_valid_id_and_existing_cwd_establishes_provenance() {
        let cwd = scratch_dir();
        let id = uuid::Uuid::new_v4().hyphenated().to_string();
        observe_hook(&json!({ "coucou_agent": "claude", "session_id": id, "cwd": cwd }));
        assert_eq!(workspace_for(&id).unwrap_err(), "session_not_observed");
        observe_hook(&json!({ "coucou_agent": "codex", "session_id": "--last", "cwd": cwd }));
        assert_eq!(workspace_for("--last").unwrap_err(), "invalid_session");

        observe_hook(&json!({ "coucou_agent": "codex", "session_id": id, "cwd": cwd }));
        assert_eq!(workspace_for(&id).unwrap(), cwd.canonicalize().unwrap());
        fs::remove_dir_all(&cwd).unwrap();
    }

    #[test]
    fn an_observed_id_cannot_be_retargeted_and_a_missing_workspace_fails_closed() {
        let first = scratch_dir();
        let second = scratch_dir();
        let id = uuid::Uuid::new_v4().hyphenated().to_string();
        observe_hook(&json!({ "coucou_agent": "codex", "session_id": id, "cwd": first }));
        observe_hook(&json!({ "coucou_agent": "codex", "session_id": id, "cwd": second }));
        assert_eq!(workspace_for(&id).unwrap(), first.canonicalize().unwrap());
        fs::remove_dir_all(&first).unwrap();
        assert_eq!(
            workspace_for(&id).unwrap_err(),
            "session_workspace_unavailable"
        );
        fs::remove_dir_all(&second).unwrap();
    }
}
