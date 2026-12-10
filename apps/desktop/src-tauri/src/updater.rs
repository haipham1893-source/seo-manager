//! In-app update (R13).
//!
//! Releases live on GitHub Releases of the app repo (private). The backend looks up the newest release
//! and its `latest.json` asset using the read-only GitHub token from its Vault, and hands us the asset
//! API URL plus the Authorization header through /internal/update-source (guarded by the supervisor
//! token that only this process knows). The Tauri updater then fetches latest.json, downloads the
//! signed installer, verifies the minisign signature against the pubkey in tauri.conf.json and runs it.

use crate::sidecar::Sidecar;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub available: Option<String>,
    pub notes: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Deserialize)]
struct SourceBody {
    source: Option<Source>,
    authorization: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct Source {
    endpoint: String,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

async fn update_source(sc: &Sidecar) -> Result<Option<(url::Url, Option<String>)>, String> {
    let info = sc.info().ok_or("backend_not_ready")?;
    let res = reqwest::Client::new()
        .get(format!("http://127.0.0.1:{}/internal/update-source", info.port))
        .header("x-app-token", &info.token)
        .header("x-supervisor-token", sc.supervisor_token())
        .send()
        .await
        .map_err(err)?;
    let body: SourceBody = res.json().await.map_err(err)?;
    if let Some(e) = body.error {
        return Err(e);
    }
    match body.source {
        None => Ok(None),
        Some(s) => Ok(Some((s.endpoint.parse().map_err(err)?, body.authorization))),
    }
}

async fn find_update(app: &AppHandle, sc: &Sidecar) -> Result<Option<Update>, String> {
    let Some((endpoint, auth)) = update_source(sc).await? else {
        return Ok(None);
    };
    // GitHub's asset API returns the file itself only with this Accept header; the same header is
    // used for latest.json and for the installer download. reqwest drops Authorization when GitHub
    // redirects to its storage host, so the token never leaves api.github.com.
    let mut b = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(err)?
        .header("Accept", "application/octet-stream")
        .map_err(err)?;
    if let Some(a) = auth {
        b = b.header("Authorization", a).map_err(err)?;
    }
    b.build().map_err(err)?.check().await.map_err(err)
}

#[tauri::command]
pub async fn check_update(app: AppHandle, sidecar: State<'_, Arc<Sidecar>>) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let found = find_update(&app, &sidecar).await?;
    Ok(UpdateInfo {
        current,
        available: found.as_ref().map(|u| u.version.clone()),
        notes: found.and_then(|u| u.body),
    })
}

/// Download, stop the backend cleanly (so SQLite is closed), run the installer, relaunch.
#[tauri::command]
pub async fn install_update(app: AppHandle, sidecar: State<'_, Arc<Sidecar>>) -> Result<(), String> {
    let update = find_update(&app, &sidecar).await?.ok_or("no_update")?;
    let mut downloaded: u64 = 0;
    let handle = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = handle.emit("update-progress", Progress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(err)?;
    sidecar.shutdown();
    // On Windows this starts the NSIS installer (passive mode) and exits this process.
    if let Err(e) = update.install(bytes) {
        sidecar.inner().clone().resume();
        return Err(err(e));
    }
    app.restart();
}
