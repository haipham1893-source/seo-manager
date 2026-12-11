mod sidecar;
mod updater;

use sidecar::{BackendInfo, Sidecar};
use std::sync::Arc;
use tauri::{Manager, RunEvent, State};

#[tauri::command]
fn backend_status(sidecar: State<'_, Arc<Sidecar>>) -> sidecar::BackendStatus {
    sidecar.status()
}

#[tauri::command]
fn backend_info(sidecar: State<'_, Arc<Sidecar>>) -> Option<BackendInfo> {
    sidecar.info()
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let launch = sidecar::resolve_launch(app.handle())?;
            let sc = Arc::new(Sidecar::new(launch));
            sc.clone().start();
            app.manage(sc);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![backend_info, backend_status, updater::check_update, updater::install_update])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(sc) = handle.try_state::<Arc<Sidecar>>() {
                sc.shutdown();
            }
        }
    });
}
