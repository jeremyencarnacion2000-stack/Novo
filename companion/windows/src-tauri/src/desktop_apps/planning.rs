//! Only a reviewed proposal is returned; this path cannot execute a step.
use super::{catalog, novo_account, permissions, Shared};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Serialize)]
struct AppSummary {
    name: String,
    open: bool,
    control: bool,
    read: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProposedStep {
    app: usize,
    action: String,
    project_name: Option<String>,
    project_query: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Proposal {
    steps: Vec<ProposedStep>,
    clarification: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    app_id: String,
    app_name: String,
    action: String,
    project_name: Option<String>,
    project_query: Option<String>,
}
#[derive(Serialize)]
pub struct DesktopProposal {
    steps: Vec<Step>,
    clarification: Option<String>,
}
fn invalid() -> novo_account::SafeError {
    novo_account::SafeError::new("invalid_request")
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Planner {
    Novo,
    Openjarvis,
    Openultron,
}

#[tauri::command]
pub async fn desktop_plan(
    window: tauri::WebviewWindow,
    shared: State<'_, Shared>,
    goal: String,
    planner: Option<Planner>,
    request_id: String,
) -> Result<DesktopProposal, novo_account::SafeError> {
    if window.label() != "island"
        || goal.trim().is_empty()
        || goal.chars().count() > 900
        || goal.chars().any(char::is_control)
        || uuid::Uuid::parse_str(&request_id).is_err()
    {
        return Err(invalid());
    }
    let auth = novo_account::verify_account(&shared).await?;
    if !auth.capabilities.ai_chat || !auth.capabilities.desktop_control {
        return Err(novo_account::SafeError::new("permission_required"));
    }
    let access = novo_account::access_context(&shared).await?;
    let mut ticket = {
        let mut account = shared
            .novo_account
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if account.epoch != access.epoch {
            return Err(novo_account::SafeError::new("cancelled"));
        }
        account.begin_stream(request_id)?
    };
    let result = async {
        let candidates = catalog::load(false)
            .map_err(|_| novo_account::SafeError::new("desktop_catalog_unavailable"))?;
        let pairs: Vec<_> = candidates
            .into_iter()
            .filter_map(|app| {
                let p = permissions(&shared, &app);
                if !p.open && !p.control {
                    return None;
                }
                let row = AppSummary {
                    name: app.name.clone(),
                    open: p.open,
                    control: p.control,
                    read: p.control && p.read && auth.capabilities.desktop_read,
                };
                Some((app, row))
            })
            .take(128)
            .collect();
        if pairs.is_empty() {
            return Err(invalid());
        }
        let rows: Vec<_> = pairs.iter().map(|(_, row)| row).collect();
        let body = serde_json::json!({"goal":goal,"apps":rows});
        if *ticket.cancelled.borrow() {
            return Err(novo_account::SafeError::new("cancelled"));
        }
        let fetch = async {
            // Never send account credentials to a local inference process, or
            // retry a local-only goal on the web after a connection failure.
            let request = if let Some(local @ (Planner::Openjarvis | Planner::Openultron)) = planner
            {
                let token = std::env::var("NOVO_OPENJARVIS_DESKTOP_TOKEN")
                    .ok()
                    .filter(|s| {
                        (32..=256).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_graphic())
                    })
                    .ok_or_else(|| novo_account::SafeError::new("unavailable"))?;
                reqwest::Client::builder()
                    .no_proxy()
                    .redirect(reqwest::redirect::Policy::none())
                    .timeout(std::time::Duration::from_secs(23))
                    .build()
                    .map_err(|_| invalid())?
                    .post(if matches!(local, Planner::Openultron) {
                        "http://127.0.0.1:8764/v1/novo/ultron-plan"
                    } else {
                        "http://127.0.0.1:8764/v1/novo/desktop-plan"
                    })
                    .bearer_auth(token)
            } else {
                novo_account::client(25)?
                    .post(format!("{}/api/companion/desktop/plan", access.origin))
                    .header("X-Novo-Device-Id", &access.device_id)
                    .bearer_auth(&access.token)
            };
            let response = request
                .json(&body)
                .send()
                .await
                .map_err(|_| novo_account::SafeError::new("offline"))?;
            novo_account::read_json::<Proposal>(response, 32_768).await
        };
        let plan = tokio::select! {
            result=fetch=>result?,
            _=ticket.cancelled.changed()=>return Err(novo_account::SafeError::new("cancelled")),
        };
        if !shared
            .novo_account
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .accepts(&ticket)
        {
            return Err(novo_account::SafeError::new("cancelled"));
        }
        if plan.steps.len() > 6
            || (plan.steps.is_empty()
                && plan
                    .clarification
                    .as_ref()
                    .is_none_or(|s| s.trim().is_empty() || s.chars().count() > 300))
            || plan
                .clarification
                .as_ref()
                .is_some_and(|s| s.chars().any(char::is_control))
            || (!plan.steps.is_empty() && plan.clarification.is_some())
        {
            return Err(invalid());
        }
        let mut steps = Vec::new();
        let len = plan.steps.len();
        for (index, step) in plan.steps.into_iter().enumerate() {
            let (app, row) = pairs.get(step.app).ok_or_else(invalid)?;
            let current = permissions(&shared, app);
            if ![
                "open", "focus", "minimize", "maximize", "restore", "inspect", "capture",
            ]
            .contains(&step.action.as_str())
                || (if step.action == "open" {
                    !row.open || !current.open
                } else {
                    !row.control || !current.control
                })
                || (["inspect", "capture"].contains(&step.action.as_str())
                    && (!row.read || !current.read || index + 1 != len))
            {
                return Err(invalid());
            }
            if let Some(name) = &step.project_name {
                if index + 1 != len
                    || step.action != "open"
                    || name.trim().is_empty()
                    || name.chars().count() > 120
                    || name
                        .chars()
                        .any(|c| !(c.is_alphanumeric() || [' ', '_', '-', '.'].contains(&c)))
                    || !goal.to_lowercase().contains(&name.to_lowercase())
                {
                    return Err(invalid());
                }
            }
            if step
                .project_query
                .as_ref()
                .is_some_and(|q| q != "pendingTasks" || step.project_name.is_none())
            {
                return Err(invalid());
            }
            steps.push(Step {
                app_id: app.id.clone(),
                app_name: app.name.clone(),
                action: step.action,
                project_name: step.project_name,
                project_query: step.project_query,
            });
        }
        Ok(DesktopProposal {
            steps,
            clarification: plan.clarification,
        })
    }
    .await;
    shared
        .novo_account
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .finish_stream(&ticket);
    result
}
