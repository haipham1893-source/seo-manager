//! Starts the Node backend as a child process and keeps it alive.
//!
//! Protocol (see apps/backend/src/server.ts):
//! - we pass SEO_APP_TOKEN (random per launch) and SEO_EXIT_ON_STDIN_CLOSE=1;
//! - the backend prints one JSON line {"event":"ready","port":N,"deviceId":"…"} on stdout;
//! - closing its stdin asks it to close the DB cleanly and exit.
//! If it dies, we restart it with backoff; more than MAX_RESTARTS within RESTART_WINDOW stops retrying.

use rand::Rng;
use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const MAX_RESTARTS: usize = 5;
const RESTART_WINDOW: Duration = Duration::from_secs(60);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(5);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendInfo {
    pub port: u16,
    pub token: String,
    pub device_id: String,
    pub restarts: u32,
}

pub struct Launch {
    pub node: PathBuf,
    pub entry: PathBuf,
    pub app_version: String,
    /// Where the backend's stderr goes (crash traces before its own logger starts).
    pub stderr_log: Option<PathBuf>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendStatus {
    pub info: Option<BackendInfo>,
    pub last_error: Option<String>,
    pub restarts: u32,
    pub gave_up: bool,
    pub stderr_log: Option<String>,
}

/// Release: bundled node.exe + bundled backend under the resource dir.
/// Debug: `node` from PATH + apps/backend/dist/server.cjs from the repo.
pub fn resolve_launch(app: &AppHandle) -> Result<Launch, Box<dyn std::error::Error>> {
    let app_version = app.package_info().version.to_string();
    let stderr_log = app.path().app_log_dir().ok().map(|d| d.join("sidecar-stderr.log"));
    if cfg!(debug_assertions) {
        let entry = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../backend/dist/server.cjs");
        return Ok(Launch { node: PathBuf::from("node"), entry, app_version, stderr_log });
    }
    // resource_dir() can be a verbatim path (\\?\C:\...). Node mishandles those when it resolves
    // node_modules, so hand it a plain C:\... path.
    let res = dunce::simplified(&app.path().resource_dir()?).to_path_buf();
    let node = if cfg!(windows) { res.join("node").join("node.exe") } else { res.join("node").join("node") };
    Ok(Launch { node, entry: res.join("backend").join("server.cjs"), app_version, stderr_log })
}

fn random_hex() -> String {
    let bytes: [u8; 32] = rand::rng().random();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub struct Sidecar {
    launch: Launch,
    token: String,
    supervisor_token: String,
    info: Mutex<Option<BackendInfo>>,
    child: Mutex<Option<Child>>,
    stdin: Mutex<Option<ChildStdin>>,
    stopping: AtomicBool,
    restarts: AtomicU32,
    last_error: Mutex<Option<String>>,
    gave_up: AtomicBool,
}

impl Sidecar {
    pub fn new(launch: Launch) -> Self {
        Self {
            launch,
            token: random_hex(),
            supervisor_token: random_hex(),
            info: Mutex::new(None),
            child: Mutex::new(None),
            stdin: Mutex::new(None),
            stopping: AtomicBool::new(false),
            restarts: AtomicU32::new(0),
            last_error: Mutex::new(None),
            gave_up: AtomicBool::new(false),
        }
    }

    /// Known only to this process; lets us read secrets the webview must not see (see updater.rs).
    pub fn supervisor_token(&self) -> &str {
        &self.supervisor_token
    }

    /// Start supervising again after `shutdown` (used when an update install fails).
    pub fn resume(self: Arc<Self>) {
        self.stopping.store(false, Ordering::SeqCst);
        self.gave_up.store(false, Ordering::SeqCst);
        self.start();
    }

    pub fn status(&self) -> BackendStatus {
        BackendStatus {
            info: self.info(),
            last_error: self.last_error.lock().unwrap().clone(),
            restarts: self.restarts.load(Ordering::SeqCst),
            gave_up: self.gave_up.load(Ordering::SeqCst),
            stderr_log: self.launch.stderr_log.as_ref().map(|p| p.display().to_string()),
        }
    }

    pub fn info(&self) -> Option<BackendInfo> {
        self.info.lock().unwrap().clone()
    }

    pub fn start(self: Arc<Self>) {
        thread::spawn(move || {
            let mut recent: Vec<Instant> = Vec::new();
            let mut backoff = Duration::from_millis(500);
            while !self.stopping.load(Ordering::SeqCst) {
                let started = Instant::now();
                if let Err(e) = self.run_once() {
                    eprintln!("[sidecar] {e}");
                    *self.last_error.lock().unwrap() = Some(e);
                }
                if self.stopping.load(Ordering::SeqCst) {
                    break;
                }
                *self.info.lock().unwrap() = None;
                recent.retain(|t| t.elapsed() < RESTART_WINDOW);
                recent.push(Instant::now());
                if recent.len() > MAX_RESTARTS {
                    eprintln!("[sidecar] too many restarts, giving up");
                    self.gave_up.store(true, Ordering::SeqCst);
                    break;
                }
                // A run that lasted a while resets the backoff.
                if started.elapsed() > RESTART_WINDOW {
                    backoff = Duration::from_millis(500);
                }
                thread::sleep(backoff);
                backoff = (backoff * 2).min(Duration::from_secs(10));
                self.restarts.fetch_add(1, Ordering::SeqCst);
            }
        });
    }

    fn run_once(&self) -> Result<(), String> {
        let mut cmd = Command::new(&self.launch.node);
        cmd.arg(&self.launch.entry)
            .env("SEO_APP_TOKEN", &self.token)
            .env("SEO_EXIT_ON_STDIN_CLOSE", "1")
            .env("SEO_SUPERVISOR_TOKEN", &self.supervisor_token)
            .env("SEO_APP_VERSION", &self.launch.app_version)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(self.stderr_target());
        if let Some(dir) = self.launch.entry.parent() {
            cmd.current_dir(dir);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("cannot start backend ({}): {e}", self.launch.node.display()))?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        *self.stdin.lock().unwrap() = child.stdin.take();
        *self.child.lock().unwrap() = Some(child);

        let mut lines = BufReader::new(stdout).lines();
        if let Some(Ok(line)) = lines.next() {
            let v: serde_json::Value = serde_json::from_str(&line).map_err(|e| format!("bad ready line: {e}"))?;
            if v["event"] == "ready" {
                *self.last_error.lock().unwrap() = None;
                *self.info.lock().unwrap() = Some(BackendInfo {
                    port: v["port"].as_u64().unwrap_or(0) as u16,
                    token: self.token.clone(),
                    device_id: v["deviceId"].as_str().unwrap_or_default().to_string(),
                    restarts: self.restarts.load(Ordering::SeqCst),
                });
            } else {
                let msg = v["message"].as_str().map(str::to_string).unwrap_or(line);
                return Err(format!("backend failed to start: {msg}"));
            }
        } else {
            if let Some(mut c) = self.child.lock().unwrap().take() {
                let code = c.wait().ok().and_then(|s| s.code());
                return Err(format!("backend exited before it was ready (exit code {code:?})"));
            }
        }
        // Drain stdout until the process ends.
        for _ in lines {}
        if let Some(mut c) = self.child.lock().unwrap().take() {
            let _ = c.wait();
        }
        Ok(())
    }

    fn stderr_target(&self) -> Stdio {
        let Some(path) = &self.launch.stderr_log else { return Stdio::null() };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        match std::fs::OpenOptions::new().create(true).append(true).open(path) {
            Ok(f) => Stdio::from(f),
            Err(_) => Stdio::null(),
        }
    }

    /// Close stdin so the backend shuts down cleanly; kill it if it does not exit in time.
    pub fn shutdown(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        *self.info.lock().unwrap() = None;
        drop(self.stdin.lock().unwrap().take());
        let deadline = Instant::now() + SHUTDOWN_GRACE;
        loop {
            let mut guard = self.child.lock().unwrap();
            match guard.as_mut() {
                None => return,
                Some(c) => match c.try_wait() {
                    Ok(Some(_)) => return,
                    _ if Instant::now() >= deadline => {
                        let _ = c.kill();
                        return;
                    }
                    _ => {}
                },
            }
            drop(guard);
            thread::sleep(Duration::from_millis(100));
        }
    }
}
