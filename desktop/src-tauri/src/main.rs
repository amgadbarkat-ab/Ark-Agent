// A window, not a console. Release builds on Windows must not open one behind the app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::Mutex;

mod desktop_connection;
mod desktop_host_access;

#[cfg(test)]
mod test_support;

use openbot_desktop_lib::{
    about, acquire, crash_log, deployment, deployment_release, engine, env as openbot_env, harness,
    healthcheck, host_access, install, own_browser, preparation,
    problem::{LeftoverMachine, Problem},
    provider, pull_metrics, quiet, stack, supervise, tray, windows as win,
};

const QUIT_CLEANUP_NOTICE_FILE: &str = ".openbot-quit-cleanup-notice";
const QUIT_MENU_ACCELERATOR: &str = "CmdOrCtrl+KeyQ";
const QUIT_CLEANUP_NOTICE_LIMIT: usize = 16 * 1024;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};

/// What the shell is running, so the window and the tray say the same thing.
#[derive(Default)]
struct Shell {
    /// Session-only local folder authority; shutdown retires it before stopping the API server.
    host_access: Mutex<Option<host_access::HostAccess>>,
    /// What switching on the person's own browser needs, known once the stack has started.
    own_browser_launch: Mutex<Option<own_browser::Config>>,
    /// The person's own browser while it is switched on and running (device control, phase 1).
    own_browser: Mutex<Option<own_browser::OwnBrowser>>,
    /// The two "Let digital employees use my browser" items, tray and window menu, kept in step.
    own_browser_menu: Mutex<Vec<tauri::menu::CheckMenuItem<tauri::Wry>>>,
    /// Named, because a restart policy that cannot say which process died cannot start it again.
    children: Mutex<Vec<(&'static str, std::process::Child)>>,
    /// Native Linux engine API owned by this desktop session, kept through Stop/Start.
    #[cfg(target_os = "linux")]
    podman_api: Mutex<engine::local_api::Service>,
    /// Which run is the current one.
    ///
    /// Stopping and starting again inside two seconds would otherwise leave the previous watcher
    /// alive beside the new one, both answering the same death, and a process restarted twice is
    /// one process and one orphan holding a port.
    generation: std::sync::atomic::AtomicU64,
    /// Cancellation of pending Start is independent of the hosts still serving the previous run.
    start_generation: std::sync::atomic::AtomicU64,
    /// Stop serializes with synchronous startup side effects, never with an async wait.
    startup: Mutex<()>,
    /// A cancelled attempt must finish returning its unpublished children before another starts.
    starting: std::sync::atomic::AtomicBool,
    /// An explicit Stop must survive setup navigation; a new app session may resume again.
    stopped_in_session: std::sync::atomic::AtomicBool,
    /// Quit keeps the event loop alive until one background cleanup attempt finishes.
    quit: std::sync::Arc<QuitState>,
    /// Why the stack stopped, kept for the screen that has not loaded yet.
    ///
    /// Going back to the setup screen is a navigation, and a navigation is a fresh page: React
    /// remounts with no progress and the sentence explaining what happened is lost at the one
    /// moment it is worth reading. Held here instead, and asked for on load.
    last_failure: Mutex<Option<openbot_desktop_lib::problem::Problem>>,
    /// Reading the notification must not make a partially running deployment adoptable again.
    recovery_required: Mutex<Option<RecoveryRequired>>,
    /// An explicit reset remains bound to the engine that found the leftover database.
    leftover_database: Mutex<Option<LeftoverDatabase>>,
    /// Set-up stopped at a machine that was never finished, so its repair may be asked for, and how far
    /// that has got: deleting without a copy is only for one whose copy was tried and could not be kept.
    leftover_machine: Mutex<Option<LeftoverMachine>>,
    selected_root: Mutex<Option<PathBuf>>,
    root: Mutex<Option<PathBuf>>,
    /// The model ArkAgent runs on this computer, when "On this computer" was chosen. Started before
    /// the containers (they are told its address and key) and stopped by Stop and Quit.
    local_model: Mutex<Option<openbot_desktop_lib::local_server::Running>>,
    /// Set by the Cancel button while the model is being downloaded or loaded.
    local_cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
    /// Relays from the Docker bridge to the loopback-only server and model, on Linux. Dropped by Stop.
    bridges: Mutex<Vec<openbot_desktop_lib::bridge::Forwarder>>,
    /// Containers may outlive a failed Start before any host root is published.
    containers: Mutex<Option<ContainerDeployment>>,
    /// Runs the containers' health checks where the engine cannot (Podman on Linux without
    /// systemd, DT Lab 14 Dec 2026). Held while the stack runs; dropped once Compose down succeeds.
    health_checks: Mutex<Option<healthcheck::Poller>>,
    /// A verified down allows a following Stop/Quit to be an idempotent no-op.
    stopped_container_root: Mutex<Option<PathBuf>>,
    /// The configured setup destination, resolved using Tauri's build mode and platform.
    /// WebView2's current URL can still be about:blank during startup; it is never a setup source.
    setup_url: Mutex<Option<String>>,
}

/// The deployment whose Compose up may have created containers, including a partial failure.
/// Independent of the editable selection and host ownership. Change this ownership while
/// holding `Shell::startup`; capture before up and release only after its down succeeds. Keeping
/// it in one record lets shutdown carry further deployment identity without changing host state.
struct ContainerDeployment {
    root: PathBuf,
    address: engine::Address,
}

struct LeftoverDatabase {
    root: PathBuf,
    volume: String,
    address: engine::Address,
}

struct RecoveryRequired {
    root: PathBuf,
    generation: u64,
    connection: Option<openbot_desktop_lib::problem::Connection>,
}

/// Callers serialize eligibility and any navigation with `startup`. A failed Start may advance
/// the host generation while reclaiming survivors; that does not resolve their recovery state.
fn recovery_required(shell: &Shell, root: &Path) -> bool {
    shell
        .recovery_required
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|recovery| {
            recovery.root == root
                && recovery.generation <= shell.generation.load(std::sync::atomic::Ordering::SeqCst)
        })
}

/// Called under `startup` after validating the affected run. Does not retire survivor watchers.
fn mark_recovery_required(shell: &Shell, root: &Path, generation: u64) {
    *shell.recovery_required.lock().unwrap() = Some(RecoveryRequired {
        root: root.to_path_buf(),
        generation,
        connection: None,
    });
}

/// Only completed recovery or deliberate shutdown resolves the condition, never reading a notice.
fn clear_recovery_required(shell: &Shell, root: &Path) {
    let mut recovery = shell.recovery_required.lock().unwrap();
    if recovery
        .as_ref()
        .is_some_and(|recovery| recovery.root == root)
    {
        *recovery = None;
        *shell.last_failure.lock().unwrap() = None;
    }
}

/// One ticket spans the whole initial Start, including deployment and dependency preparation.
/// Stop invalidates it before waiting for synchronous work. A late readiness result cannot mint
/// a replacement ticket or publish itself as a new run.
struct StartAttempt<'a> {
    shell: &'a Shell,
    generation: u64,
}

impl<'a> StartAttempt<'a> {
    fn begin(shell: &'a Shell) -> Result<Self, Problem> {
        use std::sync::atomic::Ordering::SeqCst;
        shell.starting.compare_exchange(false, true, SeqCst, SeqCst).map_err(|_| {
            Problem::plain("ArkAgent is already starting or finishing a cancelled startup. Wait for it to finish, then try again.")
        })?;
        Ok(Self {
            shell,
            generation: shell.start_generation.fetch_add(1, SeqCst) + 1,
        })
    }

    fn require_current(&self) -> Result<(), Problem> {
        if self
            .shell
            .start_generation
            .load(std::sync::atomic::Ordering::SeqCst)
            == self.generation
        {
            Ok(())
        } else {
            Err(Self::cancelled())
        }
    }

    fn lock_current(&self) -> Result<std::sync::MutexGuard<'_, ()>, Problem> {
        let guard = self.shell.startup.lock().unwrap();
        self.require_current()?;
        Ok(guard)
    }

    fn cancelled() -> Problem {
        Problem::plain("ArkAgent startup was cancelled by Stop. Start again when you are ready.")
    }
}

impl Drop for StartAttempt<'_> {
    fn drop(&mut self) {
        self.shell
            .starting
            .store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

#[derive(Serialize, Clone)]
struct Progress {
    step: String,
    ok: bool,
    detail: String,
    running: bool,
    #[serde(rename = "downloadBytes", skip_serializing_if = "Option::is_none")]
    download_bytes: Option<u64>,
    /// When the size of what is being fetched is known, so the panel can draw a bar and a time left.
    #[serde(rename = "downloadTotal", skip_serializing_if = "Option::is_none")]
    download_total: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedModelApiKeys {
    openai: Option<bool>,
    anthropic: Option<bool>,
    compatible: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedModelSessions {
    #[serde(skip_serializing_if = "Option::is_none")]
    google: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    xai: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SavedConfiguration {
    model_api_keys: SavedModelApiKeys,
    model_sessions: SavedModelSessions,
    model: Option<openbot_desktop_lib::saved_intent::ModelIntent>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AlreadyConfigured {
    values: std::collections::BTreeMap<String, String>,
    saved: SavedConfiguration,
    #[serde(skip_serializing_if = "Option::is_none")]
    launch: Option<preparation::Launch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    installation: Option<preparation::Launch>,
    auto_start: bool,
}

struct ReadyRespondingEngine {
    address: engine::Address,
    detail: String,
    installed: Option<String>,
}

/// Return a responding engine only after Compose is present too.
fn ready_responding_engine_after_compose_repair(
    found: engine::EngineStatus,
    install_missing_native: bool,
    mut install_engine: impl FnMut() -> Result<String, Problem>,
    mut detect: impl FnMut() -> engine::EngineStatus,
    mut composes: impl FnMut(&engine::Address) -> bool,
) -> Result<Option<ReadyRespondingEngine>, Problem> {
    if let Some(address) = found.address.clone().filter(|_| found.responding) {
        if composes(&address) {
            return Ok(Some(ReadyRespondingEngine {
                address,
                detail: found.detail,
                installed: None,
            }));
        }
    } else if !install_missing_native {
        return Ok(None);
    }

    let installed = install_engine()?;
    let ready = detect();
    let Some(address) = ready.address.clone().filter(|_| ready.responding) else {
        return Err(Problem::with(
            if install_missing_native {
                "ArkAgent installed the container software, but the engine is not answering. Try again."
            } else {
                "ArkAgent installed Compose, but the container engine is not answering. Try again."
            },
            ready.detail,
        ));
    };
    if !composes(&address) {
        return Err(Problem::plain(acquire::missing_compose(
            address.engine.binary(),
        )));
    }
    Ok(Some(ReadyRespondingEngine {
        address,
        detail: ready.detail,
        installed: Some(installed),
    }))
}

/// The engine ArkAgent opens with, after its own machine was started when it was only stopped.
///
/// A restart of the computer leaves the engine's machine stopped, and so does closing WSL. Opening only
/// looked whether the engine answered, so it failed after every restart, and the one thing that started
/// the machine was Repair installation (Amgad, 24 Dec 2026). Only a machine of ours that exists is
/// started: nothing is installed or made here, and any other reason is reported as before.
fn awake_engine(
    found: engine::EngineStatus,
    machine_exists: impl FnOnce() -> Result<bool, String>,
    start: impl FnOnce() -> acquire::StepOutcome,
    answers: impl FnOnce() -> acquire::StepOutcome,
    look_again: impl FnOnce() -> engine::EngineStatus,
) -> Result<engine::EngineStatus, Problem> {
    if found.responding || !machine_exists().unwrap_or(false) {
        return Ok(found);
    }
    let started = start();
    if !started.ok {
        return Err(started.problem());
    }
    let answering = answers();
    if !answering.ok {
        return Err(answering.problem());
    }
    Ok(look_again())
}

/// Before Start takes its lock: starting the machine can take a minute, and Quit must be heard meanwhile.
async fn wake_engine<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<(), Problem> {
    // Linux runs the engine itself; there is no machine to start.
    if cfg!(target_os = "linux") {
        return Ok(());
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        awake_engine(
            engine::detect(),
            acquire::machine_exists,
            || {
                report_running(&app, "start-machine", "Starting the engine machine.", None);
                let started = acquire::start_machine();
                report(&app, "start-machine", started.ok, started.said.clone());
                started
            },
            || acquire::health_gate(&acquire::address()),
            engine::detect,
        )
        .map(|_| ())
    })
    .await
    .map_err(|error| {
        Problem::with(
            "ArkAgent could not start the software it runs on. Try again.",
            error.to_string(),
        )
    })?
}

fn report<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    step: &str,
    ok: bool,
    detail: impl Into<String>,
) {
    let _ = app.emit(
        "setup:progress",
        Progress {
            step: step.into(),
            ok,
            detail: detail.into(),
            running: false,
            download_bytes: None,
            download_total: None,
        },
    );
}

fn report_running<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    step: &str,
    detail: impl Into<String>,
    download_bytes: Option<u64>,
) {
    let _ = app.emit(
        "setup:progress",
        Progress {
            step: step.into(),
            ok: true,
            detail: detail.into(),
            running: true,
            download_bytes,
            download_total: None,
        },
    );
}

/// A running step whose download size is known: the panel draws a bar and the time left.
fn report_download<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    step: &str,
    detail: impl Into<String>,
    downloaded: u64,
    total: u64,
) {
    let _ = app.emit(
        "setup:progress",
        Progress {
            step: step.into(),
            ok: true,
            detail: detail.into(),
            running: true,
            download_bytes: Some(downloaded),
            download_total: Some(total),
        },
    );
}

fn remember_selected_root(shell: &Shell, root: &Path) {
    *shell.selected_root.lock().unwrap() = Some(root.to_path_buf());
}

fn cleanup_root(shell: &Shell, fallback_root: &Path) -> PathBuf {
    shell
        .root
        .lock()
        .unwrap()
        .clone()
        .or_else(|| {
            shell
                .containers
                .lock()
                .unwrap()
                .as_ref()
                .map(|owned| owned.root.clone())
        })
        .or_else(|| shell.selected_root.lock().unwrap().clone())
        .unwrap_or_else(|| fallback_root.to_path_buf())
}

#[tauri::command]
fn detect_engine() -> engine::EngineStatus {
    engine::detect()
}

#[tauri::command]
fn windows_blocker() -> Result<Option<win::Blocker>, Problem> {
    win::blocker()
}

#[tauri::command]
fn windows_blocker_instruction(blocker: win::Blocker) -> String {
    blocker.instruction().to_string()
}

/// Bring the engine up: create the machine if it is missing, start it, then prove it answers.
///
/// Reported step by step rather than as one result, because these take minutes and a window with
/// nothing moving in it reads as a hang.
#[tauri::command]
async fn prepare_engine(app: tauri::AppHandle) -> Result<engine::EngineStatus, Problem> {
    engine_ready(&app).await?;
    Ok(engine::detect())
}

/// How many container images are fetched at once. Each is its own connection to the registry, and a
/// home connection that cannot be filled by one of them can by four.
const PULLS_AT_ONCE: usize = 4;

/// The app's packages and every container image, fetched at the same time.
///
/// The packages are one job, run on its own thread beside the image workers. The images are pulled by a
/// few workers taking the next one off a shared list, so the total time is the slowest share of the
/// work and not the sum of all of it. The first failure stops the others from starting anything new,
/// and is the one reported; a pull already running is let finish, because stopping one half-way only
/// leaves a partial layer behind.
fn install_in_parallel(
    attempt: &StartAttempt<'_>,
    handle: &tauri::AppHandle,
    root: &Path,
    address: &engine::Address,
    images: &[String],
) -> Result<(), Problem> {
    let failure: std::sync::Mutex<Option<Problem>> = std::sync::Mutex::new(None);
    let fail = |problem: Problem| {
        let mut slot = failure.lock().unwrap();
        if slot.is_none() {
            *slot = Some(problem);
        }
    };
    let stopped = || failure.lock().unwrap().is_some();

    std::thread::scope(|scope| {
        let packages = scope.spawn(|| {
            let result = preparation::install_dependencies_if_needed(root, || {
                report_running(handle, "dependencies", "Preparing the local runtime.", None);
                let bun = install::ensure_bun(root, which_bun())?;
                report_running(
                    handle,
                    "dependencies",
                    "Installing the app's packages.",
                    None,
                );
                Ok(bun)
            });
            if let Err(problem) = result {
                fail(problem);
            }
        });
        // The count is sent as each image starts and finishes, not only with a byte counter: an
        // engine that reports no bytes showed nothing moving for 25 minutes (DT Lab, #109).
        let pulled = pull_metrics::pull_all(
            images,
            PULLS_AT_ONCE,
            || {
                if stopped() {
                    return Err(Problem::plain("stopped"));
                }
                attempt.require_current()
            },
            |image, on_bytes| pull_metrics::pull_image(address, image, on_bytes, |_| {}),
            |progress| report_running(handle, "images", progress.detail(), progress.bytes),
        );
        if let Err(problem) = pulled {
            fail(problem);
        }
        let _ = packages.join();
    });
    match failure.into_inner().unwrap() {
        Some(problem) => Err(problem),
        None => Ok(()),
    }
}

/// Complete all local software acquisition before either authentication screen is available.
#[tauri::command]
async fn prepare_installation(
    app: tauri::AppHandle,
    root: String,
    harness: Option<harness::HarnessChoice>,
) -> Result<(), Problem> {
    let root = stack::root_from(&root);
    tauri::async_runtime::spawn_blocking(move || {
        let shell = app.state::<Shell>();
        let attempt = StartAttempt::begin(&shell)?;
        {
            let shell = app.state::<Shell>();
            let _startup = attempt.lock_current()?;
            if shell.containers.lock().unwrap().is_some() || shell.root.lock().unwrap().is_some() {
                return Err(Problem::plain(
                    "Stop ArkAgent before changing its local installation.",
                ));
            }
            remember_selected_root(&shell, &root);
        }
        let address = tauri::async_runtime::block_on(engine_ready(&app))?.pin()?;
        attempt.require_current()?;
        tauri::async_runtime::block_on(deployment_ready(&app, &root))?;
        let picked = harness::picked(harness.as_ref(), &root).map_err(Problem::from)?;
        let handle = app.clone();
        let _startup = attempt.lock_current()?;
        if preparation::require(&root, Some(&harness), &address).is_ok() {
            preparation::save_selected_root(
                &app.path()
                    .app_config_dir()
                    .map_err(|e| Problem::from(e.to_string()))?,
                &root,
            )?;
            report(
                &handle,
                "installation",
                true,
                "Local software is already installed.",
            );
            return Ok(());
        }
        preparation::invalidate(&root)?;
        if let Some(problem) = stack::deployment_problem(&root) {
            return Err(Problem::from(problem));
        }
        // The images to fetch are worked out first, so the two long jobs below can run side by side:
        // the app's packages come from one place and the container images from another, and waiting for
        // one before starting the other is most of why a first install took half an hour.
        report_running(
            &handle,
            "images",
            "Checking which local software to download.",
            None,
        );
        let settings = preparation::image_settings(&root, picked.as_ref())?;
        let installed = picked
            .as_ref()
            .and_then(|picked| picked.installed_port())
            .is_some();
        let mut images = stack::installation_images(&address, &root, installed, &settings)?;
        images.sort();
        images.dedup();
        report_running(
            &handle,
            "dependencies",
            "Preparing the app's dependencies.",
            None,
        );
        install_in_parallel(&attempt, &handle, &root, &address, &images)?;
        report(
            &handle,
            "dependencies",
            true,
            "The app's dependencies are installed.",
        );
        report(
            &handle,
            "images",
            true,
            format!(
                "Local software is downloaded ({}/{}).",
                images.len(),
                images.len()
            ),
        );
        report_running(&handle, "installation", "Finishing installation.", None);
        attempt.require_current()?;
        preparation::complete(&root, harness.as_ref(), images, &address)?;
        preparation::save_selected_root(
            &app.path()
                .app_config_dir()
                .map_err(|e| Problem::from(e.to_string()))?,
            &root,
        )?;
        report(
            &handle,
            "installation",
            true,
            "Local software is installed. Continue to sign in.",
        );
        Ok::<(), Problem>(())
    })
    .await
    .map_err(|error| {
        Problem::with(
            "The local installation did not finish. Try again.",
            error.to_string(),
        )
    })?
}

/// An engine that can run a container: installed, its machine up, and answering.
///
/// Called only by local installation. Authentication and launch check the prepared assets and
/// never invoke acquisition or repair from inside a sign-in operation.
///
/// Reported step by step rather than as one result, because these take minutes and a window with
/// nothing moving in it reads as a hang.
async fn engine_ready(app: &tauri::AppHandle) -> Result<engine::Address, Problem> {
    report_running(app, "engine", "Checking the software ArkAgent needs.", None);
    let found = engine::detect();
    let root = stack::default_root();
    let existing = tauri::async_runtime::spawn_blocking(move || {
        ready_responding_engine_after_compose_repair(
            found,
            cfg!(target_os = "linux"),
            || install::install_engine(&root),
            engine::detect,
            engine::Address::composes,
        )
    })
    .await
    .map_err(|error| {
        Problem::with(
            "ArkAgent could not check the software it runs on. Try again.",
            format!("the engine check did not run: {error}"),
        )
    })?;
    match existing {
        Ok(Some(ready)) => {
            if let Some(installed) = ready.installed {
                report(app, "install-engine", true, installed);
            }
            #[cfg(target_os = "linux")]
            {
                let handle = app.clone();
                let address = ready.address.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let shell = handle.state::<Shell>();
                    let _startup = shell.startup.lock().unwrap();
                    ensure_linux_podman_api(&shell, &address)
                })
                .await
                .map_err(|error| {
                    Problem::with(
                        "ArkAgent could not start its container service.",
                        error.to_string(),
                    )
                })??;
            }
            report(app, "engine", true, ready.detail);
            return Ok(ready.address);
        }
        Ok(None) => {}
        Err(problem) => {
            report(app, "install-engine", false, problem.said.clone());
            return Err(problem);
        }
    }

    // Fetch and install an engine when there is none, and the Compose provider Podman ships
    // without either way. Nobody is sent to a download page: see `install.rs`.
    //
    // On a blocking thread for the reason the deployment fetch is: a blocking HTTP client dropped
    // inside an async context panics the worker instead of returning an error, and the window
    // survives that with a step that never ends.
    report_running(
        app,
        "install-engine",
        "Looking for the software ArkAgent runs on.",
        None,
    );
    let installed = tauri::async_runtime::spawn_blocking(move || {
        install::install_engine_observed(&stack::default_root(), |_| {})
    })
    .await
    .map_err(|error| {
        Problem::with(
            "ArkAgent could not install the software it needs. Try again.",
            format!("the install task did not run: {error}"),
        )
    })?;
    match installed {
        Ok(said) => {
            report(app, "install-engine", true, said);
        }
        Err(problem) => {
            report(app, "install-engine", false, problem.said.clone());
            return Err(problem);
        }
    }

    // One at a time, and each only if the last one worked. Written as a loop over an array once,
    // which ran all three before the first was checked: a failed `machine init` was still followed
    // by `machine start`.
    report_running(app, "create-machine", "Preparing the engine machine.", None);
    let created = acquire::create_machine(4, 6144, 60);
    report(app, "create-machine", created.ok, created.said.clone());
    if !created.ok {
        let mut problem = created.problem();
        problem.set_up_before = problem.leftover_machine.is_some() && set_up_before(app);
        *app.state::<Shell>().leftover_machine.lock().unwrap() = problem.leftover_machine;
        return Err(problem);
    }
    *app.state::<Shell>().leftover_machine.lock().unwrap() = None;

    report_running(app, "start-machine", "Starting the engine machine.", None);
    let started = acquire::start_machine();
    report(app, "start-machine", started.ok, started.said.clone());
    if !started.ok {
        return Err(started.problem());
    }

    report_running(
        app,
        "health-gate",
        "Waiting for the engine to answer.",
        None,
    );
    let gate = acquire::health_gate(&acquire::address());
    report(app, "health-gate", gate.ok, gate.said.clone());
    if !gate.ok {
        return Err(gate.problem());
    }

    let ready = engine::detect();
    let address = ready
        .address
        .clone()
        .filter(|_| ready.responding)
        .ok_or_else(|| {
            Problem::with(
                "ArkAgent set up the software it runs on, but it is still not answering. Try again.",
                ready.detail,
            )
        })?;
    report(app, "engine", true, "The container engine is answering.");
    Ok(address)
}

/// Called while holding startup so Quit cannot retire the service during its acquisition.
#[cfg(target_os = "linux")]
fn ensure_linux_podman_api(shell: &Shell, address: &engine::Address) -> Result<(), Problem> {
    if !matches!(*shell.quit.phase.lock().unwrap(), QuitPhase::Idle) {
        return Err(Problem::plain(
            "ArkAgent is quitting. Start it again to continue.",
        ));
    }
    shell
        .podman_api
        .lock()
        .unwrap()
        .ensure(&address.pin()?, &stack::default_root())
}

/// Install the latest published deployment on first use, then keep its recorded version.
///
/// Local preparation fetches the manifest needed by both launch and plan sign-in images.
/// An installed deployment keeps its exact tag without consulting GitHub again.
async fn deployment_ready<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    root: &Path,
) -> Result<(), Problem> {
    report_running(app, "deployment", "Checking the ArkAgent release.", None);
    // Both release discovery and downloading use blocking HTTP. Keeping them in a blocking task
    // avoids dropping reqwest's runtime inside this async context.
    let target = root.to_path_buf();
    let handle = app.clone();
    let version = tauri::async_runtime::spawn_blocking(move || {
        let version = deployment_release::resolve_version(&target)?;
        // The second condition replaces a copy laid down from GitHub's archive of the tag, which
        // carries no pre-built web app: same version, so the stamp alone would keep it.
        if deployment::needs_fetch(&target, &version) || deployment::lacks_prebuilt_app(&target) {
            report_running(
                &handle,
                "deployment",
                format!("Downloading ArkAgent {version}."),
                None,
            );
            deployment::fetch(&target, &version)?;
        }
        // Only the release's own code runs (source_lock.rs): files that differ are put back first.
        let restored = deployment::ensure_untouched(&target)?;
        if restored > 0 {
            eprintln!("{restored} of ArkAgent's own files were changed and have been put back.");
        }
        Ok::<_, String>(version)
    })
    .await
    .map_err(|error| format!("the download did not run: {error}"))
    .and_then(|result| result)
    .map_err(|error| {
        report(app, "deployment", false, error.clone());
        Problem::with(
            "ArkAgent could not download what it needs to run. Check the internet \
             connection and try again.",
            error,
        )
    })?;
    report(
        app,
        "deployment",
        true,
        format!("{version} in {}", root.display()),
    );
    Ok(())
}

/// What the model screen chose, as the window sends it.
///
/// Deliberately not the same type as `ModelCredential`: this is whatever arrived over the bridge,
/// and turning it into a credential is a conversion that can fail. Accepting the credential type
/// directly would make an impossible combination representable at the boundary.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChosenModel {
    provider: String,
    login: String,
    api_key: Option<String>,
    base_url: Option<String>,
    container_base_url: Option<String>,
    model: Option<String>,
    /// A saved credential/session indicator chosen in the window. The value is resolved here.
    saved: Option<bool>,
}

impl ChosenModel {
    fn into_credential(self, root: &Path) -> Result<openbot_env::ModelCredential, Problem> {
        self.into_credential_with(root, saved_secret)
    }

    fn into_credential_with(
        self,
        root: &Path,
        mut saved_secret: impl FnMut(&Path, &str) -> Result<String, Problem>,
    ) -> Result<openbot_env::ModelCredential, Problem> {
        let given = |value: Option<String>| value.unwrap_or_default().trim().to_string();
        let saved = self.saved.unwrap_or(false);
        match (self.provider.as_str(), self.login.as_str()) {
            ("google" | "xai", "oauth") => {
                let saved = openbot_desktop_lib::provider_oauth::read(root, &self.provider)
                    .map_err(Problem::plain)?;
                let model = given(self.model);
                if model.is_empty() { return Err("Choose a model for this provider.".into()); }
                Ok(openbot_env::ModelCredential::ProviderOAuth {
                    provider: self.provider,
                    path: root.join(openbot_desktop_lib::provider_oauth::FILE).to_string_lossy().into_owned(),
                    proxy_token: saved.proxy_token,
                    model,
                })
            }
            ("openai", "api-key") => {
                let api_key = if saved {
                    saved_secret(root, "OPENAI_API_KEY")?
                } else {
                    given(self.api_key)
                };
                if saved && api_key.is_empty() {
                    return Err("That saved OpenAI API key is no longer available.".into());
                }
                Ok(openbot_env::ModelCredential::OpenAi { api_key })
            }
            ("anthropic", "api-key") => {
                let api_key = if saved {
                    saved_secret(root, "ANTHROPIC_API_KEY")?
                } else {
                    given(self.api_key)
                };
                if saved && api_key.is_empty() {
                    return Err("That saved Anthropic API key is no longer available.".into());
                }
                Ok(openbot_env::ModelCredential::Anthropic { api_key })
            }
            ("openai-compatible", "endpoint") => {
                let base_url = given(self.base_url);
                if !reqwest::Url::parse(&base_url)
                    .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
                {
                    return Err(
                        "Enter a valid http:// or https:// address for your model endpoint.".into(),
                    );
                }
                let container_base_url = given(self.container_base_url);
                if !container_base_url.is_empty()
                    && !reqwest::Url::parse(&container_base_url)
                        .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
                {
                    return Err(
                        "Enter a valid http:// or https:// address for the container model endpoint.".into(),
                    );
                }
                let model = given(self.model);
                if model.is_empty() {
                    return Err("Enter the model name your endpoint serves.".into());
                }
                let api_key = if saved {
                    use openbot_desktop_lib::saved_intent::{
                        compatible_key_from_record, SavedIntent, COMPATIBLE_CREDENTIAL,
                    };
                    if !SavedIntent::read(root).has_compatible_key_for(&base_url) {
                        return Err("That saved endpoint key does not belong to this address. Enter its API key again.".into());
                    }
                    let record = saved_secret(root, COMPATIBLE_CREDENTIAL)?;
                    compatible_key_from_record(&base_url, &record)?
                } else {
                    given(self.api_key)
                };
                Ok(openbot_env::ModelCredential::Compatible {
                    base_url,
                    container_base_url: (!container_base_url.is_empty())
                        .then_some(container_base_url),
                    api_key,
                    model,
                })
            }
            // "On this computer". The window sends only the choice; the address and key are the running
            // model's own and are filled in by `start_local_model` just before this is read. A choice
            // that arrives without them has not been through that and is refused, rather than
            // pointed at whatever address the window might have supplied.
            ("local", "managed") => {
                let (Some(base_url), Some(api_key), Some(model)) = (
                    self.base_url.filter(|value| !value.is_empty()),
                    self.api_key.filter(|value| !value.is_empty()),
                    self.model.filter(|value| !value.is_empty()),
                ) else {
                    return Err("The model on this computer is not running.".into());
                };
                Ok(openbot_env::ModelCredential::Local {
                    base_url,
                    container_base_url: self.container_base_url.filter(|value| !value.is_empty()),
                    api_key,
                    model,
                })
            }
            (provider, login) => Err(format!(
                "{provider} cannot be connected by {login}, which is not a way in that screen offers."
            )
            .into()),
        }
    }
}

impl ChosenModel {
    /// "On this computer": ArkAgent runs the model itself.
    fn is_local(&self) -> bool {
        self.provider == "local" && self.login == "managed"
    }
}

/// Stop the model this app is running, if it is. Safe to call when there is none.
fn stop_local_model(shell: &Shell, root: &Path) {
    // The relays point at the model and the server, which are going away with it.
    shell.bridges.lock().unwrap().clear();
    if let Some(mut running) = shell.local_model.lock().unwrap().take() {
        running.stop(root);
    }
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalModelProgress {
    /// `engine` or `model`.
    stage: openbot_desktop_lib::local_setup::Stage,
    downloaded: u64,
    total: u64,
}

/// Progress of the download, to the window, at most a few times a second: the model is gigabytes and
/// the stream calls back for every chunk.
fn local_model_progress_sink<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> impl FnMut(openbot_desktop_lib::local_setup::Stage, openbot_desktop_lib::local_model::Progress)
{
    let app = app.clone();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
    move |stage, progress| {
        let finished = progress.downloaded >= progress.total;
        if !finished && last.elapsed() < std::time::Duration::from_millis(250) {
            return;
        }
        last = std::time::Instant::now();
        let _ = app.emit(
            "local-model:progress",
            LocalModelProgress {
                stage,
                downloaded: progress.downloaded,
                total: progress.total,
            },
        );
    }
}

/// What the "On this computer" row shows before anything is downloaded.
#[tauri::command]
async fn local_model_plan(
    root: String,
    model: Option<String>,
) -> Result<openbot_desktop_lib::local_setup::Plan, openbot_desktop_lib::problem::Problem> {
    let root = stack::root_from(&root);
    tauri::async_runtime::spawn_blocking(move || {
        openbot_desktop_lib::local_setup::plan(&root, model.as_deref())
    })
    .await
    .map_err(|error| {
        Problem::with(
            "ArkAgent could not look at this computer.",
            error.to_string(),
        )
    })?
}

/// Download what the model needs, with progress, so the person watches it on the model screen and
/// not as a long pause after pressing Start. Start does this too, instantly, when it is already here.
#[tauri::command]
async fn local_model_prepare<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    root: String,
    model: Option<String>,
) -> Result<(), openbot_desktop_lib::problem::Problem> {
    let root = stack::root_from(&root);
    let cancel = app.state::<Shell>().local_cancel.clone();
    cancel.store(false, std::sync::atomic::Ordering::SeqCst);
    let mut sink = local_model_progress_sink(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let machine = openbot_desktop_lib::local_model::detect()?;
        openbot_desktop_lib::local_setup::prepare(
            &root,
            &machine,
            model.as_deref(),
            &cancel,
            &mut sink,
        )
        .map(|_| ())
    })
    .await
    .map_err(|error| Problem::with("ArkAgent could not get the model ready.", error.to_string()))?
}

/// How much of an unfinished model download is kept on this computer, for the AI page to say.
#[tauri::command]
async fn local_model_unfinished(root: String) -> u64 {
    openbot_desktop_lib::local_setup::unfinished_bytes(&stack::root_from(&root))
}

/// Delete an unfinished model download, when the person asks for it on the AI page.
#[tauri::command]
async fn local_model_discard(root: String) -> Result<(), Problem> {
    openbot_desktop_lib::local_setup::discard_unfinished(&stack::root_from(&root))
}

/// Ask the download, or the start of the model, to stop. It has stopped when `local_model_prepare` or
/// `start_stack`, whichever was running it, answers.
#[tauri::command]
fn local_model_cancel<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    app.state::<Shell>()
        .local_cancel
        .store(true, std::sync::atomic::Ordering::SeqCst);
}

/// Get the model on this computer ready and running, and describe it as a model choice the rest of Start
/// can use like any other.
async fn start_local_model<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    root: &Path,
    requested: Option<String>,
) -> Result<ChosenModel, Problem> {
    let shell = app.state::<Shell>();
    let cancel = shell.local_cancel.clone();
    cancel.store(false, std::sync::atomic::Ordering::SeqCst);
    // One model at a time: a restart replaces the previous run's, rather than loading a second.
    stop_local_model(&shell, root);
    report_running(app, "model", "Getting the model ready.", None);
    let logs = root.join(".logs");
    let work_root = root.to_path_buf();
    let mut sink = local_model_progress_sink(app);
    let announce = app.clone();
    let (running, note) = tauri::async_runtime::spawn_blocking(move || {
        let machine = openbot_desktop_lib::local_model::detect()?;
        let prepared = openbot_desktop_lib::local_setup::prepare(
            &work_root,
            &machine,
            requested.as_deref(),
            &cancel,
            &mut |stage, progress| {
                if progress.downloaded < progress.total {
                    report_download(
                        &announce,
                        "model",
                        match stage {
                            openbot_desktop_lib::local_setup::Stage::Engine => {
                                "Getting the program that runs the model."
                            }
                            openbot_desktop_lib::local_setup::Stage::Model => {
                                "Downloading the model. This happens once."
                            }
                        },
                        progress.downloaded,
                        progress.total,
                    );
                }
                sink(stage, progress);
            },
        )?;
        report_running(
            &announce,
            "model",
            "Starting the model. Reading it from disk can take up to a minute.",
            None,
        );
        let running =
            openbot_desktop_lib::local_setup::start(&work_root, &logs, &prepared, &cancel)?;
        // Timed once more as it will be used, so a model that is slow here says so (DT Lab, #83).
        // Here, inside the blocking task, because the client that asks is a blocking one.
        let note = openbot_desktop_lib::local_setup::slow_note(
            prepared.model,
            openbot_desktop_lib::local_setup::measure(&running),
        );
        Ok::<_, Problem>((running, note))
    })
    .await
    .map_err(|error| Problem::with("ArkAgent could not start the model.", error.to_string()))??;
    report(
        app,
        "model",
        true,
        note.as_deref()
            .unwrap_or("The model is running on this computer."),
    );
    let chosen = ChosenModel {
        provider: "local".into(),
        login: "managed".into(),
        api_key: Some(running.api_key.clone()),
        base_url: Some(running.base_url()),
        container_base_url: Some(running.container_base_url()),
        model: Some(running.alias.clone()),
        saved: None,
    };
    *shell.local_model.lock().unwrap() = Some(running);
    Ok(chosen)
}

fn start_stack_credential(
    root: &Path,
    model: ChosenModel,
) -> Result<openbot_env::ModelCredential, Problem> {
    model
        .into_credential(root)
        .map_err(|problem| problem.connection(openbot_desktop_lib::problem::Connection::Model))
}

#[cfg(test)]
fn start_stack_credential_with(
    root: &Path,
    model: ChosenModel,
    saved_secret: impl FnMut(&Path, &str) -> Result<String, Problem>,
) -> Result<openbot_env::ModelCredential, Problem> {
    model
        .into_credential_with(root, saved_secret)
        .map_err(|problem| problem.connection(openbot_desktop_lib::problem::Connection::Model))
}

fn saved_secret(root: &Path, key: &str) -> Result<String, Problem> {
    openbot_desktop_lib::vault::already_given_no_ui(root, &root.join(".env"), &[key])
        .map(|found| found.get(key).cloned().unwrap_or_default())
}

fn require_existing_encryption_key(
    root: &Path,
    secrets: &std::collections::BTreeMap<String, String>,
    existing_postgres_volume: impl FnOnce() -> Result<bool, Problem>,
) -> Result<(), Problem> {
    if secrets
        .get("KEY_ENCRYPTION_KEY")
        .is_some_and(|value| openbot_env::usable_encryption_key(value))
    {
        return Ok(());
    }
    let configured = openbot_desktop_lib::saved_intent::SavedIntent::read(root)
        .model
        .is_some()
        || openbot_env::already_set(&root.join(".env"), &["DATABASE_URL"])
            .contains_key("DATABASE_URL");
    // A reinstall can remove every root-local marker and secret while Compose keeps its volume.
    // Only a verified fresh database may receive a newly minted encryption key.
    if configured || existing_postgres_volume()? {
        return Err(Problem::plain(
            "This installation's saved encryption key is missing, invalid, or public. Restore its original private key from backup, or get help preserving its saved data. ArkAgent will not replace the key automatically.",
        ));
    }
    Ok(())
}

fn require_existing_encryption_key_with_recovery(
    root: &Path,
    secrets: &stack::Secrets,
    existing_postgres_volume: impl FnOnce() -> Result<bool, Problem>,
    resettable_volume: impl FnOnce() -> Result<Option<String>, Problem>,
) -> Result<(), Problem> {
    let mut volume_exists = false;
    require_existing_encryption_key(root, secrets, || {
        volume_exists = existing_postgres_volume()?;
        Ok(volume_exists)
    })
    .map_err(|mut problem| {
        // A failed probe is not proof of an existing volume. Configured roots never reach here.
        if volume_exists {
            let recovery = fresh_root_without_encryption_key(root, secrets).and_then(|fresh| {
                if fresh {
                    resettable_volume()
                } else {
                    Ok(None)
                }
            });
            match recovery {
                Ok(volume) => {
                    if volume.is_some() {
                        problem.said = "ArkAgent found a database from a previous installation, but its encryption key is unavailable. Restore the original key to keep its saved data, or reset the leftover database to start fresh.".into();
                    }
                    problem.database_reset = volume;
                }
                Err(verification) => {
                    problem.detail = Some(match verification.detail {
                        Some(detail) => format!("{}\n{detail}", verification.said),
                        None => verification.said,
                    });
                }
            }
        }
        problem
    })
}

/// Destructive recovery needs positive evidence that root metadata is readable and unconfigured.
/// The ordinary startup guard keeps its existing behavior when metadata is unknown.
fn fresh_root_without_encryption_key(
    root: &Path,
    secrets: &stack::Secrets,
) -> Result<bool, Problem> {
    if secrets
        .get("KEY_ENCRYPTION_KEY")
        .is_some_and(|key| openbot_env::usable_encryption_key(key))
    {
        return Ok(false);
    }
    let unknown = || {
        Problem::plain("ArkAgent could not verify that this is an unconfigured installation. Its leftover database cannot be reset here.")
    };
    let settings = openbot_env::read_already_set(&root.join(".env"), &["DATABASE_URL"])
        .map_err(|_| unknown())?;
    if settings.contains_key("DATABASE_URL") {
        return Ok(false);
    }
    use openbot_desktop_lib::saved_intent::{SavedIntent, FILE};
    match std::fs::read(root.join(FILE)) {
        Ok(bytes) => {
            let record: serde_json::Value =
                serde_json::from_slice(&bytes).map_err(|_| unknown())?;
            if record["version"].as_u64() != Some(1) {
                return Err(unknown());
            }
            let intent: SavedIntent = serde_json::from_value(record).map_err(|_| unknown())?;
            Ok(intent.model.is_none())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(true),
        Err(_) => Err(unknown()),
    }
}

fn reset_leftover_database_with(
    shell: &Shell,
    root: &Path,
    volume: &str,
    confirmed: bool,
    read_secrets: impl FnOnce() -> Result<stack::Secrets, Problem>,
    reset: impl FnOnce(&engine::Address, &stack::Secrets) -> Result<(), Problem>,
) -> Result<(), Problem> {
    if !confirmed {
        return Err(Problem::plain("Confirm that you want to permanently delete the leftover database before resetting it."));
    }
    let attempt = StartAttempt::begin(shell)?;
    let _startup = attempt.lock_current()?;
    if shell.containers.lock().unwrap().is_some()
        || shell.root.lock().unwrap().is_some()
        || !shell.children.lock().unwrap().is_empty()
    {
        return Err(Problem::plain("ArkAgent still owns running services. Choose Stop ArkAgent before resetting a leftover database."));
    }
    if shell
        .selected_root
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|selected| selected != root)
    {
        return Err(Problem::plain("The selected installation changed. Try Start again before resetting its leftover database."));
    }
    let address = shell.leftover_database.lock().unwrap().as_ref()
        .filter(|offer| offer.root == root && offer.volume == volume)
        .map(|offer| offer.address.clone())
        .ok_or_else(|| Problem::plain("The leftover database reset offer is no longer current. Try Start again before confirming a reset."))?;
    let secrets = read_secrets()?;
    if !fresh_root_without_encryption_key(root, &secrets)? {
        return Err(Problem::plain("This installation is already configured or has its original encryption key. Its database cannot be reset here."));
    }
    reset(&address, &secrets)?;
    *shell.leftover_database.lock().unwrap() = None;
    Ok(())
}

#[tauri::command]
async fn reset_leftover_database<R: tauri::Runtime>(
    root: String,
    volume: String,
    confirmed: bool,
    app: tauri::AppHandle<R>,
) -> Result<(), Problem> {
    let root = stack::root_from(&root);
    let shell = app.state::<Shell>();
    reset_leftover_database_with(
        &shell,
        &root,
        &volume,
        confirmed,
        || {
            openbot_desktop_lib::vault::already_given_no_ui(
                &root,
                &root.join(".env"),
                &openbot_env::MINTED[..],
            )
        },
        |address, secrets| stack::reset_leftover_database(address, &root, secrets, &volume),
    )
}

/// Whether an installation has been completed on this computer, in this Windows account. The note of it is
/// written after the engine's machine worked and is outside ArkAgent's folder, so it outlives both.
fn set_up_before<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    app.path()
        .app_config_dir()
        .is_ok_and(|config| preparation::selected_root(&config).is_some())
}

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct RepairedMachine {
    /// Where the copy is, when one was kept.
    copy: Option<PathBuf>,
}

/// Only what set-up itself just ran into, only with the person's yes, and never beside services that run.
fn repair_leftover_machine_with(
    shell: &Shell,
    confirmed: bool,
    without_copy: bool,
    repair: impl FnOnce() -> Result<Option<PathBuf>, Problem>,
) -> Result<RepairedMachine, Problem> {
    if !confirmed {
        return Err(Problem::plain(
            "Confirm that ArkAgent may clear the unfinished set-up first.",
        ));
    }
    let attempt = StartAttempt::begin(shell)?;
    let _startup = attempt.lock_current()?;
    if shell.containers.lock().unwrap().is_some()
        || shell.root.lock().unwrap().is_some()
        || !shell.children.lock().unwrap().is_empty()
    {
        return Err(Problem::plain(
            "ArkAgent is running. Choose Stop ArkAgent before clearing an unfinished set-up.",
        ));
    }
    let mut found = shell.leftover_machine.lock().unwrap();
    if found.is_none() {
        return Err(Problem::plain(
            "There is no unfinished set-up to clear now. Try again.",
        ));
    }
    // The window asks in this order. This is what makes it so.
    if without_copy && *found != Some(LeftoverMachine::CopyFailed) {
        return Err(Problem::plain(
            "ArkAgent tries to keep a copy first. Nothing was deleted.",
        ));
    }
    // Quit waits for this as it does for making a machine: it is the same machine.
    let Some(_step) = acquire::MACHINE_WORK.begin() else {
        return Err(Problem::plain(
            "ArkAgent is closing. Open it again to go on with the set-up.",
        ));
    };
    let copy = repair().inspect_err(|problem| {
        if problem.leftover_machine.is_some() {
            *found = problem.leftover_machine;
        }
    })?;
    *found = None;
    Ok(RepairedMachine { copy })
}

/// The copy a repair kept, while it is still on this computer: also after ArkAgent was closed and opened.
#[tauri::command]
fn kept_machine_copy() -> Option<PathBuf> {
    openbot_desktop_lib::machine_repair::kept_copy()
}

/// Delete that copy. What the window sends is checked to be one, in the one folder they are kept in.
#[tauri::command]
async fn delete_machine_copy(copy: PathBuf) -> Result<Option<PathBuf>, Problem> {
    tauri::async_runtime::spawn_blocking(move || {
        openbot_desktop_lib::machine_repair::delete_copy(&copy)?;
        Ok(openbot_desktop_lib::machine_repair::kept_copy())
    })
    .await
    .map_err(|error| Problem::from(error.to_string()))?
}

#[tauri::command]
async fn repair_leftover_machine<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    confirmed: bool,
    without_copy: bool,
) -> Result<RepairedMachine, Problem> {
    tauri::async_runtime::spawn_blocking(move || {
        let shell = app.state::<Shell>();
        repair_leftover_machine_with(&shell, confirmed, without_copy, || {
            if !cfg!(target_os = "windows") {
                return Err(Problem::plain(
                    "There is no unfinished set-up to clear now. Try again.",
                ));
            }
            openbot_desktop_lib::machine_repair::repair(without_copy, &mut |doing| {
                report_running(&app, "create-machine", doing, None)
            })
        })
        .map_err(|mut problem| {
            problem.set_up_before = problem.leftover_machine.is_some() && set_up_before(&app);
            problem
        })
    })
    .await
    .map_err(|error| {
        Problem::with(
            "Windows did not let ArkAgent clear the unfinished part. Restart the computer and try again.",
            error.to_string(),
        )
    })?
}

/// How long Quit waits for the engine's machine to be made. A first set-up downloads it, so minutes; and
/// a download that has stalled must not keep the app from closing for ever.
const FINISH_MACHINE_WITHIN: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// Before anything is stopped: the step that makes or starts the engine's machine is let finish, and the
/// person is shown what is being waited for, in the window, wherever they pressed Quit.
fn finish_machine_step<R: tauri::Runtime>(app: &tauri::AppHandle<R>, work: &acquire::MachineWork) {
    let finished = work.close(FINISH_MACHINE_WITHIN, || {
        report_running(
            app,
            "quit",
            "Finishing one step of the set-up first, so that it is not left half done. ArkAgent closes by itself after it. Leave the computer on.",
            None,
        );
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    });
    if !finished {
        eprintln!("[exit] the engine's machine was still being prepared at the limit");
    }
}

/// Write the `.env`, raise the containers, migrate, then start the three host processes.
#[tauri::command]
#[allow(
    clippy::too_many_arguments,
    reason = "These named fields preserve the existing Tauri IPC contract."
)]
async fn start_stack<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    root: String,
    model: ChosenModel,
    // The row the person picked, with the address only for the bring-your-own row.
    harness: Option<harness::HarnessChoice>,
    // Both registers on the way out: see `problem.rs`. Anything that still returns a bare string
    // converts to the plain half, so a path without its own sentence reads as it always did.
) -> Result<(), openbot_desktop_lib::problem::Problem> {
    let root = stack::root_from(&root);
    let local = model.is_local();
    let result = start_stack_inner(app.clone(), root.clone(), model, harness).await;
    // A model that was started for a Start that then failed is several gigabytes held for nothing.
    // Its row says so, because it said "running" a moment ago and nothing is running now.
    if local && result.is_err() {
        let stopped = app.state::<Shell>().local_model.lock().unwrap().is_some();
        stop_local_model(&app.state::<Shell>(), &root);
        if stopped {
            report(
                &app,
                "model",
                false,
                "The model was stopped, because ArkAgent did not finish starting.",
            );
        }
    }
    result
}

#[allow(
    clippy::too_many_arguments,
    reason = "Mirror the command fields while testing startup with a resolved root."
)]
async fn start_stack_inner<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    root: PathBuf,
    model: ChosenModel,
    harness: Option<harness::HarnessChoice>,
) -> Result<(), Problem> {
    let shell = app.state::<Shell>();
    let attempt = StartAttempt::begin(&shell)?;
    {
        let _startup = attempt.lock_current()?;
        if shell
            .containers
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|owned| owned.root != root)
        {
            return Err(Problem::plain(
                "ArkAgent still has services from another installation to stop. Choose Stop ArkAgent before starting in a different folder.",
            ));
        }
        // A rejected concurrent Start must not replace the accepted attempt's selection.
        remember_selected_root(&shell, &root);
        *shell.leftover_database.lock().unwrap() = None;
    }
    /*
     * Resolved from the catalogue rather than taken from the window.
     *
     * The image, the port and how it is dialled are facts about the harness, and the window
     * knowing them would mean two lists to keep in step. An id that is not in the catalogue is
     * refused here rather than written into `.env`, where it would become a Bot pointing at a
     * container nobody started.
     */
    // Resolved from the catalogue rather than taken from the window: the image, the port and how
    // it is dialled are facts about the harness, and the window knowing them would be a second
    // list to keep in step. See `harness::picked` for what each refusal is for.
    // Named rather than inlined: the Bot choice below reads it, the store file is written from it,
    // and reading the model screen twice could not be relied on to give the same answer.
    // Before anything is downloaded or started: a framework that cannot run on this AI is a sentence now,
    // and not a container that stops a few minutes later with a message about a key.
    if let Some(said) =
        harness::incompatible_with_model(harness.as_ref(), &model.provider, &model.login)
    {
        return Err(Problem::plain(said));
    }
    /*
     * An out-of-date deployment is refused before the model is loaded, not after.
     *
     * Preparation refuses it anyway, but further down, after the model on this computer has been
     * started: on a launch that resumed the last setup the DT Lab's window said "The model is
     * running on this computer" while the Start that loaded it had already failed and stopped it
     * again (v0.1.14). Asked here, nothing is started for a Start that cannot finish.
     */
    if let Some(tag) = deployment_release::behind_app(&root) {
        return Err(openbot_desktop_lib::preparation::update_required(&tag));
    }
    wake_engine(&app).await?;
    let model = if model.is_local() {
        start_local_model(&app, &root, model.model.clone()).await?
    } else {
        model
    };
    let credential = start_stack_credential(&root, model)?;

    // The Bot step and the model step are independent: every harness takes its model through a key
    // or an endpoint, so nothing chosen on the model screen re-points the Bot.
    let requested_harness = harness.clone();
    let picked = harness::picked(harness.as_ref(), &root).map_err(|error| {
        // Two registers, because one of these refusals is about a release and the other is
        // about a pick. "OpenBot v0.0.8 does not include agent-langgraph-agui" is the
        // evidence, not the sentence: it names a published image, which is not a thing the
        // person chose or can change.
        Problem::with(
            "This version of ArkAgent does not include the Bot you picked. Go back and choose \
                 another, or update ArkAgent.",
            error,
        )
    })?;

    let (logs, bun, mut secrets, ports) = {
        let _startup = attempt.lock_current()?;

        // Belt and braces: a fetch that reported success and left something out is still not a
        // deployment, and Compose's own error would not say which part was missing.
        if let Some(problem) = stack::deployment_problem(&root) {
            report(&app, "deployment", false, problem.clone());
            return Err(problem.into());
        }

        let owned_address = shell
            .containers
            .lock()
            .unwrap()
            .as_ref()
            .map(|owned| owned.address.clone());
        let status = match owned_address {
            Some(address) => address.status(),
            None => engine::detect(),
        };
        let Some(found) = status.address.clone().filter(|_| status.responding) else {
            return Err(status.detail.into());
        };
        let found = found.pin()?;
        #[cfg(target_os = "linux")]
        ensure_linux_podman_api(&shell, &found)?;
        #[cfg(target_os = "linux")]
        let status = found.status();
        acquire::prepare_for_compose(&found)?;
        let bun = preparation::require(&root, Some(&requested_harness), &found)?;

        // Checked here as well as in the health gate, because the gate only runs when an engine had to
        // be installed. A machine that already had Podman skips all of that and arrives at Compose,
        // which is exactly the machine this was found on.
        if !found.composes() {
            let problem = acquire::missing_compose(found.engine.binary());
            report(&app, "engine", false, problem.clone());
            return Err(problem.into());
        }

        let existing_secrets = openbot_desktop_lib::vault::already_given_no_ui(
            &root,
            &root.join(".env"),
            &openbot_env::MINTED[..],
        )?;
        require_existing_encryption_key_with_recovery(
            &root,
            &existing_secrets,
            || stack::postgres_volume_exists(&found, &root, &existing_secrets),
            || stack::leftover_database_volume(&found, &root, &existing_secrets),
        )
        .inspect_err(|problem| {
            *shell.leftover_database.lock().unwrap() =
                problem
                    .database_reset
                    .as_ref()
                    .map(|volume| LeftoverDatabase {
                        root: root.clone(),
                        volume: volume.clone(),
                        address: found.clone(),
                    });
        })?;

        // Only this deployment's recorded hosts are reclaimed; its existing containers are reusable.
        let previous_ports = openbot_env::Ports::read(&root).map_err(|error| {
            Problem::with(
                "ArkAgent could not read its local ports.",
                error.to_string(),
            )
        })?;
        let reclaimed = cleanup_before_start(&app, &attempt, &root, stack::stop_processes_under)?;
        if reclaimed > 0 {
            stack::wait_for_ports_to_clear(
                &[previous_ports.server, previous_ports.app],
                std::time::Duration::from_secs(5),
            );
        }
        let ours = stack::ports_we_already_publish(&found, &root);
        let ports = previous_ports
            .available(
                &ours,
                picked.as_ref().and_then(|picked| picked.installed_port()),
            )
            .map_err(|error| {
                Problem::with(
                    "ArkAgent could not find available local ports. Try Start again.",
                    error.to_string(),
                )
            })?;

        let settings = openbot_env::compose(
            &openbot_env::Model {
                credential: credential.clone(),
            },
            &status,
            &ports,
            &deployment::image_variables(&root)?,
            picked.as_ref(),
            // What a previous start of this deployment already minted. Without it every Start writes a
            // new KEY_ENCRYPTION_KEY and orphans everything the server had encrypted under the old one.
            &existing_secrets,
        );
        /*
         * The credentials come out here and never reach the file.
         *
         * `.env` is a settings file, and a settings file is something somebody can open, read out to
         * support or paste into a chat. A model key, a plan token and the tokens these services prove
         * themselves to each other with are not settings. They go to this machine's own credential
         * store, and travel from there to the processes that need them as environment, which is where
         * a secret can live without being written down. See `vault` for what each platform gets.
         */
        let (settings, mut secrets) = openbot_desktop_lib::vault::split(settings);
        /*
         * The credentials, plus any setting this answer dropped.
         *
         * `write` keeps lines it does not own, which is what protects a hand-set value. The cost is
         * that a key this run deliberately stopped writing would otherwise survive: `BOT_MODEL` did,
         * leaving an OpenAI key asking OpenAI for the model name a previous compatible-endpoint answer
         * had given. Anything the writer owns and did not produce this time is taken out.
         */
        let mut purge = secrets.clone();
        for key in ["BOT_PROVIDER", "BOT_MODEL", "AGENT_BOT_MODEL"] {
            if !settings.contains_key(key) {
                purge.insert(key.into(), String::new());
            }
        }
        // Left by a version that could send this window to somebody else's sign-in. Nothing reads it
        // here any more, and the server would otherwise be told to require one on a machine with one
        // person on it.
        purge.insert("OPENBOT_ORGANIZATION_AUTH_URL".into(), String::new());
        openbot_desktop_lib::saved_intent::persist_configuration(
            &root,
            &settings,
            &secrets,
            &purge,
            &credential,
        )?;
        report(&app, "env", true, "settings written, credentials stored");
        // Compose gives inherited environment precedence over .env. Pin this run's chosen ports.
        secrets.extend(ports.settings());
        for key in ["PICKED_HARNESS_PORT", "OPENBOT_TOOL_URL"] {
            if let Some(value) = settings.get(key) {
                secrets.insert(key.into(), value.clone());
            }
        }
        // Ark reports nothing to anyone. Said to the runtime as well as done, so a library that
        // reads these on its own can never switch itself on.
        secrets.insert("COPILOTKIT_TELEMETRY_DISABLED".into(), "true".into());
        secrets.insert("DO_NOT_TRACK".into(), "1".into());

        // Installation already verified these images. Start only raises the local containers;
        // its no-pull policy sends missing assets back to the installation step.
        report_running(&app, "services", "starting installed containers", None);

        // Only an installed harness needs the local service; a BYO endpoint is already running elsewhere.
        let installed_harness = picked
            .as_ref()
            .and_then(|picked| picked.installed_port())
            .is_some();
        /*
         * The bundled Bots only when there is a key for them.
         *
         * A plan is not a key, and both of them refuse to start without one, so a person signing in
         * with the subscription they already pay for was handed two dead containers and two red lines
         * about Bots they never chose. See `BOTS_NEEDING_A_KEY`.
         */
        let bundled_bots = stack::BundledBots::for_credential(&credential);
        attempt.require_current()?;
        // Even a failed up can have started some services. Keep their root until down succeeds.
        *shell.containers.lock().unwrap() = Some(ContainerDeployment {
            root: root.clone(),
            address: found.clone(),
        });
        // Before `up`, which waits for the health its services depend on.
        {
            let mut health_checks = shell.health_checks.lock().unwrap();
            if health_checks.is_none() {
                *health_checks = healthcheck::for_engine(&found);
            }
        }
        let requested_services =
            stack::up(&found, &root, installed_harness, bundled_bots, &secrets)?;
        report(&app, "services", true, "containers up");
        // Said, never fatal: the start goes on, and the next one tries again.
        if let Some(problem) = stack::database_check_problem(&found, &root) {
            report(&app, "database-check", false, problem);
        }

        report_running(&app, "migrate", "applying migrations", None);
        stack::migrate(&found, &root, &secrets)?;
        report(&app, "migrate", true, "migrations applied");

        // `compose up` succeeds once it has asked for everything. A service that then exits is not its
        // problem, and both Bots exit immediately without a model key. Reported and made fatal here;
        // otherwise the window can show a healthy stack while nothing can answer a question.
        require_no_exited_compose_services(&found, &root, &requested_services, |detail| {
            report(&app, "services", false, detail);
        })?;

        // Before spawning: if these are still held, whatever answers later is not ours.
        if let Some(problem) =
            stack::port_already_taken(&[("API server", ports.server), ("app", ports.app)])
        {
            report(&app, "ports", false, problem.clone());
            return Err(problem.into());
        }

        /*
         * Where the desktop server listens.
         *
         * In single-user mode every request is its one administrator, so it listens on loopback,
         * not on every interface, wherever the containers can still reach it there: Docker Desktop
         * carries `host.docker.internal` to the host's loopback, and on Linux with Docker Engine the
         * bridge's address is relayed to it (see `bridge.rs`), as is the model on this computer.
         * A Linux machine whose bridge cannot be read keeps every interface, as before.
         *
         * Podman (desk #40) is asked, by a throwaway container that fetches a one-time answer from
         * this computer's loopback through `host.docker.internal`, which is how the Bots reach the
         * server. Only that answer makes it loopback-only; see `bridge.rs` for why Podman cannot be
         * told apart by its settings and why rootless Podman on Linux is not relayed.
         */
        // The previous start's relays first: they hold the very addresses the new ones bind, so a
        // restart that kept them would fail to relay and fall back to every interface.
        shell.bridges.lock().unwrap().clear();
        let mut relays = Vec::new();
        let loopback_only = match found.engine {
            engine::Engine::Podman => {
                let reach = match deployment::reference(&root, "server") {
                    Ok(image) => {
                        openbot_desktop_lib::bridge::loopback_reach_from_containers(&found, &image)
                    }
                    Err(error) => openbot_desktop_lib::bridge::LoopbackReach::Unknown(error),
                };
                podman_listens_on_loopback(
                    reach,
                    shell.local_model.lock().unwrap().is_some(),
                    |detail| report(&app, "model", false, detail),
                )
            }
            engine::Engine::Docker if cfg!(target_os = "linux") => {
                match openbot_desktop_lib::bridge::gateway(&found) {
                    Some(gateway) => {
                        if let Some(running) = shell.local_model.lock().unwrap().as_ref() {
                            match openbot_desktop_lib::bridge::forward(gateway, running.port) {
                                Ok(relay) => relays.push(relay),
                                Err(error) => report(
                                    &app,
                                    "model",
                                    false,
                                    format!("The containers cannot reach the model: {error}"),
                                ),
                            }
                        }
                        match openbot_desktop_lib::bridge::forward(gateway, ports.server) {
                            Ok(relay) => {
                                relays.push(relay);
                                // Where the server checks this relay before a container employee
                                // runs (#109, DT item 3): closing the app takes the relay with it,
                                // and the employee should say "open ArkAgent", not "Connection error".
                                secrets.insert(
                                    "ARK_CONTAINER_RELAY".into(),
                                    format!("{gateway}:{}", ports.server),
                                );
                                true
                            }
                            Err(_) => false,
                        }
                    }
                    None => false,
                }
            }
            engine::Engine::Docker => true,
        };
        *shell.bridges.lock().unwrap() = relays;
        if loopback_only {
            // Both loopbacks (#109): a sign-in that comes back to http://localhost:3001 arrives on
            // `::1` first. The server skips `::1` on a computer without IPv6.
            secrets.insert("LISTEN_HOSTS".into(), "127.0.0.1,::1".into());
        }

        // The FFmpeg the Windows installer ships (#109, v0.1.44), for video editing. Elsewhere, or if
        // it is missing, the server looks for an FFmpeg installed on the computer as before.
        if let Ok(resources) = app.path().resource_dir() {
            let ffmpeg = bundled_ffmpeg(&resources, std::env::consts::OS);
            if ffmpeg.is_file() {
                secrets.insert("ARK_FFMPEG".into(), ffmpeg.to_string_lossy().into_owned());
            }
        }

        let logs = root.join(".logs");
        (logs, bun, secrets, ports)
    };

    // Never persisted or passed to Compose. Only the server process receives this credential;
    // model workers and frontend processes cannot impersonate the native approval transport.
    use base64::Engine as _;
    let host_token =
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>());
    secrets.insert("OPENBOT_DESKTOP_HOST_TOKEN".into(), host_token.clone());

    let logs_for_wait = logs.clone();
    let generation = start_host_processes(
        &attempt,
        &root,
        &logs,
        &bun,
        &secrets,
        |name| report(&app, name, true, "started"),
        move |started| {
            stack::wait_until_answering(
                started,
                &logs_for_wait,
                &stack::Ready {
                    api: ports.server,
                    app: ports.app,
                },
                std::time::Duration::from_secs(180),
            )
        },
    )
    .await
    .inspect_err(|problem| report(&app, "answering", false, problem.said.clone()))?;
    // Stop must not finish between accepting readiness and reporting a successful Start.
    let _startup = attempt.lock_current()?;
    // Only a stack that answered successfully acquires a restart policy.
    let address = shell
        .containers
        .lock()
        .unwrap()
        .as_ref()
        .map(|owned| owned.address.clone())
        .ok_or_else(|| Problem::plain("The local container runtime is unavailable."))?;
    // The person's own browser (device control, phase 1): what switching it on needs, kept for the
    // menu, and started now if the person left it on. Before the folder access below takes the token.
    remember_own_browser_launch(
        &app,
        &root,
        &bun,
        &logs,
        ports.server,
        &host_token,
        secrets.get("COMPUTER_TOKEN").map(String::as_str),
    );
    let config = host_access::HostAccessConfig::new(
        format!("http://127.0.0.1:{}", ports.server),
        host_token,
        address,
        deployment::reference(&root, "agent-computer")?,
        vec![root.clone()],
    );
    let broker = host_access::HostAccess::start_with_approval(
        config,
        std::sync::Arc::new(desktop_host_access::NativeApproval(app.clone())),
    )
    .map_err(|error| Problem::with("Local folder access could not start.", error.to_string()))?;
    *shell.host_access.lock().unwrap() = Some(broker);
    preparation::record_launch(&root, requested_harness.as_ref())?;
    let config = app.path().app_config_dir().map_err(|error| {
        Problem::with(
            "ArkAgent could not remember this installation for next time.",
            error.to_string(),
        )
    })?;
    preparation::save_selected_root(&config, &root)?;
    supervise_host_processes(app.clone(), root, logs, bun, secrets, generation, ports);
    if own_browser::enabled(&config) {
        start_own_browser(app.clone());
    }

    report(&app, "answering", true, "the API and the app are answering");
    Ok(())
}

/// Gather what switching on the person's own browser needs, once the stack is up.
///
/// No browser found is not a failure of Start: the person may never switch this on. It is said when
/// they do.
fn remember_own_browser_launch<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    root: &Path,
    bun: &Path,
    logs: &Path,
    server_port: u16,
    desktop_token: &str,
    computer_token: Option<&str>,
) {
    let shell = app.state::<Shell>();
    let browser = own_browser::find_browser(
        std::env::consts::OS,
        |key| std::env::var(key).ok(),
        Path::is_file,
    );
    // Only Windows uses it, and none there is said when the person switches this on.
    let node = own_browser::find_node(
        app.path()
            .resource_dir()
            .ok()
            .map(|dir| own_browser::bundled_node(&dir, std::env::consts::OS))
            .as_deref(),
        |key| std::env::var(key).ok(),
        Path::is_file,
    );
    let data = app.path().app_data_dir().ok();
    *shell.own_browser_launch.lock().unwrap() = match (browser, data, computer_token) {
        (Some(browser), Some(data), Some(token)) => Some(own_browser::Config {
            root: root.to_path_buf(),
            bun: bun.to_path_buf(),
            node,
            logs: logs.to_path_buf(),
            server_port,
            desktop_token: desktop_token.to_string(),
            computer_token: token.to_string(),
            browser,
            profile: own_browser::profile_dir(&data),
        }),
        _ => None,
    };
}

/// Show both menu items as on or off.
fn show_own_browser_switch<R: tauri::Runtime>(app: &tauri::AppHandle<R>, on: bool) {
    for item in app.state::<Shell>().own_browser_menu.lock().unwrap().iter() {
        let _ = item.set_checked(on);
    }
}

/// Turn the switch off and say so, for every way it can go off without the menu.
fn switch_own_browser_off<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Ok(config) = app.path().app_config_dir() {
        let _ = own_browser::set_enabled(&config, false);
    }
    show_own_browser_switch(app, false);
}

fn tell<R: tauri::Runtime>(app: &tauri::AppHandle<R>, title: &str, message: String) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .show(|_| {});
}

/// Open the person's browser for the digital employees, off the window's thread.
///
/// Installing the browser driver the first time and opening the browser take seconds, and a menu
/// that freezes the window while they happen reads as ArkAgent hanging.
fn start_own_browser<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    std::thread::spawn(move || {
        let shell = app.state::<Shell>();
        if shell.own_browser.lock().unwrap().is_some() {
            return;
        }
        let Some(config) = shell.own_browser_launch.lock().unwrap().clone() else {
            // Not started yet: it opens with the next Start. Or nothing to open: say which.
            if shell.root.lock().unwrap().is_some() {
                switch_own_browser_off(&app);
                tell(
                    &app,
                    "Chrome or Edge not found",
                    "ArkAgent could not find Google Chrome or Microsoft Edge on this computer, so a digital employee cannot use your browser. Install one of them and switch this on again.".into(),
                );
            }
            return;
        };
        let gone = app.clone();
        match own_browser::OwnBrowser::start(&config, move || {
            // The person closed the window, or it could not keep running: that is the switch off.
            switch_own_browser_off(&gone);
            let app = gone.clone();
            std::thread::spawn(move || {
                if let Some(browser) = app.state::<Shell>().own_browser.lock().unwrap().take() {
                    browser.stop();
                }
            });
        }) {
            Ok(browser) => {
                *shell.own_browser.lock().unwrap() = Some(browser);
            }
            Err(error) => {
                switch_own_browser_off(&app);
                tell(
                    &app,
                    "Your browser could not be opened",
                    format!(
                        "ArkAgent could not open your browser for the digital employees: {error}"
                    ),
                );
            }
        }
    });
}

/// Close the person's browser for the digital employees, and tell the server first.
fn stop_own_browser(shell: &Shell) {
    let running = shell.own_browser.lock().unwrap().take();
    if let Some(browser) = running {
        browser.stop();
    }
}

/// The menu item: ask before switching on, switch off at once.
///
/// Asked, in a native dialog, because this is the moment a person decides an employee may act in a
/// browser on their own computer, and it should say plainly what that means. Switching off is never
/// asked: stopping must always be one click.
fn toggle_own_browser(app: &tauri::AppHandle) {
    let Ok(config) = app.path().app_config_dir() else {
        return;
    };
    if own_browser::enabled(&config) {
        let _ = own_browser::set_enabled(&config, false);
        show_own_browser_switch(app, false);
        let app = app.clone();
        std::thread::spawn(move || stop_own_browser(&app.state::<Shell>()));
        return;
    }
    // The item flips itself when clicked; it shows "on" only once the person has said yes.
    show_own_browser_switch(app, false);
    let app = app.clone();
    std::thread::spawn(move || {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
        let yes = app
            .dialog()
            .message(
                "ArkAgent will open Chrome or Edge with a separate ArkAgent profile. None of your saved passwords or sign-ins are in it.\n\nA digital employee works in it only after you choose that employee on the Computers page. Payments, sending, submitting forms and deleting wait for your approval, and every action is recorded.\n\nYou can watch the window, take over from the app at any time, and close the window or switch this off to stop it.",
            )
            .title("Let digital employees use your browser?")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Switch on".into(),
                "Cancel".into(),
            ))
            .blocking_show();
        if !yes {
            return;
        }
        if own_browser::set_enabled(&config, true).is_err() {
            return;
        }
        show_own_browser_switch(&app, true);
        start_own_browser(app);
    });
}

/// This dedicated command accepts no setting, value, root or policy from the webview.
/// Stop what this started, and only what this started.
///
/// A Bot's computer belongs to the supervisor rather than to Compose and is deliberately left
/// running: its files and browser profile are volumes, and killing it here would sign somebody out
/// of everything their Bot had logged into.
#[tauri::command]
async fn stop_stack<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    root: String,
) -> Result<(), String> {
    // Inventory, held-child cleanup and Compose all block. Keep the complete shutdown off both
    // Tauri's event loop and its async workers, and resolve IPC only when shutdown has finished.
    tauri::async_runtime::spawn_blocking(move || stop_everything(&app, &stack::root_from(&root)))
        .await
        .map_err(|error| format!("the shutdown did not run: {error}"))?
}

#[cfg(test)]
fn shutdown_root(shell: &Shell, fallback_root: &Path) -> PathBuf {
    let mut active = shell.root.lock().unwrap();
    let root = active
        .clone()
        .or_else(|| shell.selected_root.lock().unwrap().clone())
        .unwrap_or_else(|| fallback_root.to_path_buf());
    *active = None;
    root
}

/// Take the whole stack down: the host processes, anything left over, and the containers.
///
/// One implementation, because there are three ways to ask for it (the button, the menu bar, and
/// quitting) and a person who used one of them and got a different amount of stopping would be
/// right to call that a bug.
fn stop_everything<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    fallback_root: &Path,
) -> Result<(), String> {
    let shell = app.state::<Shell>();
    let root = root_for_stop(&shell, fallback_root);
    stop_everything_with(&shell, &root, stack::stop_processes_under, |root| {
        down_owned_containers(&shell, root)
    })
}

fn root_for_stop(shell: &Shell, fallback_root: &Path) -> PathBuf {
    let root = cleanup_root(shell, fallback_root);
    remember_selected_root(shell, &root);
    root
}

fn stop_everything_with<C, D>(
    shell: &Shell,
    fallback_root: &Path,
    cleanup: C,
    down: D,
) -> Result<(), String>
where
    C: FnOnce(&Path) -> Result<usize, openbot_desktop_lib::problem::Problem>,
    D: FnOnce(&Path) -> Result<(), String>,
{
    shell
        .stopped_in_session
        .store(true, std::sync::atomic::Ordering::SeqCst);
    shell
        .start_generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    shell
        .generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let _startup = shell.startup.lock().unwrap();
    let root = cleanup_root(shell, fallback_root);
    let mut failures = Vec::new();
    if let Err(problem) = cleanup_host_state(shell, &root, cleanup) {
        failures.push(problem_detail(problem));
    }
    stop_local_model(shell, &root);

    if let Err(problem) = down_containers_with(shell, &root, down) {
        failures.push(format!("Compose down failed: {problem}"));
    }

    if failures.is_empty() {
        clear_recovery_required(shell, &root);
        Ok(())
    } else {
        Err(failures.join("\n"))
    }
}

/// Called under the startup lock by both Stop and Quit. Host cleanup can clear its own root
/// first; Compose must still use the deployment captured before up, retaining it on any error.
fn down_containers_with<D>(shell: &Shell, fallback_root: &Path, down: D) -> Result<(), String>
where
    D: FnOnce(&Path) -> Result<(), String>,
{
    let root = shell
        .containers
        .lock()
        .unwrap()
        .as_ref()
        .map(|owned| owned.root.clone())
        .unwrap_or_else(|| fallback_root.to_path_buf());
    down(&root)?;
    shell.health_checks.lock().unwrap().take();
    if shell.containers.lock().unwrap().take().is_some() {
        *shell.stopped_container_root.lock().unwrap() = Some(root);
    }
    Ok(())
}

/// Production Stop/Quit adapter. Called under startup, so the root and address stay paired
/// until down reports success. Unknown legacy ownership cannot authorize another runtime.
fn down_owned_containers(shell: &Shell, root: &Path) -> Result<(), String> {
    let containers = shell.containers.lock().unwrap();
    match containers.as_ref() {
        Some(owned) => stack::down(&owned.address, root),
        None if shell.stopped_container_root.lock().unwrap().as_deref() == Some(root) => Ok(()),
        None if root.join("docker-compose.yml").exists() => {
            drop(containers);
            down_adopted_containers(
                shell,
                root,
                &[engine::Engine::Docker, engine::Engine::Podman],
            )
        }
        None => Ok(()),
    }
}

const NO_RUNTIME_OWNERSHIP: &str = "ArkAgent has no runtime ownership for this installation. Stop its containers using the original engine and context before starting ArkAgent again.";

/// Stop containers this session did not start, once an engine shows they are this installation's.
///
/// A desktop that is restarted or updated while its stack keeps running has no record of which
/// engine started it, and Stop used to refuse outright: the DT Lab updated 0.1.13 to 0.1.14 with the
/// stack up and could only clear it by hand. Each engine that answers is asked for this folder's
/// Compose project, and the first that has containers in it is the one that runs them. When none
/// does, nothing was verified and the refusal stands, because claiming a cleanup that did not happen
/// is the failure the refusal exists to prevent.
fn down_adopted_containers(
    shell: &Shell,
    root: &Path,
    engines: &[engine::Engine],
) -> Result<(), String> {
    for engine in engines {
        let address = engine::Address::new(*engine, None);
        if !address.responds() {
            continue;
        }
        let Ok(address) = address.pin() else {
            continue;
        };
        if stack::project_has_containers(&address, root).unwrap_or(false) {
            stack::down(&address, root)?;
            *shell.stopped_container_root.lock().unwrap() = Some(root.to_path_buf());
            return Ok(());
        }
    }
    Err(NO_RUNTIME_OWNERSHIP.into())
}

/// Merely viewing setup does not give this session containers to shut down.
/// Start records ownership before Compose up, including partial failures. Quit must still
/// retire those runs, but an old Compose file alone is not a failed shutdown by this session.
/// Explicit Stop keeps the unknown-runtime error so it cannot claim an unverified cleanup.
fn down_containers_on_quit(shell: &Shell, root: &Path) -> Result<(), String> {
    if shell.containers.lock().unwrap().is_none() {
        return Ok(());
    }
    down_owned_containers(shell, root)
}

/// Reclaim held replacements before consulting durable inventory. Keep the handles and pidfile
/// if any phase fails, so the next Stop or Start can retry with the same ownership evidence.
fn cleanup_host_children<C>(
    root: &Path,
    children: &mut Vec<(&'static str, std::process::Child)>,
    cleanup: C,
) -> Result<usize, Problem>
where
    C: FnOnce(&Path) -> Result<usize, Problem>,
{
    let held = stack::stop_host_children(root, children)?;
    stop_held_process_handles(children)?;
    let recorded = cleanup(root)?;
    Ok(held + recorded)
}

fn stop_held_process_handles(
    children: &mut Vec<(&'static str, std::process::Child)>,
) -> Result<(), Problem> {
    for (name, child) in children.iter_mut() {
        let failure = |error| {
            Problem::with(
                "ArkAgent could not stop one of its host processes.",
                format!("could not finish stopping held {name}: {error}"),
            )
        };
        if child.try_wait().map_err(failure)?.is_none() {
            child.kill().map_err(failure)?;
        }
        child.wait().map_err(failure)?;
    }
    children.clear();
    Ok(())
}

fn cleanup_after_host_recording_failure<C, F>(
    shell: &Shell,
    root: &Path,
    children: &mut Vec<(&'static str, std::process::Child)>,
    recording: Problem,
    cleanup: C,
    force_handles: F,
) -> Result<u64, Problem>
where
    C: FnOnce(&Path, &mut Vec<(&'static str, std::process::Child)>) -> Result<usize, Problem>,
    F: FnOnce(&mut Vec<(&'static str, std::process::Child)>) -> Result<(), Problem>,
{
    shell
        .generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let cleanup = cleanup(root, children);
    let failure = match cleanup {
        Ok(_) => {
            *shell.root.lock().unwrap() = None;
            return Err(recording);
        }
        Err(cleanup) => cleanup,
    };
    let forced = force_handles(children);
    let mut detail = recording.detail.unwrap_or_default();
    if !detail.is_empty() {
        detail.push('\n');
    }
    detail.push_str(&problem_detail(failure));
    match forced {
        Ok(()) => {
            *shell.root.lock().unwrap() = None;
        }
        Err(forced) => {
            detail.push('\n');
            detail.push_str(&problem_detail(forced));
        }
    }
    Err(Problem::with(recording.said, detail))
}

#[cfg(test)]
fn retire_host_processes<C>(shell: &Shell, root: &Path, cleanup: C) -> Result<usize, Problem>
where
    C: FnOnce(&Path) -> Result<usize, Problem>,
{
    // Invalidate before waiting for a restart that already owns the lock. That restart either
    // observes retirement before spawning, or publishes its handle before cleanup can proceed.
    shell
        .generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let _startup = shell.startup.lock().unwrap();
    cleanup_host_state(shell, root, cleanup)
}

fn cleanup_host_state<C>(shell: &Shell, root: &Path, cleanup: C) -> Result<usize, Problem>
where
    C: FnOnce(&Path) -> Result<usize, Problem>,
{
    // The person's browser goes first, while the server is still there to be told it is off. Stop and
    // Quit end it; the switch stays as the person left it, so it opens again with the next Start.
    stop_own_browser(shell);
    *shell.own_browser_launch.lock().unwrap() = None;
    // Also runs for startup replacement and failure recovery, so a retired authorization session
    // cannot leave a job running beside a new server. Keep failed cleanup owned for a later Stop.
    let host_access_result = {
        let mut slot = shell.host_access.lock().unwrap();
        let result = slot.as_ref().map_or(Ok(()), |broker| {
            broker.stop().map_err(|error| error.to_string())
        });
        if result.is_ok() {
            *slot = None;
        }
        result
    };
    let mut children = shell.children.lock().unwrap();
    let selected = shell
        .root
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_else(|| root.to_path_buf());
    let result = cleanup_host_children(&selected, &mut children, cleanup);
    let result = match (host_access_result, result) {
        (Ok(()), result) => result,
        (Err(error), Ok(_)) => Err(Problem::with(
            "ArkAgent could not stop a folder operation.",
            error,
        )),
        (Err(error), Err(problem)) => Err(Problem::with(
            "ArkAgent could not finish stopping its work.",
            format!("{error}\n{}", problem_detail(problem)),
        )),
    };
    if result.is_ok() {
        *shell.root.lock().unwrap() = None;
    }
    result
}

/// The initial host launch, including ownership handoff on every outcome.
async fn start_host_processes<R, W>(
    attempt: &StartAttempt<'_>,
    root: &Path,
    logs: &Path,
    bun: &Path,
    secrets: &stack::Secrets,
    mut report_started: R,
    wait: W,
) -> Result<u64, Problem>
where
    R: FnMut(&'static str),
    W: FnOnce(&mut Vec<(&'static str, std::process::Child)>) -> Result<(), String> + Send + 'static,
{
    let started = {
        let _startup = attempt.lock_current()?;
        let mut started = Vec::new();
        for process in stack::HOST_PROCESSES.iter() {
            if attempt.require_current().is_err() {
                return finish_host_start_locked(attempt, root, started, Ok(()));
            }
            let child = match stack::spawn_host_process(process, root, logs, bun, secrets) {
                Ok(child) => child,
                Err(error) => {
                    return finish_host_start_locked(
                        attempt,
                        root,
                        started,
                        Err(format!("could not start {}: {error}", process.name)),
                    );
                }
            };
            started.push((process.name, child));
            report_started(process.name);
        }
        // Stop and Quit need durable ownership while readiness is still waiting, especially on
        // Windows where a deployment directory alone cannot authorize terminating a process.
        if let Err(recording) = stack::record_host_processes(
            root,
            &started
                .iter()
                .map(|(name, child)| (*name, child.id()))
                .collect::<Vec<_>>(),
        ) {
            let shell = attempt.shell;
            let mut children = shell.children.lock().unwrap();
            children.extend(started);
            *shell.root.lock().unwrap() = Some(root.to_path_buf());
            return cleanup_after_host_recording_failure(
                shell,
                root,
                &mut children,
                recording,
                |root, children| cleanup_host_children(root, children, stack::stop_processes_under),
                stop_held_process_handles,
            );
        }
        if attempt.require_current().is_err() {
            return finish_host_start_locked(attempt, root, started, Ok(()));
        }
        started
    };
    // A failed blocking task must not drop the only handles either. The caller retains the
    // vector while readiness borrows it; even a panic returns every child to the same cleanup.
    let owned = std::sync::Arc::new(Mutex::new(started));
    let waiting = std::sync::Arc::clone(&owned);
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let mut started = waiting.lock().unwrap();
        wait(&mut started)
    })
    .await
    .unwrap_or_else(|error| Err(format!("the wait did not run: {error}")));
    let started = std::mem::take(
        &mut *owned
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
    );
    let readiness_failure = outcome.as_ref().err().cloned();
    finish_host_start(attempt, root, started, outcome).map_err(|problem| {
        // Preserve cancellation and lifecycle failures. Only the actual readiness error gets
        // the startup headline; cleanup details remain attached and are redacted with it.
        if readiness_failure.as_deref() == Some(problem.said.as_str()) {
            stack::startup_problem(problem, secrets)
        } else {
            problem
        }
    })
}

fn finish_host_start(
    attempt: &StartAttempt<'_>,
    root: &Path,
    started: Vec<(&'static str, std::process::Child)>,
    outcome: Result<(), String>,
) -> Result<u64, Problem> {
    let _startup = attempt.shell.startup.lock().unwrap();
    finish_host_start_locked(attempt, root, started, outcome)
}

fn finish_host_start_locked(
    attempt: &StartAttempt<'_>,
    root: &Path,
    mut started: Vec<(&'static str, std::process::Child)>,
    outcome: Result<(), String>,
) -> Result<u64, Problem> {
    let shell = attempt.shell;
    if let Err(cancelled) = attempt.require_current() {
        // These handles were never published. Stop may already have finished, so this attempt
        // must reap them itself. A concurrent initial Start is excluded until its ticket drops.
        let cleaned = cleanup_host_children(root, &mut started, stack::stop_processes_under);
        return match cleaned {
            Ok(_) => Err(cancelled),
            Err(cleanup) => {
                let mut detail = problem_detail(cleanup);
                if let Err(forced) = stop_held_process_handles(&mut started) {
                    detail.push('\n');
                    detail.push_str(&problem_detail(forced));
                    shell.children.lock().unwrap().extend(started);
                    *shell.root.lock().unwrap() = Some(root.to_path_buf());
                }
                Err(Problem::with(cancelled.said, detail))
            }
        };
    }
    let mut children = shell.children.lock().unwrap();
    children.extend(started);
    *shell.root.lock().unwrap() = Some(root.to_path_buf());
    if let Err(original) = outcome {
        shell
            .generation
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        // The initial failure is the reason Start failed, even if its cleanup also needs help.
        return match cleanup_host_children(root, &mut children, stack::stop_processes_under) {
            Ok(_) => {
                *shell.root.lock().unwrap() = None;
                Err(original.into())
            }
            Err(cleanup) => Err(Problem::with(original, problem_detail(cleanup))),
        };
    }
    // Keep handles only while the recording failure is being cleaned up. Reporting Start failure
    // while leaving the just-spawned host processes alive would recreate the orphan this ownership
    // record exists to prevent.
    if let Err(recording) = stack::record_host_processes(
        root,
        &children
            .iter()
            .map(|(name, child)| (*name, child.id()))
            .collect::<Vec<_>>(),
    ) {
        return cleanup_after_host_recording_failure(
            shell,
            root,
            &mut children,
            recording,
            |root, children| cleanup_host_children(root, children, stack::stop_processes_under),
            stop_held_process_handles,
        );
    }
    attempt.require_current()?;
    clear_recovery_required(shell, root);
    Ok(shell.generation.load(std::sync::atomic::Ordering::SeqCst))
}

fn require_no_exited_compose_services(
    found: &engine::Address,
    root: &Path,
    requested_services: &[&str],
    mut report_failure: impl FnMut(String),
) -> Result<(), Problem> {
    let requested: std::collections::HashSet<&str> = requested_services.iter().copied().collect();
    let dead = stack::services_that_exited_among(found, root, Some(&requested)).inspect_err(
        |problem| {
            report_failure(problem.said.clone());
        },
    )?;
    if dead.is_empty() {
        return Ok(());
    }

    let detail = dead
        .iter()
        .map(|(name, why)| format!("{name} stopped: {why}"))
        .collect::<Vec<_>>()
        .join("\n");
    for line in detail.lines() {
        report_failure(line.to_string());
    }
    Err(Problem::with(
        "Part of ArkAgent stopped during startup.",
        detail,
    ))
}

fn cleanup_before_start<R, C>(
    app: &tauri::AppHandle<R>,
    attempt: &StartAttempt<'_>,
    root: &Path,
    cleanup: C,
) -> Result<usize, openbot_desktop_lib::problem::Problem>
where
    R: tauri::Runtime,
    C: FnOnce(&Path) -> Result<usize, openbot_desktop_lib::problem::Problem>,
{
    attempt.require_current()?;
    // Preflight can fail while the previous run still owns live hosts. Retire that watcher only
    // when replacement actually begins reclaiming them, before taking the children lock, so a
    // restart already in progress hands its child to this cleanup and never adopts the new run.
    attempt
        .shell
        .generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    cleanup_host_state(attempt.shell, root, cleanup).inspect_err(|problem| {
        report(app, "cleanup", false, problem_detail(problem.clone()));
    })
}

fn problem_detail(problem: openbot_desktop_lib::problem::Problem) -> String {
    match problem.detail {
        Some(detail) => format!("{}\n{}", problem.said, detail),
        None => problem.said,
    }
}

fn quit_cleanup_notice_path(root: &Path) -> PathBuf {
    root.join(QUIT_CLEANUP_NOTICE_FILE)
}

#[derive(Deserialize, Serialize)]
struct QuitCleanupNotice {
    version: u8,
    failures: Vec<QuitCleanupFailure>,
}

#[derive(Clone, Copy, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "kebab-case")]
enum QuitCleanupFailure {
    HostProcesses,
    Containers,
}

fn known_safe_quit_cleanup_failure(line: &str) -> QuitCleanupFailure {
    if line.starts_with("[exit] cleanup failed: Compose down failed:") {
        QuitCleanupFailure::Containers
    } else {
        QuitCleanupFailure::HostProcesses
    }
}

fn quit_cleanup_failure_summary(failure: QuitCleanupFailure) -> &'static str {
    match failure {
        QuitCleanupFailure::HostProcesses => {
            "ArkAgent could not confirm all app processes stopped."
        }
        QuitCleanupFailure::Containers => "ArkAgent could not confirm all containers stopped.",
    }
}

fn write_quit_cleanup_notice(root: &Path, lines: &[String]) -> Result<(), String> {
    if lines.is_empty() {
        return Ok(());
    }
    let notice = QuitCleanupNotice {
        version: 1,
        failures: lines
            .iter()
            .map(|line| known_safe_quit_cleanup_failure(line))
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect(),
    };
    let bytes = serde_json::to_vec(&notice)
        .map_err(|error| format!("could not serialize shutdown notice: {error}"))?;
    if bytes.len() > QUIT_CLEANUP_NOTICE_LIMIT {
        return Err("shutdown notice exceeded its size limit".into());
    }
    std::fs::create_dir_all(root).map_err(|error| {
        format!(
            "{}: could not create shutdown notice directory: {error}",
            root.display()
        )
    })?;
    let path = quit_cleanup_notice_path(root);
    std::fs::write(&path, &bytes).map_err(|error| {
        format!(
            "{}: could not write shutdown notice: {error}",
            path.display()
        )
    })
}

fn read_quit_cleanup_notice(root: &Path) -> Result<Option<Problem>, Problem> {
    let path = quit_cleanup_notice_path(root);
    let file = match std::fs::File::open(&path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(Problem::with(
                "ArkAgent could not read its previous shutdown notice.",
                format!("{}: {error}", path.display()),
            ))
        }
    };
    let size = file
        .metadata()
        .map_err(|error| {
            Problem::with(
                "ArkAgent could not read its previous shutdown notice.",
                format!("{}: {error}", path.display()),
            )
        })?
        .len();
    if size > QUIT_CLEANUP_NOTICE_LIMIT as u64 {
        return Err(Problem::with(
            "ArkAgent could not read its previous shutdown notice.",
            format!(
                "{}: shutdown notice exceeded its size limit",
                path.display()
            ),
        ));
    }
    let notice: QuitCleanupNotice = serde_json::from_reader(file).map_err(|error| {
        Problem::with(
            "ArkAgent could not read its previous shutdown notice.",
            format!("{}: {error}", path.display()),
        )
    })?;
    std::fs::remove_file(&path).map_err(|error| {
        Problem::with(
            "ArkAgent could not clear its previous shutdown notice.",
            format!("{}: {error}", path.display()),
        )
    })?;
    let detail = notice
        .failures
        .iter()
        .map(|failure| quit_cleanup_failure_summary(*failure))
        .collect::<Vec<_>>()
        .join("\n");
    if detail.is_empty() {
        return Ok(None);
    }
    Ok(Some(Problem::with(
        "ArkAgent had trouble shutting down last time.",
        detail,
    )))
}

fn recovery_required_or_pending_quit_notice(shell: &Shell, root: &Path) -> bool {
    if recovery_required(shell, root) {
        return true;
    }
    if !quit_cleanup_notice_path(root).exists() {
        return false;
    }
    let generation = shell.generation.load(std::sync::atomic::Ordering::SeqCst);
    mark_recovery_required(shell, root, generation);
    true
}

fn exit_cleanup_with<C, D>(shell: &Shell, fallback_root: &Path, cleanup: C, down: D) -> Vec<String>
where
    C: FnOnce(&Path) -> Result<usize, openbot_desktop_lib::problem::Problem>,
    D: FnOnce(&Path) -> Result<(), String>,
{
    shell
        .start_generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    shell
        .generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let _startup = shell.startup.lock().unwrap();
    let root = cleanup_root(shell, fallback_root);
    let mut failures = Vec::new();
    if let Err(problem) = cleanup_host_state(shell, &root, cleanup) {
        failures.push(problem_detail(problem));
    }
    stop_local_model(shell, &root);
    if let Err(problem) = down_containers_with(shell, &root, down) {
        failures.push(format!("Compose down failed: {problem}"));
    }
    #[cfg(target_os = "linux")]
    if let Err(problem) = shell.podman_api.lock().unwrap().stop() {
        failures.push(format!(
            "Container API cleanup failed: {}",
            problem_detail(problem)
        ));
    }
    if failures.is_empty() {
        clear_recovery_required(shell, &root);
    }
    failures
}

fn report_exit_cleanup_failures<F>(failures: Vec<String>, sink: F) -> Result<(), String>
where
    F: FnOnce(Vec<String>) -> Result<(), String>,
{
    if failures.is_empty() {
        return Ok(());
    }
    let lines = failures
        .into_iter()
        .map(|failure| format!("[exit] cleanup failed: {failure}"))
        .collect::<Vec<_>>();
    let preserved = lines.join("\n");
    sink(lines).map_err(|error| format!("{error}\n\n{preserved}"))
}

#[derive(Default)]
struct QuitState {
    phase: Mutex<QuitPhase>,
}

#[derive(Default)]
enum QuitPhase {
    #[default]
    Idle,
    Cleaning,
    Complete(i32),
}

type QuitWork = Box<dyn FnOnce() + Send + 'static>;

struct QuitDiagnostics<D, F> {
    sink: D,
    failed: F,
}

fn request_quit_with<C, D, F, E, S>(
    state: std::sync::Arc<QuitState>,
    code: Option<i32>,
    prevent_exit: impl FnOnce(),
    cleanup: C,
    diagnostic: QuitDiagnostics<D, F>,
    exit: E,
    spawn: S,
) -> std::io::Result<()>
where
    C: FnOnce() -> Vec<String> + Send + 'static,
    D: FnOnce(Vec<String>) -> Result<(), String> + Send + 'static,
    F: FnMut(String) + Send + 'static,
    E: FnOnce(i32) + Send + 'static,
    S: FnOnce(QuitWork) -> std::io::Result<()>,
{
    let QuitDiagnostics {
        sink: diagnostic,
        failed: mut diagnostic_failed,
    } = diagnostic;
    let start = {
        let mut phase = state.phase.lock().unwrap();
        match *phase {
            QuitPhase::Complete(saved) if code == Some(saved) => return Ok(()),
            QuitPhase::Idle => {
                *phase = QuitPhase::Cleaning;
                true
            }
            _ => false,
        }
    };
    // Prevent synchronously, before the event callback returns or a worker can request exit.
    prevent_exit();
    if !start {
        return Ok(());
    }
    let completing = std::sync::Arc::clone(&state);
    let code = code.unwrap_or(0);
    let work = Box::new(move || {
        if let Err(error) = report_exit_cleanup_failures(cleanup(), diagnostic) {
            *completing.phase.lock().unwrap() = QuitPhase::Idle;
            diagnostic_failed(error);
            return;
        }
        *completing.phase.lock().unwrap() = QuitPhase::Complete(code);
        exit(code);
    });
    if let Err(error) = spawn(work) {
        *state.phase.lock().unwrap() = QuitPhase::Idle;
        return Err(error);
    }
    Ok(())
}

/// Show OpenBot itself in this window.
///
/// The point of a desktop application is that it is the application. A window that sets things up
/// and then sends somebody to a browser tab is a launcher, and nobody wanted a launcher: they
/// double-clicked OpenBot to get OpenBot.
///
/// So the window navigates to the running app, and the tray keeps the controls that would otherwise
/// have nowhere to live. The connection screen comes back if the stack is stopped.
///
/// The address is asked for rather than named. `stack::app_url` tries `127.0.0.1` and `[::1]` and
/// returns whichever answered, because a dev server binds whichever loopback its runtime resolved
/// and naming one guesses wrong half the time. Never the word `localhost`: it does not resolve the
/// same way on every operating system, which is the whole reason both are asked.
#[tauri::command]
async fn show_openbot<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    language: Option<String>,
) -> Result<(), Problem> {
    tauri::async_runtime::spawn_blocking(move || {
        if let (Some(code), Ok(config)) = (language.as_deref(), app.path().app_config_dir()) {
            openbot_desktop_lib::language::save(&config, code);
        }
        let ports = ports_for_shell(&app)?;
        show_openbot_on(app, &ports, language.as_deref())
    })
    .await
    .map_err(|error| Problem::with("ArkAgent could not open its window.", error.to_string()))?
}

fn ports_for_shell<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<openbot_env::Ports, Problem> {
    let root = cleanup_root(&app.state::<Shell>(), &stack::default_root());
    openbot_env::Ports::read(&root).map_err(|error| {
        Problem::with(
            "ArkAgent could not read its local ports.",
            error.to_string(),
        )
    })
}

fn show_openbot_on<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    ports: &openbot_env::Ports,
    language: Option<&str>,
) -> Result<(), Problem> {
    let port = ports.app;
    // Where it answered, not where it was asked to listen. A dev server binds whichever loopback
    // its runtime resolved `localhost` to, and navigating to the other one shows a blank window
    // that looks like the app failing to start.
    let shell = app.state::<Shell>();
    let _startup = shell.startup.lock().unwrap();
    let root = cleanup_root(&shell, &stack::default_root());
    if recovery_required_or_pending_quit_notice(&shell, &root) {
        return Err("Part of ArkAgent needs recovery. Try starting ArkAgent once more.".into());
    }
    let destination = owned_app_url(&root, ports).ok_or_else(|| {
        format!("ArkAgent could not verify its app on port {port} belongs to this installation. Try starting ArkAgent again.")
    })?;
    // Before the window shows the app: an app whose digital employees cannot reach the server or the
    // model looks fine and answers nothing, which is worse than the sentence this returns instead.
    restore_adopted_relays(&shell, &root, ports)?;
    // A signed trial profile BlackArk staff dropped in the import folder during the setup session
    // goes to the server now that it runs (#109, v0.1.50). The outcome is in the import folder's log
    // and this app's log, never in the window: the customer did not start it. With nobody signed in
    // the server says 401 and the file waits; the app hands it over once an administrator signs in
    // (Eurodiagnosi, 18 Dec 2026; `waiting_trial_files`).
    if let Ok(config) = app.path().app_config_dir() {
        let _ = openbot_desktop_lib::trial_profile::pick_up(&config, ports.server);
    }
    eprintln!("[show] navigating to the owned ArkAgent app");
    let window = app
        .get_webview_window("main")
        .ok_or("the ArkAgent window is not there to show it in")?;
    let destination = with_language(destination, language);
    // The set-up secret, for this window only (security review of v0.1.54): an upgraded install waiting
    // for its administrator can be claimed from nowhere else. In the fragment, so it is never sent to
    // a server or written to a log; the app keeps it only for the set-up screen.
    let setup_token = openbot_desktop_lib::vault::already_given_no_ui(
        &root,
        &root.join(".env"),
        &["ARK_SETUP_TOKEN"],
    )
    .ok()
    .and_then(|found| found.get("ARK_SETUP_TOKEN").cloned());
    let destination = with_setup_token(destination, setup_token.as_deref());
    allow_save_as(&app, &destination);
    allow_trial_import(&app, &destination);
    let outcome = window
        .navigate(
            destination
                .parse()
                .map_err(|_| "ArkAgent returned an invalid app destination.".to_string())?,
        )
        .map_err(|_| Problem::plain("ArkAgent could not navigate to its app."));
    eprintln!("[show] navigate returned {outcome:?}");
    outcome
}

/// The app's address with the language chosen in this window, so the app opens in it (#108). Only
/// the two languages there are; anything else is left off and the app keeps its own choice. The app
/// takes it only when it has none stored, so a later switch in its Settings is not undone here.
fn with_language(destination: String, language: Option<&str>) -> String {
    match language {
        Some(code @ ("en" | "el")) => {
            let joint = if destination.contains('?') { '&' } else { '?' };
            format!("{destination}{joint}lang={code}")
        }
        _ => destination,
    }
}

/// The relay a staff computer runs to reach its company's ArkAgent (`join.rs`). At most one.
static JOIN_RELAY: std::sync::OnceLock<Mutex<Option<std::process::Child>>> =
    std::sync::OnceLock::new();

/// Stops the relay, if this computer started one. On quit, and before starting another.
fn stop_join_relay() {
    if let Some(slot) = JOIN_RELAY.get() {
        if let Some(mut child) = slot.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// The join code this computer keeps, if it joined its company's ArkAgent (option A, 24 Nov 2026).
#[tauri::command]
fn joined_company(app: tauri::AppHandle) -> Option<String> {
    let config = app.path().app_config_dir().ok()?;
    openbot_desktop_lib::join::saved(&config)
}

/// Joins the company's ArkAgent with the code the administrator gave.
///
/// Lays down the program files and Bun, and nothing else: no container engine, no database and no
/// model, because everything runs on the administrator's computer. Starts the relay, waits for it to
/// find the company's computer with the certificate the code names, keeps the code for the next
/// start, and opens the window there, where the person signs in with their own sub-profile.
#[tauri::command]
async fn join_company(
    app: tauri::AppHandle,
    root: String,
    code: String,
    language: Option<String>,
) -> Result<(), Problem> {
    use openbot_desktop_lib::join;
    if !join::looks_like_code(&code) {
        return Err(Problem::plain(
            "That is not a join code. Copy it again from your administrator's Settings, then Team.",
        ));
    }
    let root = stack::root_from(&root);
    deployment_ready(&app, &root).await?;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let bun = install::ensure_bun(&root, which_bun())?;
        let config = handle
            .path()
            .app_config_dir()
            .map_err(|error| Problem::from(error.to_string()))?;
        stop_join_relay();
        let child = join::spawn(
            &root,
            &bun,
            &code,
            join::JOIN_PORT,
            language.as_deref(),
            &root.join(".logs"),
        )
        .map_err(|error| {
            Problem::with(
                "ArkAgent could not start its connection to your company.",
                error.to_string(),
            )
        })?;
        *JOIN_RELAY
            .get_or_init(|| Mutex::new(None))
            .lock()
            .unwrap() = Some(child);
        match join::reach(join::JOIN_PORT, std::time::Duration::from_secs(20)) {
            join::Reached::Connected => {}
            join::Reached::NotFound => {
                return Err(Problem::plain(
                    "Your company's ArkAgent did not answer. Check that the administrator's computer is on and on this network, that the office network is switched on in its Settings, then Team, and that this is the join code it shows now.",
                ));
            }
            join::Reached::NoRelay => {
                stop_join_relay();
                return Err(Problem::plain(
                    "ArkAgent could not start its connection to your company. Try again.",
                ));
            }
        }
        join::save(&config, &code).map_err(|error| {
            Problem::with("ArkAgent could not keep the join code.", error.to_string())
        })?;
        let destination = with_language(join::address(join::JOIN_PORT), language.as_deref());
        allow_save_as(&handle, &destination);
        let window = handle
            .get_webview_window("main")
            .ok_or_else(|| Problem::plain("The ArkAgent window is not there to show it in."))?;
        let url = destination
            .parse()
            .map_err(|_| Problem::plain("ArkAgent returned an invalid app destination."))?;
        window
            .navigate(url)
            .map_err(|_| Problem::plain("ArkAgent could not open your company's ArkAgent."))
    })
    .await
    .map_err(|error| Problem::with("ArkAgent could not join your company.", error.to_string()))?
}

/// This computer stops joining the company's ArkAgent; setup is offered again.
#[tauri::command]
fn leave_company(app: tauri::AppHandle) -> Result<(), Problem> {
    stop_join_relay();
    let config = app
        .path()
        .app_config_dir()
        .map_err(|error| Problem::from(error.to_string()))?;
    openbot_desktop_lib::join::forget(&config).map_err(|error| {
        Problem::with(
            "ArkAgent could not forget the join code.",
            error.to_string(),
        )
    })
}

/// The app's address with this install's set-up secret in its fragment, for the set-up screen.
fn with_setup_token(destination: String, token: Option<&str>) -> String {
    match token {
        Some(token) if !token.is_empty() => {
            let encoded: String = token
                .chars()
                .map(|c| match c {
                    '+' => "%2B".to_string(),
                    '/' => "%2F".to_string(),
                    '=' => "%3D".to_string(),
                    c if c.is_ascii_alphanumeric() || c == '-' || c == '_' => c.to_string(),
                    _ => String::new(),
                })
                .collect();
            format!("{destination}#ark-setup={encoded}")
        }
        _ => destination,
    }
}

/// Resolve the configured setup page before WebView2's first navigation completes.
/// Tauri 2's App URL mapping uses devUrl in development and the platform app protocol for
/// bundled files. Keep this aligned with Tauri's get_app_url and prepare_webview mapping:
/// https://v2.tauri.app/reference/config/#webviewurl
fn configured_setup_url(
    config: &tauri::utils::config::Config,
    development: bool,
    windows: bool,
) -> Result<tauri::Url, String> {
    let window = config
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or("the ArkAgent setup window is not configured")?;
    match &window.url {
        tauri::WebviewUrl::External(url) | tauri::WebviewUrl::CustomProtocol(url) => {
            Ok(url.clone())
        }
        tauri::WebviewUrl::App(path) => {
            let configured_base = if development {
                config.build.dev_url.as_ref()
            } else {
                match &config.build.frontend_dist {
                    Some(tauri::utils::config::FrontendDist::Url(url)) => Some(url),
                    _ => None,
                }
            };
            let base = match configured_base {
                Some(url) => url.clone(),
                None => {
                    let protocol = if windows {
                        if window.use_https_scheme {
                            "https://tauri.localhost/"
                        } else {
                            "http://tauri.localhost/"
                        }
                    } else {
                        "tauri://localhost/"
                    };
                    protocol
                        .parse()
                        .map_err(|error| format!("invalid setup URL: {error}"))?
                }
            };
            // Tauri omits the default document when creating the initial app URL.
            if path == Path::new("index.html") {
                Ok(base)
            } else {
                base.join(&path.to_string_lossy())
                    .map_err(|error| format!("invalid setup page path: {error}"))
            }
        }
        _ => Err("the ArkAgent setup window URL is not supported".into()),
    }
}

fn remember_setup_url<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    let setup = configured_setup_url(app.config(), tauri::is_dev(), cfg!(windows))?;
    *app.state::<Shell>().setup_url.lock().unwrap() = Some(setup.to_string());
    Ok(())
}

fn setup_destination<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<tauri::Url, String> {
    // Use the intended setup destination even before the initial page has finished loading.
    let setup = app.state::<Shell>().setup_url.lock().unwrap().clone();
    match setup {
        Some(setup) => setup
            .parse()
            .map_err(|error| format!("{setup} is not a URL: {error}")),
        None => configured_setup_url(app.config(), tauri::is_dev(), cfg!(windows)),
    }
}

/// Put the setup screen back, when there is something to set up again.
#[tauri::command]
fn show_setup<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("the ArkAgent window is not there")?;
    window
        .navigate(setup_destination(&app)?)
        .map_err(|error| format!("could not go back to setup: {error}"))
}

/// Both pages are single-page apps. Keep their route and in-memory state on restore.
/// Compare the authority explicitly: tauri:// has an opaque URL origin.
fn same_window_app(current: &tauri::Url, destination: &tauri::Url) -> bool {
    destination.host_str().is_some()
        && current.scheme() == destination.scheme()
        && current.host_str() == destination.host_str()
        && current.port_or_known_default() == destination.port_or_known_default()
}

fn show_setup_and_focus<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    show_setup(app.clone())?;
    let window = app
        .get_webview_window("main")
        .ok_or("the ArkAgent window is not there")?;
    window
        .show()
        .map_err(|error| format!("could not show setup: {error}"))?;
    window
        .unminimize()
        .map_err(|error| format!("could not unminimize setup: {error}"))?;
    window
        .set_focus()
        .map_err(|error| format!("could not focus setup: {error}"))
}

/// Is a deployment this app manages already running?
///
/// The shell keeps what it started in memory, so closing the window and opening it again forgets a
/// stack that is still up. Without asking, the second launch offers to set up something already
/// running, and the port check then reports OpenBot as a foreign process holding its own port.
///
/// Asked of the deployment rather than of a file: a stamp says a deployment was installed, and only
/// an answer on the port says one is running now.
fn server_capabilities_answer(port: u16) -> bool {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .ok()
        .and_then(|client| {
            client
                .get(format!("http://127.0.0.1:{port}/api/capabilities"))
                .send()
                .ok()
        })
        .map(|response| response.status().is_success())
        .unwrap_or(false)
}

fn already_running_on<F>(root: &Path, port: u16, owns_server: F) -> bool
where
    F: FnOnce(&Path, u16) -> Result<bool, Problem>,
{
    if deployment::installed(root).is_none() {
        return false;
    }
    server_capabilities_answer(port) && owns_server(root, port).unwrap_or(false)
}

#[tauri::command]
fn already_running<R: tauri::Runtime>(app: tauri::AppHandle<R>, root: String) -> bool {
    let root = stack::root_from(&root);
    let shell = app.state::<Shell>();
    let _startup = shell.startup.lock().unwrap();
    !recovery_required_or_pending_quit_notice(&shell, &root)
        && openbot_env::Ports::read(&root).is_ok_and(|ports| already_running_at(&root, &ports))
}

fn already_running_at(root: &Path, ports: &openbot_env::Ports) -> bool {
    // A stack older than this app is not adopted, however healthy: showing it would hide the update
    // from the person who just installed one. The setup window offers "Update and start" instead,
    // and that Start reclaims the old host processes and replaces the containers.
    deployment_release::behind_app(root).is_none() && owned_app_url(root, ports).is_some()
}

/// Neither an owned API nor an answering app port alone authorizes showing a deployment.
fn owned_app_url(root: &Path, ports: &openbot_env::Ports) -> Option<String> {
    if !already_running_on(root, ports.server, stack::recorded_server_owns_port)
        || !stack::recorded_process_owns_port(root, "app", ports.app).unwrap_or(false)
    {
        return None;
    }
    stack::app_url(ports.app)
}

/// Whether the desktop server listens on loopback alone on Podman, from what a container said.
///
/// Desk #40. Loopback only when a container was seen to reach it; otherwise every interface, as
/// before, because a server the Bots cannot reach is a broken install, while one the local network
/// can reach is the exposure this was already living with. The model on this computer only ever
/// listens on loopback, so a container that was seen not to reach loopback cannot reach the model
/// either, and that is said now rather than as every employee's "could not reach the model
/// provider" later. Nothing is said when nothing is known.
fn podman_listens_on_loopback(
    reach: openbot_desktop_lib::bridge::LoopbackReach,
    model_running: bool,
    say: impl FnOnce(String),
) -> bool {
    use openbot_desktop_lib::bridge::LoopbackReach;
    match reach {
        LoopbackReach::Reached => true,
        LoopbackReach::NotReached => {
            if model_running {
                say(
                    "The containers cannot reach the model on this computer: this Podman does not \
                     carry their traffic to this computer's loopback address."
                        .into(),
                );
            }
            false
        }
        LoopbackReach::Unknown(detail) => {
            eprintln!("[start] could not ask Podman's containers about loopback: {detail}");
            false
        }
    }
}

/*
 * The relays of a stack this window adopted rather than started (desk #71).
 *
 * On Linux with Docker Engine the containers reach the desktop server and the model on this computer
 * through relays this process runs on the bridge's address (see `bridge.rs`). Closing the window ends
 * this process, and the relays with it, while everything they relay to keeps running: the containers,
 * the host processes and llama-server. The next window adopts that stack (`already_running`), and
 * adopting used to mean only navigating to it, so every digital employee got "connection refused"
 * while every health check, all of them made over loopback, said the stack was fine. The DT Lab had to
 * press Stop and then Start to get the relays back.
 *
 * So the window that adopts puts them back, for the server's port and for the model's. The model's
 * port is not this window's to know: llama-server picked it when it started. `adopted_model` takes it
 * from the running program and checks that the deployment's containers were told the same one.
 */

/// What the containers of a running deployment use for a model on this computer.
#[derive(Debug, PartialEq, Eq)]
enum AdoptedModel {
    /// A provider elsewhere, which this machine does not relay.
    NotUsed,
    /// The model this app started, still running, on this port.
    Running(u16),
    /// The containers were told about a model on this computer that no longer runs there (or not on
    /// the port they were told), so nothing a relay could do would let them reach it.
    Gone,
}

/// Read from the deployment's `.env`, which is what the containers were raised with, and checked
/// against the running program, which is where the model is now. `ARK_OFFLINE_MODEL_LABEL` is written
/// only for the model ArkAgent runs itself (and cleared otherwise), which is how a model on this
/// computer is told apart from a provider the person named, whose `OPENAI_CONTAINER_BASE_URL` may
/// also have a port.
fn adopted_model(root: &Path, running_port: impl FnOnce(&Path) -> Option<u16>) -> AdoptedModel {
    let values = openbot_env::already_set(
        &root.join(".env"),
        &["ARK_OFFLINE_MODEL_LABEL", "OPENAI_CONTAINER_BASE_URL"],
    );
    if !values.contains_key("ARK_OFFLINE_MODEL_LABEL") {
        return AdoptedModel::NotUsed;
    }
    let told = values
        .get("OPENAI_CONTAINER_BASE_URL")
        .and_then(|url| reqwest::Url::parse(url).ok())
        .and_then(|url| url.port());
    match (told, running_port(root)) {
        (Some(told), Some(running)) if told == running => AdoptedModel::Running(running),
        _ => AdoptedModel::Gone,
    }
}

/// The bridge address of the engine running this deployment's containers, when it is Docker Engine
/// on Linux. Asked of the engine that holds this folder's Compose project, as Stop does for a stack
/// it did not start (`down_adopted_containers`): this window has no record of which engine that was.
fn adopted_gateway(root: &Path) -> Option<std::net::Ipv4Addr> {
    if !cfg!(target_os = "linux") || !root.join("docker-compose.yml").exists() {
        return None;
    }
    let address = engine::Address::new(engine::Engine::Docker, None);
    if !address.responds() {
        return None;
    }
    let address = address.pin().ok()?;
    if !stack::project_has_containers(&address, root).unwrap_or(false) {
        return None;
    }
    openbot_desktop_lib::bridge::gateway(&address)
}

/// Called under `startup`, which Stop also holds while it drops the relays.
fn restore_adopted_relays(
    shell: &Shell,
    root: &Path,
    ports: &openbot_env::Ports,
) -> Result<(), Problem> {
    restore_adopted_relays_with(
        shell,
        root,
        ports,
        adopted_gateway,
        |root| adopted_model(root, openbot_desktop_lib::local_server::recorded_port),
        openbot_desktop_lib::bridge::forward,
    )
}

fn restore_adopted_relays_with<G, M, F>(
    shell: &Shell,
    root: &Path,
    ports: &openbot_env::Ports,
    gateway: G,
    model: M,
    forward: F,
) -> Result<(), Problem>
where
    G: FnOnce(&Path) -> Option<std::net::Ipv4Addr>,
    M: FnOnce(&Path) -> AdoptedModel,
    F: Fn(std::net::Ipv4Addr, u16) -> std::io::Result<openbot_desktop_lib::bridge::Forwarder>,
{
    use openbot_desktop_lib::bridge::{answers, relay_again, Relayed};
    // A stack this session started already has the relays its Start made (or chose not to make), and
    // a model this session runs is one it started. Only a stack found running is this function's.
    if shell.containers.lock().unwrap().is_some()
        || shell.local_model.lock().unwrap().is_some()
        || !shell.bridges.lock().unwrap().is_empty()
    {
        return Ok(());
    }
    // Not Docker Engine on Linux, or its bridge cannot be read: Start relays nothing there either.
    let Some(gateway) = gateway(root) else {
        return Ok(());
    };
    let mut relays = Vec::new();
    let mut failed = Vec::new();
    let mut relay = |what: &str, port: u16| match relay_again(gateway, port, &forward, answers) {
        Ok(Relayed::Relaying(relay)) => relays.push(relay),
        Ok(Relayed::AlreadyReachable | Relayed::NotThisMachine) => {}
        Err(error) => failed.push(format!("{what} (port {port}): {error}")),
    };
    relay("the ArkAgent server", ports.server);
    let model = model(root);
    if let AdoptedModel::Running(port) = model {
        relay("the model on this computer", port);
    }
    eprintln!(
        "[show] restored {} relay(s) for the adopted stack",
        relays.len()
    );
    *shell.bridges.lock().unwrap() = relays;
    if model == AdoptedModel::Gone {
        return Err(Problem::with(
            "The model on this computer is no longer running, so your digital employees cannot answer. Start ArkAgent again to start it.",
            "The deployment's containers use a model on this computer, and no model this app started is running on the port they were given.",
        ));
    }
    if !failed.is_empty() {
        return Err(Problem::with(
            "Your digital employees cannot reach ArkAgent on this computer. Start ArkAgent again to reconnect them.",
            format!(
                "ArkAgent could not restore the connection the containers use for {}",
                failed.join("; ")
            ),
        ));
    }
    Ok(())
}

/// What stopped the stack, if anything did, and forget it once it has been read.
///
/// Cleared on reading so a failure from an hour ago does not greet somebody who has since fixed it.
#[tauri::command]
fn last_failure<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Option<openbot_desktop_lib::problem::Problem> {
    let shell = app.state::<Shell>();
    if let Some(problem) = shell.last_failure.lock().unwrap().take() {
        return Some(problem);
    }
    let _startup = shell.startup.lock().unwrap();
    let root = cleanup_root(&shell, &stack::default_root());
    if !quit_cleanup_notice_path(&root).exists() {
        return None;
    }
    recovery_required_or_pending_quit_notice(&shell, &root);
    match read_quit_cleanup_notice(&root) {
        Ok(problem) => problem,
        Err(problem) => Some(problem),
    }
}

#[tauri::command]
fn default_root() -> String {
    stack::default_root().to_string_lossy().into_owned()
}

#[tauri::command]
fn selected_root(app: tauri::AppHandle) -> Option<String> {
    app.state::<Shell>()
        .selected_root
        .lock()
        .unwrap()
        .as_ref()
        .map(|root| root.to_string_lossy().into_owned())
}

/**
Put the wizard's last question to the Bot, and hand back what it said.

THE DEFINITION OF DONE FOR AN INSTALL. Everything before this proves that things started; only this
proves the configuration works. See `ask` for why a run that says nothing is a failure rather than
an empty answer, and why the harness's log is fetched to fill the developer half.

The endpoint and the token come out of the `.env` this run just wrote, not from the window. They are
facts about the deployment, and a window carrying them would be a second copy to keep in step.
*/
#[tauri::command]
async fn ask_the_bot<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    root: String,
    question: String,
) -> Result<String, openbot_desktop_lib::problem::Problem> {
    let _ = &app;
    ask_the_bot_inner(stack::root_from(&root), question).await
}

async fn ask_the_bot_inner(root: PathBuf, question: String) -> Result<String, Problem> {
    // The addresses come from the file and the token from the credential store, which is where
    // this run put it. Asked for together, because one without the other cannot ask anything.
    let settings = ask_saved_settings(&root)?;
    ask_the_bot_with_settings(root, question, settings).await
}

fn ask_saved_settings(root: &Path) -> Result<std::collections::BTreeMap<String, String>, Problem> {
    openbot_desktop_lib::vault::already_given_no_ui(
        root,
        &root.join(".env"),
        &[
            "PICKED_HARNESS_URL",
            "PICKED_HARNESS_KIND",
            "PICKED_HARNESS_SOURCE",
            "PICKED_HARNESS_AGENT_ID",
            "MANAGED_AGENT_AG_UI_URL",
            "MANAGED_AGENT_TOKEN",
        ],
    )
}

async fn ask_the_bot_with_settings(
    root: PathBuf,
    question: String,
    settings: std::collections::BTreeMap<String, String>,
) -> Result<String, openbot_desktop_lib::problem::Problem> {
    // The picked harness if there is one, and the Bot that ships with OpenBot if there is not.
    // Both speak AG-UI at the same address shape, so this screen does not care which it got.
    let picked_endpoint = settings
        .get("PICKED_HARNESS_URL")
        .filter(|url| !url.trim().is_empty());
    let (endpoint, log_service, kind, agent_id) = match picked_endpoint {
        Some(endpoint) => (
            endpoint.clone(),
            // Only a selection this install explicitly recorded as local can explain itself
            // through Compose logs. Legacy/unknown provenance and stale IMAGE/PORT do not.
            (settings.get("PICKED_HARNESS_SOURCE").map(String::as_str) == Some("installed"))
                .then_some("agent-harness"),
            settings.get("PICKED_HARNESS_KIND").cloned(),
            settings.get("PICKED_HARNESS_AGENT_ID").cloned(),
        ),
        None => (
            settings
                .get("MANAGED_AGENT_AG_UI_URL")
                .cloned()
                .unwrap_or_default(),
            Some("agent-langgraph"),
            None,
            None,
        ),
    };
    let token = settings
        .get("MANAGED_AGENT_TOKEN")
        .cloned()
        .unwrap_or_default();
    if endpoint.trim().is_empty() || token.trim().is_empty() {
        return Err(openbot_desktop_lib::problem::Problem::plain(
            "ArkAgent cannot find the digital employee it just set up. Stop ArkAgent and start it again.",
        ));
    }

    let question = if question.trim().is_empty() {
        openbot_desktop_lib::ask::SUGGESTED.to_string()
    } else {
        question
    };

    let asked = tauri::async_runtime::spawn_blocking(move || {
        match openbot_desktop_lib::ask::ask_harness(
            &endpoint,
            &token,
            &question,
            kind.as_deref(),
            agent_id.as_deref(),
        ) {
            Ok(answer) => Ok(answer),
            // An empty sentence carries no cause. Local logs can explain an installed Bot;
            // they cannot explain a BYO endpoint, even when an old local harness still has logs.
            Err(problem) if problem.said.is_empty() && log_service.is_none() => {
                Err(Some(Problem::with(
                    "The digital employee at the selected endpoint returned no answer text. Check that endpoint's logs and ask again.",
                    format!("endpoint {endpoint}\nThe run returned no answer text."),
                )))
            }
            Err(problem) if problem.said.is_empty() => Err(None),
            Err(problem) => Err(Some(problem)),
        }
    })
    .await
    .map_err(|error| {
        openbot_desktop_lib::problem::Problem::plain(format!(
            "The question could not be asked: {error}"
        ))
    })?;

    match asked {
        Ok(answer) => Ok(answer),
        Err(Some(problem)) => Err(problem),
        Err(None) => {
            let log = log_service
                .and_then(|service| {
                    engine::detect()
                        .address
                        .map(|found| stack::service_log(&found, &root, service, 40))
                })
                .unwrap_or_default();
            Err(openbot_desktop_lib::ask::why_nothing_came_back(&log))
        }
    }
}

/**
What a previous run already wrote, so the wizard can arrive filled in.

Returned to the window because that is where the fields are, and it is the same machine and the
same person: reading their own file back to them is not a disclosure. The key is not logged here or
anywhere, and only the settings the wizard asks about are read.
*/
#[tauri::command]
fn already_configured<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    root: String,
) -> AlreadyConfigured {
    let mut configured = already_configured_for_root(root);
    configured.auto_start = !app
        .state::<Shell>()
        .stopped_in_session
        .load(std::sync::atomic::Ordering::SeqCst);
    configured
}

fn already_configured_for_root(root: String) -> AlreadyConfigured {
    let root = stack::root_from(&root);
    let env_file = root.join(".env");
    // Whatever an older version left of a chat-plan sign-in goes now, not at the next Start. This
    // reads nothing back and changes nothing on a machine that never had one.
    let _ = openbot_desktop_lib::retired_plan::purge(&root);
    let values = openbot_desktop_lib::vault::already_given_file_only(
        &env_file,
        &[
            /*
             * The model credentials too, so the wizard never asks twice for one of these either.
             *
             * A key already in the file is one somebody has already produced, and making them find
             * it again means opening a dotfile in an editor. Read back for the same reason the
             * Intelligence key is: it is their own file, on their own machine, and this is the
             * screen that asks for it.
             */
            "OPENAI_API_KEY",
            "ANTHROPIC_API_KEY",
            "OPENAI_BASE_URL",
            "OPENAI_CONTAINER_BASE_URL",
            "BOT_MODEL",
        ],
    );

    use openbot_desktop_lib::saved_intent::{Category, SavedIntent};
    let intent = SavedIntent::read(&root);
    let hint = |category, file_present| {
        (file_present || intent.categories.contains(&category)).then_some(true)
    };
    AlreadyConfigured {
        launch: preparation::launch(&root),
        installation: preparation::installation(&root),
        auto_start: true,
        saved: SavedConfiguration {
            model_api_keys: SavedModelApiKeys {
                openai: hint(
                    Category::OpenAiApiKey,
                    values.contains_key("OPENAI_API_KEY"),
                ),
                anthropic: hint(
                    Category::AnthropicApiKey,
                    values.contains_key("ANTHROPIC_API_KEY"),
                ),
                compatible: values
                    .get("OPENAI_BASE_URL")
                    .is_some_and(|url| intent.has_compatible_key_for(url))
                    .then_some(true),
            },
            model_sessions: SavedModelSessions {
                google: hint(Category::GoogleOauth, false),
                xai: hint(Category::XaiOauth, false),
            },
            model: intent.model,
        },
        values,
    }
}

/// The harness picker's rows. Data, so the screen is a list and not twelve branches.
#[tauri::command]
fn harnesses() -> Vec<harness::Harness> {
    harness::catalogue()
}

/// The model screen's rows. Independent of the picker above, and required to stay that way: no
/// harness on that list is tied to a vendor's models, so choosing one may not narrow this.
#[tauri::command]
fn providers() -> Vec<provider::Provider> {
    provider::catalogue()
}

#[tauri::command]
async fn begin_model_oauth(
    root: String,
    provider: String,
) -> Result<openbot_desktop_lib::provider_oauth::Authorization, String> {
    tauri::async_runtime::spawn_blocking(move || {
        openbot_desktop_lib::provider_oauth::begin(&stack::root_from(&root), &provider)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn finish_model_oauth(attempt_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        openbot_desktop_lib::provider_oauth::finish(&attempt_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn cancel_model_oauth(attempt_id: String) {
    openbot_desktop_lib::provider_oauth::cancel(&attempt_id);
}

/// `bun` from PATH, or the places an installer puts it when PATH has not been reloaded.
fn which_bun() -> Option<PathBuf> {
    if quiet::command("bun")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        if let Some(path) = std::env::var_os("PATH").and_then(|path| {
            std::env::split_paths(&path)
                .map(|directory| directory.join(if cfg!(windows) { "bun.exe" } else { "bun" }))
                .find(|path| path.is_file())
        }) {
            return Some(path);
        }
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()?;
    let candidates = [
        PathBuf::from(&home).join(".bun/bin/bun"),
        PathBuf::from(&home).join(".bun/bin/bun.exe"),
    ];
    candidates.into_iter().find(|path| path.exists())
}

/// Watch the three host processes and start one again when it dies.
///
/// The policy is in `supervise.rs`; this is the loop that applies it. It ends when the stack is
/// stopped, which is what clearing the root means, so stopping does not race a restart.
fn publish_connection_failure<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    root: &Path,
    generation: u64,
    connection: openbot_desktop_lib::problem::Connection,
) -> Result<bool, String> {
    let shell = app.state::<Shell>();
    let _startup = shell.startup.lock().unwrap();
    if shell.generation.load(std::sync::atomic::Ordering::SeqCst) != generation
        || shell.root.lock().unwrap().as_deref() != Some(root)
    {
        return Ok(false);
    }
    if recovery_required(&shell, root) {
        return Ok(true);
    }
    let said = match connection {
        openbot_desktop_lib::problem::Connection::Model => {
            "Your AI connection was refused. Refresh it to continue using your existing ArkAgent."
        }
    };
    mark_recovery_required(&shell, root, generation);
    if let Some(recovery) = shell.recovery_required.lock().unwrap().as_mut() {
        recovery.connection = Some(connection.clone());
    }
    *shell.last_failure.lock().unwrap() = Some(Problem::plain(said).connection(connection));
    show_setup_and_focus(app.clone())?;
    Ok(true)
}

#[allow(
    clippy::too_many_arguments,
    reason = "Retain selected ports alongside the supervised run's identity and credentials."
)]
fn supervise_host_processes<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    root: PathBuf,
    logs: PathBuf,
    bun: PathBuf,
    // Carried rather than fetched again on each restart. A restart happens when something is
    // already wrong, and a credential prompt at that moment is the worst time to ask for one.
    secrets: stack::Secrets,
    generation: u64,
    ports: openbot_env::Ports,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        eprintln!(
            "[watch] supervising {} host processes",
            stack::HOST_PROCESSES.len()
        );
        let mut watches: Vec<supervise::Watch> = stack::HOST_PROCESSES
            .iter()
            .map(|process| supervise::Watch::new(process.name))
            .collect();
        let connection_client = desktop_connection::client()
            .map_err(|error| {
                eprintln!("[watch] {error}");
            })
            .ok();
        let mut connection_notice_sent = false;
        let mut connection_poll_failed = false;

        loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            let shell = app.state::<Shell>();
            // Not this run's any more, or no run at all.
            if shell.generation.load(std::sync::atomic::Ordering::SeqCst) != generation
                || shell.root.lock().unwrap().is_none()
            {
                return;
            }

            if connection_notice_sent && !recovery_required(&shell, &root) {
                connection_notice_sent = false;
            }
            if !connection_notice_sent {
                if let (Some(client), Some(token)) = (
                    &connection_client,
                    secrets.get("OPENBOT_DESKTOP_HOST_TOKEN"),
                ) {
                    match desktop_connection::poll(client, ports.server, token) {
                        Ok(Some(connection)) => {
                            match publish_connection_failure(&app, &root, generation, connection) {
                                Ok(published) => connection_notice_sent = published,
                                Err(error) => {
                                    eprintln!("[watch] could not show connection refresh: {error}")
                                }
                            }
                        }
                        Ok(None) => connection_poll_failed = false,
                        Err(error) => {
                            if !connection_poll_failed {
                                eprintln!("[watch] {error}");
                            }
                            connection_poll_failed = true;
                        }
                    }
                }
            }

            // Which ones have died. Collected rather than acted on under the lock, because a
            // restart waits, and waiting while holding the children is how Stop would block on a
            // backoff nobody asked it to sit through.
            let dead: Vec<&'static str> = {
                let mut children = shell.children.lock().unwrap();
                let mut dead = Vec::new();
                for (name, child) in children.iter_mut() {
                    if let Ok(Some(_)) = child.try_wait() {
                        dead.push(*name);
                    }
                }
                dead
            };

            if !dead.is_empty() {
                eprintln!("[watch] dead: {dead:?}");
            }
            for name in dead {
                let Some(watch) = watches.iter_mut().find(|watch| watch.name == name) else {
                    continue;
                };
                if !watch.should_restart(std::time::Instant::now()) {
                    // A restore already probing may finish first; publish recovery and its setup
                    // navigation together after it, so that late probe cannot undo this transition.
                    let _startup = shell.startup.lock().unwrap();
                    // Let go of it. A dead child left in the list is found dead again two seconds
                    // later, and forever after: the count climbs past what actually happened, the
                    // window is sent back to the setup screen on a loop, and the giving up that was
                    // supposed to stop a hot laptop becomes one.
                    {
                        let mut children = shell.children.lock().unwrap();
                        if shell.generation.load(std::sync::atomic::Ordering::SeqCst) != generation
                            || shell.root.lock().unwrap().as_deref() != Some(root.as_path())
                        {
                            return;
                        }
                        children.retain(|(held, _)| *held != name);
                    }

                    let reason = watch.gave_up();
                    mark_recovery_required(&shell, &root, generation);
                    report(&app, name, false, reason.clone());
                    /*
                     * Both registers here too. `gave_up` names the process and quotes the tail of
                     * its log, which is the developer half; the person needs to know a piece of
                     * OpenBot stopped and that starting again is the thing to try.
                     */
                    *shell.last_failure.lock().unwrap() =
                        Some(openbot_desktop_lib::problem::Problem::with(
                            format!(
                                "Part of ArkAgent ({name}) stopped and could not be started again. \
                                 Try starting ArkAgent once more."
                            ),
                            reason,
                        ));
                    // Back to the setup screen. By now the window is showing OpenBot, and OpenBot
                    // is not running: leaving it there is a window that lies.
                    let _ = show_setup(app.clone());
                    continue;
                }
                report(
                    &app,
                    name,
                    false,
                    format!("{name} stopped. Starting it again."),
                );
                std::thread::sleep(supervise::backoff(watch.restarts - 1));

                // Asked again after the backoff: a stop, or another start, may have happened while
                // this was waiting, and starting a process into either is how an orphan is made.
                if shell.generation.load(std::sync::atomic::Ordering::SeqCst) != generation
                    || shell.root.lock().unwrap().is_none()
                {
                    return;
                }
                let Some(process) = stack::HOST_PROCESSES
                    .iter()
                    .find(|process| process.name == name)
                else {
                    continue;
                };
                match restart_host_process_with(&shell, &root, name, generation, || {
                    stack::spawn_host_process(process, &root, &logs, &bun, &secrets)
                }) {
                    Ok(true) => report(&app, name, true, "started again"),
                    Ok(false) => return,
                    Err(problem) => {
                        report(&app, name, false, problem.said.clone());
                        *shell.last_failure.lock().unwrap() = Some(problem);
                    }
                }
            }
        }
    })
}

/// The same lock covers generation validation, launch, publication, and owned cleanup on every
/// platform. Stop can retire during spawn, but cannot finish before receiving that child handle.
fn restart_host_process_with<F>(
    shell: &Shell,
    root: &Path,
    name: &'static str,
    generation: u64,
    spawn: F,
) -> Result<bool, Problem>
where
    F: FnOnce() -> std::io::Result<std::process::Child>,
{
    let mut children = shell.children.lock().unwrap();
    if shell.generation.load(std::sync::atomic::Ordering::SeqCst) != generation
        || shell.root.lock().unwrap().as_deref() != Some(root)
    {
        return Ok(false);
    }
    let child = spawn().map_err(|error| {
        Problem::with(
            format!("ArkAgent could not restart {name}."),
            error.to_string(),
        )
    })?;
    #[cfg(unix)]
    stack::replace_host_process(root, &mut children, name, child)?;
    #[cfg(not(unix))]
    stack::replace_windows_host_process_with(
        root,
        &mut children,
        name,
        child,
        Path::new("powershell"),
    )?;
    Ok(shell.generation.load(std::sync::atomic::Ordering::SeqCst) == generation)
}

/// Point the window at OpenBot if it is up, and at the setup screen if it is not.
///
/// Used by the tray and by a second launch, both of which happen at moments when the caller has no
/// idea which of the two the person should be looking at.
fn show_whichever_applies(app: &tauri::AppHandle) {
    match ports_for_shell(app) {
        Ok(ports) => restore_window_on(app, &ports),
        Err(problem) => {
            *app.state::<Shell>().last_failure.lock().unwrap() = Some(problem);
            if let Err(error) = show_setup_and_focus(app.clone()) {
                eprintln!("{error}");
            }
        }
    }
}

fn restore_window_on<R: tauri::Runtime>(app: &tauri::AppHandle<R>, ports: &openbot_env::Ports) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let shell = app.state::<Shell>();
    let _startup = shell.startup.lock().unwrap();
    let root = cleanup_root(&shell, &stack::default_root());
    // Restore has the same deployment ownership requirement as the setup page's passive probe.
    // A successful app-port response alone may belong to another installation or application.
    let destination = if let Some(url) = (!recovery_required_or_pending_quit_notice(&shell, &root))
        .then(|| owned_app_url(&root, ports))
        .flatten()
    {
        url.parse().ok()
    } else {
        setup_destination(app).ok()
    };
    if let Some(destination) = destination {
        let already_showing = window
            .url()
            .is_ok_and(|current| same_window_app(&current, &destination));
        if !already_showing {
            allow_save_as(app, destination.as_str());
            allow_trial_import(app, destination.as_str());
            let _ = window.navigate(destination);
        }
    }
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

fn schedule_second_instance_restore<T, F>(
    context: T,
    restore: F,
) -> std::io::Result<std::thread::JoinHandle<()>>
where
    T: Send + 'static,
    F: FnOnce(T) + Send + 'static,
{
    std::thread::Builder::new()
        .name("openbot-second-instance-restore".into())
        .spawn(move || restore(context))
}

fn restore_after_second_instance(app: &tauri::AppHandle) {
    let app = app.clone();
    let reporting_app = app.clone();
    if let Err(error) = schedule_second_instance_restore(app, |app| {
        show_whichever_applies(&app);
    }) {
        eprintln!("[single-instance] restore scheduling failed: {error}");
        report(
            &reporting_app,
            "open",
            false,
            format!("ArkAgent could not show the existing window: {error}"),
        );
    }
}

fn publish_quit_notice_failure<R: tauri::Runtime>(app: tauri::AppHandle<R>, error: String) {
    let problem = Problem::with("ArkAgent could not record a shutdown problem.", error);
    let shell = app.state::<Shell>();
    {
        let _startup = shell.startup.lock().unwrap();
        let root = cleanup_root(&shell, &stack::default_root());
        let generation = shell.generation.load(std::sync::atomic::Ordering::SeqCst);
        mark_recovery_required(&shell, &root, generation);
        *shell.last_failure.lock().unwrap() = Some(problem);
    }
    let _ = show_setup_and_focus(app);
}

fn stop_from_menu<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    std::thread::spawn(move || {
        let root = default_root();
        let root_path = PathBuf::from(&root);
        eprintln!("[menu] stopping the stack under {root}");
        match stop_everything(&app, &root_path) {
            Ok(()) => {
                eprintln!("[menu] stopped");
                report(&app, "stopped", true, "ArkAgent has been stopped");
            }
            // Said rather than swallowed. A menu item that fails silently is worse than one
            // that is not there: the person believes the stack is down and it is not.
            Err(detail) => {
                eprintln!("[menu] stop failed: {detail}");
                let problem = Problem::with(
                    "ArkAgent could not finish stopping. Try Stop ArkAgent again.",
                    detail,
                );
                let shell = app.state::<Shell>();
                {
                    let _startup = shell.startup.lock().unwrap();
                    let root = cleanup_root(&shell, &root_path);
                    let generation = shell.generation.load(std::sync::atomic::Ordering::SeqCst);
                    mark_recovery_required(&shell, &root, generation);
                    *shell.last_failure.lock().unwrap() = Some(problem.clone());
                }
                report(&app, "stopped", false, problem.said);
            }
        }
        let _ = show_setup(app.clone());
    });
}

/// What each of the three items does, wherever it was chosen from.
///
/// The tray and the window menu carry the same items, so they share one function: two copies would
/// be two chances for Stop to mean something different depending on where somebody clicked.
fn chose(app: &tauri::AppHandle, item: &str) {
    match item {
        "open" => show_whichever_applies(app),
        // Stop without quitting: the stack is what costs something to leave running, and somebody
        // who wants it stopped does not necessarily want the application gone.
        "stop" => stop_from_menu(app.clone()),
        // The one place the person's own browser is switched on (device control, phase 1).
        "own_browser" => toggle_own_browser(app),
        "about" => show_about(app),
        // Exit rather than hide: quitting is a decision to stop, and the exit handler is what stops
        // the processes with it.
        "quit" => {
            stop_join_relay();
            app.exit(0);
        }
        _ => {}
    }
}

/// What the page hears when its window becomes the active one again: `WINDOW_RETURNED` in
/// `app/src/hooks/use-focus-on-return.ts`, which puts the caret back in the message box.
const WINDOW_RETURNED_SCRIPT: &str = "window.dispatchEvent(new Event('arkagent:window-returned'))";

/// The window is active again: give the keyboard to the page inside it, and tell the page (desk #73).
///
/// Restored from the taskbar on Linux, the window became active while the web view inside it was not
/// told, so the first characters typed went nowhere until the message box was clicked (DT Lab,
/// v0.1.24: "The qu" lost). There, focusing the web view hands it the keyboard. The event lets the
/// page put the caret in the message box, which it does only when nothing else the person can type
/// into has it.
///
/// LINUX ONLY for the web view's focus. On Windows the web view library already moves focus into the
/// page whenever the window gains it (`WM_SETFOCUS`), and doing it again here made the window lose and
/// regain focus in a loop: the message box's outline blinked several times a second and typing broke
/// (Amgad's Windows PC, v0.1.26). And at most once a second on every platform, so no focus event this
/// causes can bring it back.
fn keyboard_to_the_page<R: tauri::Runtime>(window: &tauri::Window<R>) {
    static LAST: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
    {
        let mut last = LAST.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let now = std::time::Instant::now();
        if !window_returned_is_due(*last, now) {
            return;
        }
        *last = Some(now);
    }
    let Some(webview) = window.app_handle().get_webview_window(window.label()) else {
        return;
    };
    #[cfg(target_os = "linux")]
    {
        let page: &tauri::Webview<R> = webview.as_ref();
        let _ = page.set_focus();
    }
    let _ = webview.eval(WINDOW_RETURNED_SCRIPT);
}

/// The shortest gap between two hand-overs of the keyboard. A person switching back to the window
/// twice within it loses nothing: the page keeps the caret where the first one put it.
const WINDOW_RETURNED_GAP: std::time::Duration = std::time::Duration::from_secs(1);

fn window_returned_is_due(last: Option<std::time::Instant>, now: std::time::Instant) -> bool {
    match last {
        None => true,
        Some(last) => now.saturating_duration_since(last) >= WINDOW_RETURNED_GAP,
    }
}

/// The main window, built from its configuration with a download handler (DT Lab, #109).
///
/// Left to the web view, "Download" in the ArkAgent window (Propose a change's JSON file, for one)
/// saved silently into the app's working folder. Every download now goes to the person's Downloads
/// folder, never over a file already there, and a box says where it went, with Show in folder.
///
/// Not a Save As dialog: the destination has to be decided inside this handler, on the thread that
/// runs the window, where waiting for a dialog would hold the window still.
fn build_main_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<tauri::WebviewWindow<R>, String> {
    use openbot_desktop_lib::downloads;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};
    use tauri::webview::DownloadEvent;

    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .cloned()
        .ok_or("the ArkAgent window is not configured")?;
    // Where each download was sent, by address: macOS does not say where a finished one went.
    let sent: Arc<Mutex<HashMap<String, std::path::PathBuf>>> = Arc::default();
    tauri::WebviewWindowBuilder::from_config(app, &config)
        .map_err(|error| format!("could not prepare the ArkAgent window: {error}"))?
        .on_download(move |webview, event| {
            match event {
                DownloadEvent::Requested { url, destination } => {
                    if let Ok(folder) = webview.app_handle().path().download_dir() {
                        let _ = std::fs::create_dir_all(&folder);
                        *destination = downloads::destination(&folder, destination);
                        sent.lock()
                            .unwrap()
                            .insert(url.to_string(), destination.clone());
                    }
                }
                DownloadEvent::Finished { url, path, success } => {
                    let path = path.or_else(|| sent.lock().unwrap().remove(url.as_str()));
                    tell_about_download(webview.app_handle(), path, success);
                }
                _ => {}
            }
            true
        })
        .build()
        .map_err(|error| format!("could not open the ArkAgent window: {error}"))
}

/// Save As for a file the app makes itself (v0.1.49): the dialog suggests the file's name in the
/// Downloads folder, the person chooses where, Cancel saves nothing, and after saving the same box
/// with "Show in folder" as a download. Reachable only as `plugin:ark-save|save_download`, granted
/// by `allow_save_as` to the main window on the app's own origin.
#[tauri::command]
async fn save_download<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
    text: String,
) -> Result<bool, String> {
    use openbot_desktop_lib::downloads;
    use tauri_plugin_dialog::DialogExt;
    if text.len() > downloads::MAX_SAVE_BYTES {
        return Err("The file is too large to save.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_file_name(downloads::suggested_name(&name));
        if let Ok(folder) = app.path().download_dir() {
            dialog = dialog.set_directory(folder);
        }
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        let choice = dialog
            .blocking_save_file()
            .and_then(|path| path.into_path().ok());
        match downloads::save_chosen(choice, &text) {
            Ok(Some(path)) => {
                tell_about_download(&app, Some(path), true);
                Ok(true)
            }
            Ok(None) => Ok(false),
            Err(_) => {
                tell_about_download(&app, None, false);
                Ok(false)
            }
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Present once the Save As plugin is registered, as it is in the app itself (with the ACL that
/// names its permission). Tauri panics on a capability whose permission it does not know, so
/// nothing is granted without it, e.g. in a test app built without the plugin.
struct SaveAsRegistered;

/// The Save As plugin: one command, and no permission until `allow_save_as` grants it.
fn save_as_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("ark-save")
        .invoke_handler(tauri::generate_handler![save_download])
        .setup(|app, _api| {
            app.manage(SaveAsRegistered);
            Ok(())
        })
        .build()
}

/// The waiting trial files (Eurodiagnosi, 18 Dec 2026), for the app to hand to the server with the
/// signed-in administrator's session. Reachable only as `plugin:ark-trial|waiting_trial_files`,
/// granted by `allow_trial_import` to the main window on this install's own app origin.
#[tauri::command]
fn waiting_trial_files<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
) -> Vec<openbot_desktop_lib::trial_profile::Waiting> {
    app.path()
        .app_config_dir()
        .map(|config| openbot_desktop_lib::trial_profile::waiting(&config))
        .unwrap_or_default()
}

/// What the server answered the app for one waiting trial file: moved and logged by the desktop.
#[tauri::command]
fn trial_file_answered<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    file: String,
    status: u16,
    answer: String,
) -> Result<(), String> {
    let config = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    let answer: String = answer.chars().take(4_000).collect();
    openbot_desktop_lib::trial_profile::answered(&config, &file, status, &answer).map(|_| ())
}

/// Present once the trial import plugin is registered, as Save As is.
struct TrialImportRegistered;

/// The trial import plugin: two commands, and no permission until `allow_trial_import` grants them.
fn trial_import_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("ark-trial")
        .invoke_handler(tauri::generate_handler![
            waiting_trial_files,
            trial_file_answered
        ])
        .setup(|app, _api| {
            app.manage(TrialImportRegistered);
            Ok(())
        })
        .build()
}

/// Grants Save As to the main window for exactly this app origin (`downloads::save_as_origin`),
/// once per origin. Nothing for any other address.
fn allow_save_as<R: tauri::Runtime>(app: &tauri::AppHandle<R>, destination: &str) {
    use openbot_desktop_lib::downloads;
    use std::collections::HashSet;
    use std::sync::{Mutex, OnceLock};
    static GRANTED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    if app.try_state::<SaveAsRegistered>().is_none() {
        return;
    }
    let Some(origin) = downloads::save_as_origin(destination) else {
        return;
    };
    let mut granted = GRANTED
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if granted.contains(&origin) {
        return;
    }
    let capability = tauri::ipc::CapabilityBuilder::new(format!("save-as-{}", granted.len()))
        .window("main")
        .remote(origin.clone())
        .permission("ark-save:allow-save-download");
    match app.add_capability(capability) {
        Ok(()) => {
            granted.insert(origin);
        }
        Err(error) => eprintln!("[save-as] not granted: {error}"),
    }
}

/// Grants the trial import commands to the main window for exactly this app origin, once per origin
/// (Eurodiagnosi, 18 Dec 2026). Only for this install's own server: never on a staff computer's
/// join relay, whose pages are the company computer's (security review of PR 260, L2).
fn allow_trial_import<R: tauri::Runtime>(app: &tauri::AppHandle<R>, destination: &str) {
    use openbot_desktop_lib::downloads;
    use std::collections::HashSet;
    use std::sync::{Mutex, OnceLock};
    static GRANTED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    if app.try_state::<TrialImportRegistered>().is_none() {
        return;
    }
    let Some(origin) = downloads::save_as_origin(destination) else {
        return;
    };
    let mut granted = GRANTED
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if granted.contains(&origin) {
        return;
    }
    let capability = tauri::ipc::CapabilityBuilder::new(format!("trial-import-{}", granted.len()))
        .window("main")
        .remote(origin.clone())
        .permission("ark-trial:allow-waiting-trial-files")
        .permission("ark-trial:allow-trial-file-answered");
    match app.add_capability(capability) {
        Ok(()) => {
            granted.insert(origin);
        }
        Err(error) => eprintln!("[trial-import] not granted: {error}"),
    }
}

/// The box after a download: where the file is, and a button that shows it in its folder.
fn tell_about_download<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: Option<std::path::PathBuf>,
    success: bool,
) {
    use openbot_desktop_lib::{downloads, language};
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    use tauri_plugin_opener::OpenerExt;
    let greek = language::greek();
    let title = language::pick("Download", "Λήψη");
    let mut dialog = app.dialog().message(match (&path, success) {
        (Some(path), true) => downloads::saved_message(path, greek),
        _ => downloads::failed_message(greek).to_string(),
    });
    dialog = dialog.title(title);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.parent(&window);
    }
    match (path, success) {
        (Some(path), true) => {
            let opener = app.clone();
            dialog
                .kind(MessageDialogKind::Info)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    language::pick("Show in folder", "Εμφάνιση στον φάκελο").to_string(),
                    language::pick("OK", "Εντάξει").to_string(),
                ))
                .show(move |show| {
                    if show {
                        let _ = opener.opener().reveal_item_in_dir(&path);
                    }
                });
        }
        _ => dialog.kind(MessageDialogKind::Error).show(|_| {}),
    }
}

/// Help → About ArkAgent: the version, in a box of its own (desk #73). Not blocking, so the menu
/// thread is never held while the box is open.
fn show_about(app: &tauri::AppHandle) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
    let mut dialog = app
        .dialog()
        .message(about::text(about::version()))
        .title(about::TITLE)
        .kind(MessageDialogKind::Info);
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.parent(&window);
    }
    dialog.show(|_| {});
}

fn quit_menu_accelerator() -> Option<&'static str> {
    Some(QUIT_MENU_ACCELERATOR)
}

fn main() {
    // Before anything else can fail: a panic in a release build on Windows has no console to go to
    // (desk #73, the window that vanished), so it is written beside the other logs.
    crash_log::install(stack::default_root(), about::version().to_string());
    tauri::Builder::default()
        // A second launch is somebody looking for the window they already have, not a request for a
        // second stack. Without this both copies bind the same ports and the loser reports a
        // failure that belongs to the winner.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            restore_after_second_instance(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // Automatic updates (v0.1.57): signed by BlackArk, checked in the background (auto_update.rs).
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Save As for files the app makes (v0.1.49); no permission until allow_save_as grants it.
        .plugin(save_as_plugin())
        // The waiting trial files for the app to hand over (Eurodiagnosi, 18 Dec 2026); likewise.
        .plugin(trial_import_plugin())
        .manage(Shell::default())
        .invoke_handler(tauri::generate_handler![
            detect_engine,
            windows_blocker,
            windows_blocker_instruction,
            prepare_engine,
            prepare_installation,
            start_stack,
            reset_leftover_database,
            repair_leftover_machine,
            kept_machine_copy,
            delete_machine_copy,
            stop_stack,
            show_openbot,
            show_setup,
            already_running,
            last_failure,
            default_root,
            selected_root,
            harnesses,
            providers,
            already_configured,
            begin_model_oauth,
            finish_model_oauth,
            cancel_model_oauth,
            local_model_plan,
            local_model_prepare,
            local_model_cancel,
            local_model_unfinished,
            local_model_discard,
            ask_the_bot,
            joined_company,
            join_company,
            leave_company,
        ])
        // A packaged application is not a browser tab. Left alone, WebView2 answers a right-click
        // with Back, Refresh, Save as and Print: Back walks the window out of OpenBot with nothing
        // to walk it home, and Save as offers to write the page to disk as `Webpage, complete`.
        // macOS never showed this because Tauri suppresses it there in release builds; Windows has
        // no such setting, and Tauri has no configuration option for it either, so the page is
        // asked to refuse. Every navigation, because the window navigates to OpenBot and back.
        .on_page_load(|window, _| {
            let _ = window
                .eval("document.addEventListener('contextmenu', e => e.preventDefault(), true)");
        })
        // Closing the window hides it. A tray application whose window is destroyed on close has a
        // menu item that points at nothing: `get_webview_window` returns None from then on, and the
        // only way back is to quit and start again, with a stack still running that nothing on
        // screen can reach.
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
            }
            tauri::WindowEvent::Focused(true) => keyboard_to_the_page(window),
            _ => {}
        })
        .setup(|app| {
            // Every installed app gets each release by itself (Amgad, 26 Nov 2026). Before anything
            // else here, so a release that fails below still finds and installs its fix.
            openbot_desktop_lib::auto_update::start(app.handle().clone());
            // First, so everything below finds the window where Tauri used to have built it.
            build_main_window(app.handle())?;
            if let Some(root) = app
                .path()
                .app_config_dir()
                .ok()
                .and_then(|config| preparation::selected_root(&config))
            {
                remember_selected_root(&app.state::<Shell>(), &root);
            }
            // Where the Compose provider OpenBot installs itself lives, told once so every engine
            // command can put it on the child's PATH. Before anything asks for an engine.
            engine::tools_live_in(engine::tools_dir_under(&acquire::download_dir(
                &stack::default_root(),
            )));

            remember_setup_url(app.handle())?;

            // The status menu lets somebody open the window, stop the stack, or quit the app.
            use openbot_desktop_lib::language::pick;
            use tauri::menu::{Menu, MenuItem};
            use tauri::tray::TrayIconBuilder;
            // In the language chosen the last time setup opened the app (#108).
            if let Ok(config) = app.path().app_config_dir() {
                openbot_desktop_lib::language::load(&config);
            }
            let open_label = pick("Open ArkAgent", "Άνοιγμα ArkAgent");
            let stop_label = pick("Stop ArkAgent", "Διακοπή ArkAgent");
            let quit_label = pick("Quit", "Έξοδος");
            let about_label = pick(about::TITLE, "Σχετικά με το ArkAgent");
            // Device control (own browser): its label stays as it was until Amgad's separate yes on
            // the translation (standing rule); the follow-up PR carries the Greek.
            let own_browser_label = "Let digital employees use my browser";

            let open = MenuItem::with_id(app, "open", open_label, true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop", stop_label, true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", quit_label, true, quit_menu_accelerator())?;
            let tray_about = MenuItem::with_id(app, "about", about_label, true, None::<&str>)?;
            /*
             * THE PERSON'S OWN BROWSER, SWITCHED HERE AND ONLY HERE (device control, phase 1).
             *
             * A native menu item rather than a control in the web app, so nothing a page shows and
             * nothing a digital employee says can turn it on. Off unless the person turned it on.
             */
            let own_browser_on = app
                .path()
                .app_config_dir()
                .map(|config| own_browser::enabled(&config))
                .unwrap_or(false);
            let own_browser_item = tauri::menu::CheckMenuItem::with_id(
                app,
                "own_browser",
                own_browser_label,
                true,
                own_browser_on,
                None::<&str>,
            )?;
            let window_own_browser_item = tauri::menu::CheckMenuItem::with_id(
                app,
                "own_browser",
                own_browser_label,
                true,
                own_browser_on,
                None::<&str>,
            )?;
            *app.state::<Shell>().own_browser_menu.lock().unwrap() =
                vec![own_browser_item.clone(), window_own_browser_item.clone()];
            let menu =
                Menu::with_items(app, &[&open, &own_browser_item, &stop, &tray_about, &quit])?;

            TrayIconBuilder::with_id("openbot")
                .icon(tray::icon())
                .icon_as_template(false)
                .tooltip("ArkAgent")
                .menu(&menu)
                .build(app)?;

            // The same three items on the window itself, because the tray cannot be relied on and
            // Stop lives nowhere else.
            //
            // Linux needs a tray host to draw the icon, and Windows can place it in overflow.
            // The tray library restores the Windows icon after Explorer restarts, but the window
            // menu still provides access when the tray is unavailable or hard to find.
            // Its own items, not the tray's: a menu item belongs to one menu, and the two menus
            // outlive each other. The ids match so both arrive at the same function.
            use tauri::menu::Submenu;
            let window_open = MenuItem::with_id(app, "open", open_label, true, None::<&str>)?;
            let window_stop = MenuItem::with_id(app, "stop", stop_label, true, None::<&str>)?;
            let window_quit =
                MenuItem::with_id(app, "quit", quit_label, true, quit_menu_accelerator())?;
            // A submenu, because a top-level entry in a menu bar has to be one to open at all.
            let openbot = Submenu::with_items(
                app,
                "ArkAgent",
                true,
                &[
                    &window_open,
                    &window_own_browser_item,
                    &window_stop,
                    &window_quit,
                ],
            )?;
            /*
             * AN EDIT MENU, WITHOUT WHICH COMMAND-V DOES NOTHING.
             *
             * MEASURED, on the screen that asks for a paste. macOS routes the clipboard shortcuts
             * through the menu bar, so a window with no Edit menu has no Paste, and a webview text
             * field silently ignores the keystroke. Typing worked and pasting did not, on the one
             * screen whose own instruction is "paste the code it shows you". Every person signing
             * in to a Claude plan would have reached that field, pressed the shortcut everybody
             * knows, and had nothing happen.
             *
             * Predefined items rather than our own: these carry the standard shortcuts and the
             * standard behaviour, which is the whole point of them being where a person expects.
             */
            use tauri::menu::PredefinedMenuItem;
            let edit = Submenu::with_items(
                app,
                pick("Edit", "Επεξεργασία"),
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?;
            // Help → About ArkAgent, where a person looks for which version they have (desk #73).
            let help = Submenu::with_items(
                app,
                pick("Help", "Βοήθεια"),
                true,
                &[&MenuItem::with_id(
                    app,
                    "about",
                    about_label,
                    true,
                    None::<&str>,
                )?],
            )?;
            app.set_menu(Menu::with_items(app, &[&openbot, &edit, &help])?)?;
            app.on_menu_event(|app, event| chose(app, event.id().as_ref()));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the ArkAgent window could not be created")
        .run(|app, event| {
            match event {
                #[cfg(target_os = "macos")]
                tauri::RunEvent::Reopen { .. } => {
                    show_whichever_applies(app);
                }
                tauri::RunEvent::ExitRequested { api, code, .. } => {
                    // Exit runs on the event-loop thread. Waiting there for Windows process
                    // inventory or Compose made Quit show "Not Responding". Keep the loop alive
                    // until cleanup finishes, then allow its final exit without repeating work.
                    let cleaning_app = app.clone();
                    let notice_app = app.clone();
                    let notice_failure_app = app.clone();
                    let exiting_app = app.clone();
                    if let Err(error) = request_quit_with(
                        std::sync::Arc::clone(&app.state::<Shell>().quit),
                        code,
                        || api.prevent_exit(),
                        move || {
                            finish_machine_step(&cleaning_app, &acquire::MACHINE_WORK);
                            let shell = cleaning_app.state::<Shell>();
                            exit_cleanup_with(
                                &shell,
                                &stack::default_root(),
                                stack::stop_processes_under,
                                |root| down_containers_on_quit(&shell, root),
                            )
                        },
                        QuitDiagnostics {
                            sink: move |failures: Vec<String>| {
                                for failure in &failures {
                                    eprintln!("{failure}");
                                }
                                let shell = notice_app.state::<Shell>();
                                let root = cleanup_root(&shell, &stack::default_root());
                                write_quit_cleanup_notice(&root, &failures)
                            },
                            failed: move |error: String| {
                                acquire::MACHINE_WORK.reopen();
                                publish_quit_notice_failure(notice_failure_app.clone(), error)
                            },
                        },
                        move |code| exiting_app.exit(code),
                        |work| {
                            std::thread::Builder::new()
                                .name("openbot-quit-cleanup".into())
                                .spawn(work)
                                .map(|_| ())
                        },
                    ) {
                        eprintln!("[exit] could not start cleanup: {error}");
                        acquire::MACHINE_WORK.reopen();
                        report(
                            app,
                            "quit",
                            false,
                            "ArkAgent could not start shutting down. Try Quit again.",
                        );
                    }
                }
                _ => {}
            }
        });
}

#[cfg(test)]
mod save_as_permission_tests {
    use super::*;

    /// Calls Save As as a page at `url` in the main window would, with the app's real ACL.
    fn call_from(
        window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        url: &str,
        text: String,
    ) -> Result<serde_json::Value, serde_json::Value> {
        tauri::test::get_ipc_response(
            window,
            tauri::webview::InvokeRequest {
                cmd: "plugin:ark-save|save_download".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: url.parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(
                    serde_json::json!({ "name": "x.json", "text": text }),
                ),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        )
        .map(|body| body.deserialize::<serde_json::Value>().unwrap())
    }

    #[test]
    fn save_as_is_callable_only_from_the_app_origin_it_was_granted_to() {
        let app = tauri::test::mock_builder()
            .plugin(save_as_plugin())
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        // Larger than allowed, so a call that gets through is answered by the command itself
        // ("too large") without opening a dialog; one that does not is refused by the ACL.
        let big = || "x".repeat(openbot_desktop_lib::downloads::MAX_SAVE_BYTES + 1);
        let refused = |result: Result<serde_json::Value, serde_json::Value>| {
            let error = result.expect_err("refused");
            assert!(
                error.to_string().contains("not allowed")
                    && !error.to_string().contains("too large"),
                "reached the command: {error}"
            );
        };
        refused(call_from(&window, "http://127.0.0.1:3010/", big()));
        allow_save_as(app.handle(), "http://127.0.0.1:3010/channel/x?lang=el");
        let reached =
            call_from(&window, "http://127.0.0.1:3010/agents", big()).expect_err("too large");
        assert!(reached.to_string().contains("too large"), "{reached}");
        // Another port, another host, or the setup page: still refused.
        refused(call_from(&window, "http://127.0.0.1:3011/", big()));
        refused(call_from(&window, "http://evil.example:3010/", big()));
        // An address that is not the app's own grants nothing.
        allow_save_as(app.handle(), "https://example.com/");
        refused(call_from(&window, "https://example.com/", big()));
    }

    /// Calls a trial import command as a page at `url` in the main window would.
    fn trial_call_from(
        window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
        url: &str,
        cmd: &str,
        body: serde_json::Value,
    ) -> Result<serde_json::Value, serde_json::Value> {
        tauri::test::get_ipc_response(
            window,
            tauri::webview::InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: url.parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        )
        .map(|body| body.deserialize::<serde_json::Value>().unwrap())
    }

    #[test]
    fn the_trial_import_commands_are_callable_only_from_the_app_origin_they_were_granted_to() {
        // Its own port: the grant is remembered per origin for the whole process (allow_save_as).
        let app = tauri::test::mock_builder()
            .plugin(save_as_plugin())
            .plugin(trial_import_plugin())
            .build(tauri::generate_context!(test = true))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let waiting = "plugin:ark-trial|waiting_trial_files";
        // A name that is not waiting: a call that gets through is answered by the command itself.
        let answered = "plugin:ark-trial|trial_file_answered";
        let nothing = serde_json::json!({ "file": "../x.arktrial", "status": 200, "answer": "{}" });
        let refused = |result: Result<serde_json::Value, serde_json::Value>| {
            let error = result.expect_err("refused");
            assert!(
                error.to_string().contains("not allowed"),
                "reached the command: {error}"
            );
        };
        refused(trial_call_from(
            &window,
            "http://127.0.0.1:3020/",
            waiting,
            serde_json::json!({}),
        ));
        refused(trial_call_from(
            &window,
            "http://127.0.0.1:3020/",
            answered,
            nothing.clone(),
        ));
        // Save As alone (as on a staff computer's join relay) grants none of them.
        allow_save_as(app.handle(), "http://127.0.0.1:3020/?lang=el");
        refused(trial_call_from(
            &window,
            "http://127.0.0.1:3020/",
            waiting,
            serde_json::json!({}),
        ));
        allow_trial_import(app.handle(), "http://127.0.0.1:3020/?lang=el");
        assert!(trial_call_from(
            &window,
            "http://127.0.0.1:3020/",
            waiting,
            serde_json::json!({})
        )
        .expect("granted")
        .is_array());
        let error = trial_call_from(&window, "http://127.0.0.1:3020/", answered, nothing.clone())
            .expect_err("no such file");
        assert!(error.to_string().contains("No such file"), "{error}");
        refused(trial_call_from(
            &window,
            "http://127.0.0.1:3021/",
            waiting,
            serde_json::json!({}),
        ));
        refused(trial_call_from(
            &window,
            "http://evil.example:3020/",
            answered,
            nothing,
        ));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_app_opens_in_the_language_chosen_in_setup() {
        assert_eq!(
            super::with_language("http://127.0.0.1:3010/".into(), Some("el")),
            "http://127.0.0.1:3010/?lang=el"
        );
        assert_eq!(
            super::with_language("http://127.0.0.1:3010/?a=1".into(), Some("en")),
            "http://127.0.0.1:3010/?a=1&lang=en"
        );
        assert_eq!(
            super::with_language("http://127.0.0.1:3010/".into(), Some("fr")),
            "http://127.0.0.1:3010/"
        );
        assert_eq!(
            super::with_language("http://127.0.0.1:3010/".into(), None),
            "http://127.0.0.1:3010/"
        );
    }

    #[test]
    fn only_this_window_is_given_the_set_up_secret_in_its_fragment() {
        assert_eq!(
            super::with_setup_token("http://127.0.0.1:3010/?lang=el".into(), Some("ab+c/d=")),
            "http://127.0.0.1:3010/?lang=el#ark-setup=ab%2Bc%2Fd%3D"
        );
        assert_eq!(
            super::with_setup_token("http://127.0.0.1:3010/".into(), None),
            "http://127.0.0.1:3010/"
        );
        assert_eq!(
            super::with_setup_token("http://127.0.0.1:3010/".into(), Some("")),
            "http://127.0.0.1:3010/"
        );
    }

    #[test]
    fn focus_handed_to_the_page_at_most_once_a_second() {
        let start = std::time::Instant::now();
        assert!(super::window_returned_is_due(None, start));
        assert!(!super::window_returned_is_due(
            Some(start),
            start + std::time::Duration::from_millis(300)
        ));
        assert!(super::window_returned_is_due(
            Some(start),
            start + std::time::Duration::from_millis(1000)
        ));
    }

    #[test]
    fn the_window_returned_event_is_the_one_the_page_listens_for() {
        let page = include_str!("../../../app/src/hooks/use-focus-on-return.ts");
        assert!(page.contains("\"arkagent:window-returned\""));
        assert!(super::WINDOW_RETURNED_SCRIPT.contains("'arkagent:window-returned'"));
    }

    use super::*;
    use std::io::{Read, Write};

    include!("stop_ipc_tests.rs");

    #[test]
    fn quit_menu_uses_the_standard_quit_shortcut() {
        assert_eq!(quit_menu_accelerator(), Some("CmdOrCtrl+KeyQ"));
    }

    #[test]
    fn responsive_quit_returns_while_cleanup_is_blocked_then_exits_in_order() {
        use std::sync::{mpsc, Arc};
        let state = Arc::new(QuitState::default());
        let (entered, cleanup_started) = mpsc::channel();
        let (release, released) = mpsc::channel();
        let (returned, handler_returned) = mpsc::channel();
        let (exiting, exit_requested) = mpsc::channel();
        let events = Arc::new(Mutex::new(Vec::new()));
        let dispatch = {
            let state = state.clone();
            let before = events.clone();
            let during = events.clone();
            let after = events.clone();
            std::thread::spawn(move || {
                let result = request_quit_with(
                    state,
                    Some(37),
                    move || before.lock().unwrap().push("prevent"),
                    move || {
                        during.lock().unwrap().push("cleanup-started");
                        entered.send(()).unwrap();
                        released.recv().unwrap();
                        during.lock().unwrap().push("cleanup-finished");
                        Vec::new()
                    },
                    QuitDiagnostics {
                        sink: |_: Vec<String>| {
                            panic!("successful cleanup must not report a failure")
                        },
                        failed: |_: String| panic!("successful cleanup must not fail diagnostics"),
                    },
                    move |code| {
                        after.lock().unwrap().push("exit");
                        exiting.send(code).unwrap();
                    },
                    |work| std::thread::Builder::new().spawn(work).map(|_| ()),
                );
                returned.send(result).unwrap();
            })
        };
        cleanup_started
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        let returned_before_cleanup =
            handler_returned.recv_timeout(std::time::Duration::from_millis(200));
        let exit_before_cleanup = exit_requested.try_recv();
        // Always release and join before asserting, including against the synchronous regression.
        release.send(()).unwrap();
        dispatch.join().unwrap();
        let exit_code = exit_requested
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        assert!(
            returned_before_cleanup.is_ok(),
            "Quit's event handler blocked waiting for cleanup"
        );
        returned_before_cleanup.unwrap().unwrap();
        assert!(matches!(
            exit_before_cleanup,
            Err(mpsc::TryRecvError::Empty)
        ));
        assert_eq!(exit_code, 37);
        assert_eq!(
            *events.lock().unwrap(),
            ["prevent", "cleanup-started", "cleanup-finished", "exit"]
        );
        request_quit_with(
            state,
            Some(37),
            || panic!("completed Quit must allow its final exit request"),
            || panic!("final exit must not repeat cleanup"),
            QuitDiagnostics {
                sink: |_: Vec<String>| panic!("final exit must not repeat diagnostics"),
                failed: |_: String| panic!("final exit must not fail diagnostics"),
            },
            |_| panic!("final exit must not request another exit"),
            |_| panic!("final exit must not launch another worker"),
        )
        .unwrap();
    }

    #[test]
    fn responsive_quit_coalesces_duplicates_and_preserves_the_first_exit_code() {
        use std::sync::Arc;
        let state = Arc::new(QuitState::default());
        let work = std::cell::RefCell::new(None);
        let prevented = std::cell::Cell::new(0);
        let (exiting, exited) = std::sync::mpsc::channel();
        request_quit_with(
            state.clone(),
            Some(23),
            || prevented.set(prevented.get() + 1),
            Vec::new,
            QuitDiagnostics {
                sink: |_: Vec<String>| panic!("no cleanup failure"),
                failed: |_: String| panic!("successful cleanup must not fail diagnostics"),
            },
            move |code| exiting.send(code).unwrap(),
            |task| {
                *work.borrow_mut() = Some(task);
                Ok(())
            },
        )
        .unwrap();
        request_quit_with(
            state.clone(),
            Some(0),
            || prevented.set(prevented.get() + 1),
            || panic!("duplicate Quit must not run cleanup"),
            QuitDiagnostics {
                sink: |_: Vec<String>| panic!("duplicate Quit must not report"),
                failed: |_: String| panic!("duplicate Quit must not fail diagnostics"),
            },
            |_| panic!("duplicate Quit must not replace the saved exit code"),
            |_| panic!("duplicate Quit must not launch another worker"),
        )
        .unwrap();
        assert_eq!(prevented.get(), 2);
        assert!(matches!(
            exited.try_recv(),
            Err(std::sync::mpsc::TryRecvError::Empty)
        ));
        work.into_inner().expect("one cleanup worker")();
        assert_eq!(exited.recv().unwrap(), 23);
        request_quit_with(
            state,
            None,
            || prevented.set(prevented.get() + 1),
            || panic!("a late Quit must not repeat cleanup"),
            QuitDiagnostics {
                sink: |_: Vec<String>| panic!("a late Quit must not report"),
                failed: |_: String| panic!("a late Quit must not fail diagnostics"),
            },
            |_| panic!("a late Quit must not replace the saved exit code"),
            |_| panic!("a late Quit must not launch another worker"),
        )
        .unwrap();
        assert_eq!(prevented.get(), 3);
    }

    #[test]
    fn responsive_quit_reports_cleanup_failures_before_requesting_exit() {
        use std::sync::Arc;
        let state = Arc::new(QuitState::default());
        let events = Arc::new(Mutex::new(Vec::new()));
        let diagnostics = events.clone();
        let exiting = events.clone();
        let work = std::cell::RefCell::new(None);
        request_quit_with(
            state,
            None,
            || {},
            || {
                vec![
                    "host cleanup refused".into(),
                    "Compose down failed: synthetic".into(),
                ]
            },
            QuitDiagnostics {
                sink: move |lines: Vec<String>| {
                    diagnostics.lock().unwrap().extend(lines);
                    Ok(())
                },
                failed: |_: String| panic!("diagnostics should be recorded"),
            },
            move |code| exiting.lock().unwrap().push(format!("exit:{code}")),
            |task| {
                *work.borrow_mut() = Some(task);
                Ok(())
            },
        )
        .unwrap();
        assert!(
            events.lock().unwrap().is_empty(),
            "cleanup ran on the requesting thread"
        );
        work.into_inner().expect("cleanup worker")();
        assert_eq!(
            *events.lock().unwrap(),
            [
                "[exit] cleanup failed: host cleanup refused",
                "[exit] cleanup failed: Compose down failed: synthetic",
                "exit:0"
            ]
        );
    }

    #[test]
    fn responsive_quit_launch_failure_preserves_the_app_and_allows_retry() {
        use std::sync::Arc;
        let state = Arc::new(QuitState::default());
        let prevented = std::cell::Cell::new(0);
        let result = request_quit_with(
            state.clone(),
            Some(7),
            || prevented.set(prevented.get() + 1),
            || panic!("failed launch must not run cleanup"),
            QuitDiagnostics {
                sink: |_: Vec<String>| panic!("failed launch must not report cleanup errors"),
                failed: |_: String| panic!("failed launch must not fail diagnostics"),
            },
            |_| panic!("failed launch must not exit"),
            |_| Err(std::io::Error::other("synthetic worker launch failure")),
        );
        assert_eq!(
            result.unwrap_err().to_string(),
            "synthetic worker launch failure"
        );
        assert_eq!(prevented.get(), 1);
        let work = std::cell::RefCell::new(None);
        let (exiting, exited) = std::sync::mpsc::channel();
        request_quit_with(
            state,
            Some(9),
            || prevented.set(prevented.get() + 1),
            Vec::new,
            QuitDiagnostics {
                sink: |_: Vec<String>| panic!("retry cleanup succeeded"),
                failed: |_: String| panic!("retry cleanup must not fail diagnostics"),
            },
            move |code| exiting.send(code).unwrap(),
            |task| {
                *work.borrow_mut() = Some(task);
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(prevented.get(), 2);
        assert!(matches!(
            exited.try_recv(),
            Err(std::sync::mpsc::TryRecvError::Empty)
        ));
        work.into_inner().expect("retry launches a worker")();
        assert_eq!(exited.recv().unwrap(), 9);
    }

    #[test]
    fn quit_cleanup_notice_is_known_safe_bounded_and_consumed_once() {
        let root = temp_root("openbot-quit-cleanup-notice");
        let lines = vec![
            "[exit] cleanup failed: Compose down failed: /Users/alice/OpenBot/docker-compose.yml refused token=secret".to_string(),
            "[exit] cleanup failed: C:\\Users\\alice\\OpenBot\\owned.exe OAuth password".to_string(),
        ];

        write_quit_cleanup_notice(&root, &lines).unwrap();
        let first = read_quit_cleanup_notice(&root)
            .unwrap()
            .expect("notice should be present");
        let detail = first.detail.unwrap();
        assert_eq!(first.said, "ArkAgent had trouble shutting down last time.");
        assert!(detail.contains("containers stopped"), "{detail}");
        assert!(detail.contains("app processes stopped"), "{detail}");
        assert!(!detail.contains("Compose down failed"), "{detail}");
        assert!(!detail.contains("/Users/alice"), "{detail}");
        assert!(!detail.contains("C:\\Users\\alice"), "{detail}");
        assert!(!detail.contains("token=secret"), "{detail}");
        assert!(!detail.contains("OAuth"), "{detail}");
        assert!(read_quit_cleanup_notice(&root).unwrap().is_none());
    }

    #[test]
    fn diagnostic_sink_failure_keeps_quit_from_completing_exit() {
        use std::sync::Arc;
        let state = Arc::new(QuitState::default());
        let work = std::cell::RefCell::new(None);
        let failures = Arc::new(Mutex::new(Vec::new()));
        let captured = failures.clone();
        let exited = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let first_exit = exited.clone();
        request_quit_with(
            state.clone(),
            None,
            || {},
            || vec!["raw cleanup failure".into()],
            QuitDiagnostics {
                sink: |_: Vec<String>| Err("notice file is unavailable".into()),
                failed: move |error: String| captured.lock().unwrap().push(error),
            },
            move |_| {
                first_exit.store(true, std::sync::atomic::Ordering::SeqCst);
            },
            |task| {
                *work.borrow_mut() = Some(task);
                Ok(())
            },
        )
        .unwrap();

        work.into_inner().expect("cleanup worker")();
        assert!(
            !exited.load(std::sync::atomic::Ordering::SeqCst),
            "Quit exited after losing its notice sink"
        );
        let reported = failures.lock().unwrap().join("\n");
        assert!(
            reported.contains("notice file is unavailable"),
            "{reported}"
        );
        assert!(
            reported.contains("[exit] cleanup failed: raw cleanup failure"),
            "{reported}"
        );
        let second_exit = exited.clone();
        request_quit_with(
            state,
            None,
            || {},
            Vec::new,
            QuitDiagnostics {
                sink: |_: Vec<String>| Ok(()),
                failed: |_: String| panic!("diagnostics now succeed"),
            },
            move |_| {
                second_exit.store(true, std::sync::atomic::Ordering::SeqCst);
            },
            |task| {
                task();
                Ok(())
            },
        )
        .unwrap();
        assert!(
            exited.load(std::sync::atomic::Ordering::SeqCst),
            "Quit did not retry after diagnostic failure"
        );
    }

    #[test]
    fn ask_transport_regressions_do_not_load_from_the_vault() {
        let source = include_str!("main.rs");
        let test = source
            .split("\n    fn ask_the_bot_uses_native_mastra_for_a_picked_mastra_harness()")
            .nth(1)
            .expect("ID12 regression")
            .split("struct TestRequest")
            .next()
            .expect("ID12 regression body");

        assert!(
            !test.contains("ask_the_bot("),
            "ID12 must test dispatch with resolved settings instead of loading vault-backed settings"
        );
    }

    #[test]
    fn runtime_connection_recovery_retains_installation_and_rejects_stale_run_notifications() {
        let root = temp_root("runtime-connection-recovery");
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(root.clone());
        remember_selected_root(&shell, &root);
        *shell.setup_url.lock().unwrap() = Some("http://tauri.localhost/recovery".into());
        shell
            .generation
            .store(7, std::sync::atomic::Ordering::SeqCst);
        let app = tauri::test::mock_builder()
            .manage(shell)
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        window
            .navigate("http://127.0.0.1:3010/channel/existing".parse().unwrap())
            .unwrap();
        let connection = openbot_desktop_lib::problem::Connection::Model;
        assert!(!publish_connection_failure(app.handle(), &root, 6, connection.clone()).unwrap());
        assert!(!publish_connection_failure(
            app.handle(),
            &root.join("another"),
            7,
            connection.clone()
        )
        .unwrap());
        assert_eq!(window.url().unwrap().path(), "/channel/existing");
        assert!(publish_connection_failure(app.handle(), &root, 7, connection).unwrap());
        let shell = app.state::<Shell>();
        assert_eq!(shell.root.lock().unwrap().as_ref(), Some(&root));
        assert_eq!(shell.selected_root.lock().unwrap().as_ref(), Some(&root));
        assert!(recovery_required(&shell, &root));
        assert_eq!(
            window.url().unwrap().as_str(),
            "http://tauri.localhost/recovery"
        );
        assert_eq!(
            last_failure(app.handle().clone()).unwrap().connection,
            Some(openbot_desktop_lib::problem::Connection::Model)
        );
        assert!(publish_connection_failure(
            app.handle(),
            &root,
            7,
            openbot_desktop_lib::problem::Connection::Model
        )
        .unwrap());
        assert!(
            last_failure(app.handle().clone()).is_none(),
            "one refresh per run; a second signal cannot replace the pending screen"
        );
    }

    #[test]
    fn stop_retains_completed_installation_and_disables_only_automatic_start() {
        let root = temp_root("stopped-completed-installation");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(preparation::FILE), "{}").unwrap();
        preparation::record_launch(
            &root,
            Some(&harness::HarnessChoice {
                id: "mastra".into(),
                agent_url: None,
            }),
        )
        .unwrap();
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        app.state::<Shell>()
            .stopped_in_session
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let configured = serde_json::to_value(already_configured(
            app.handle().clone(),
            root.to_string_lossy().into_owned(),
        ))
        .unwrap();
        std::fs::remove_dir_all(root).unwrap();
        assert_eq!(configured["launch"]["harness"]["id"], "mastra");
        assert_eq!(configured["autoStart"], false);
    }

    #[test]
    fn public_already_configured_reads_only_passive_files() {
        let root = temp_root("public-passive-boundary");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join(".env"),
            "OPENAI_BASE_URL=https://synthetic.example\n",
        )
        .unwrap();
        for metadata in [
            None,
            Some("malformed"),
            Some(r#"{"version":9,"categories":["intelligence"],"model":null}"#),
            Some(
                r#"{"version":1,"categories":["intelligence","claude-plan"],"model":"claude-plan"}"#,
            ),
        ] {
            if let Some(metadata) = metadata {
                std::fs::write(root.join(openbot_desktop_lib::saved_intent::FILE), metadata)
                    .unwrap();
            }
            for legacy in ["", "INTELLIGENCE_API_KEY=synthetic-cpk\nOPENAI_API_KEY=synthetic-openai\nANTHROPIC_API_KEY=synthetic-anthropic\nCLAUDE_CODE_OAUTH_TOKEN=synthetic-claude\n"] {
                std::fs::write(root.join(".env"), format!("OPENAI_BASE_URL=https://synthetic.example\n{legacy}")).unwrap();
                let configured = already_configured_for_root(root.to_string_lossy().into_owned());
                assert_eq!(configured.values["OPENAI_BASE_URL"], "https://synthetic.example");
                // Retained in the file by an earlier version, and not offered back: nothing asks for it.
                assert!(!configured.values.contains_key("INTELLIGENCE_API_KEY"));
                assert!(!configured.values.contains_key("CLAUDE_CODE_OAUTH_TOKEN"));
            }
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn launch_never_downloads_missing_images() {
        if test_support::isolated_process("tests::launch_never_downloads_missing_images") {
            return;
        }
        let _path = SerializedPath::set_only_with("docker", "installation-boundary");
        let root = temp_root("launch-without-installation");
        std::fs::create_dir_all(&root).unwrap();
        let address = engine::Address::new(engine::Engine::Docker, None);
        let secrets = stack::Secrets::new();
        let up = stack::up(&address, &root, false, stack::BundledBots::none(), &secrets);
        let migrate = stack::migrate(&address, &root, &secrets);
        std::fs::remove_dir_all(root).unwrap();
        assert!(up.is_ok(), "{up:?}");
        assert!(migrate.is_ok(), "{migrate:?}");
    }

    #[test]
    fn deployment_ready_preserves_the_installed_release() {
        // Newer than this app, which is the one case an installed release is never replaced in: an
        // older app does not take a deployment back, because its database has already moved on.
        let root = temp_root("deployment-ready-pinned");
        write_installed_deployment(&root);
        deployment::record(&root, "v99.0.7").unwrap();
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();

        tauri::async_runtime::block_on(deployment_ready(app.handle(), &root)).unwrap();

        assert_eq!(deployment::installed(&root).unwrap().version, "v99.0.7");
        assert_eq!(
            std::fs::read_to_string(root.join("docker-compose.yml")).unwrap(),
            "services: {}\n"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn command_roots_trim_paste_padding_and_preserve_interior_spaces() {
        let root = temp_root("openbot-command-root My Files");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("settings-marker"), "this deployment").unwrap();
        for typed in [
            root.display().to_string(),
            format!(" \n{}\t ", root.display()),
        ] {
            let work_root = stack::root_from(&typed);
            assert_eq!(
                std::fs::read_to_string(work_root.join("settings-marker")).unwrap(),
                "this deployment"
            );
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn credential_restore_commands_are_not_registered() {
        let source = include_str!("main.rs");
        let handlers = source
            .split("tauri::generate_handler![")
            .nth(1)
            .expect("handler list exists")
            .split("])")
            .next()
            .expect("handler list closes");
        for command in [
            ["reco", "ver", "_credential"].concat(),
            ["cancel", "_credential", "_reco", "very"].concat(),
        ] {
            assert!(
                !handlers.contains(&command),
                "{command} is still registered"
            );
        }
    }

    #[test]
    fn already_configured_trims_pasted_root_and_preserves_interior_spaces() {
        let root = temp_root("openbot-pasted-root My Files");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join(".env"),
            "OPENAI_BASE_URL=https://trim.example.test\n",
        )
        .unwrap();
        let typed = format!(" \n{}\t ", root.display());
        let configured = already_configured_for_root(typed);
        let normal = already_configured_for_root(root.to_string_lossy().into_owned());
        assert_eq!(configured.values, normal.values);
        assert_eq!(
            configured.values.get("OPENAI_BASE_URL"),
            Some(&"https://trim.example.test".to_string())
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn already_configured_returns_file_values_and_saved_indicators() {
        let root = temp_root("openbot-already-configured");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join(".env"),
            "OPENAI_API_KEY=file-openai\nOPENAI_BASE_URL=https://models.example/v1\n",
        )
        .unwrap();

        let configured = already_configured_for_root(root.to_string_lossy().into_owned());

        assert_eq!(
            configured.values.get("OPENAI_API_KEY"),
            Some(&"file-openai".to_string())
        );
        assert_eq!(configured.saved.model_api_keys.openai, Some(true));
        assert_eq!(configured.saved.model_sessions.google, None);
        assert_eq!(configured.saved.model_sessions.xai, None);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn already_configured_never_returns_or_reports_a_legacy_claude_plan_token() {
        let root = temp_root("openbot-already-configured-anthropic-session");
        std::fs::create_dir_all(&root).unwrap();

        std::fs::write(
            root.join(".env"),
            "CLAUDE_CODE_OAUTH_TOKEN=synthetic-legacy-plan\n",
        )
        .unwrap();
        let configured = already_configured_for_root(root.to_string_lossy().into_owned());

        assert!(!configured.values.contains_key("CLAUDE_CODE_OAUTH_TOKEN"));
        assert!(!serde_json::to_string(&configured)
            .unwrap()
            .contains("synthetic-legacy-plan"));
        assert_eq!(configured.saved.model, None);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn second_instance_restore_runs_blocking_probe_outside_the_async_listener() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0_u8; 512];
            let _ = stream.read(&mut request).unwrap();
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
        });
        let (sent, received) = std::sync::mpsc::channel();

        let scheduled = tauri::async_runtime::block_on(async move {
            tauri::async_runtime::spawn(async move {
                schedule_second_instance_restore(port, move |port| {
                    sent.send(stack::app_url(port).is_some()).unwrap();
                })
                .unwrap()
                .join()
                .unwrap();
            })
            .await
        });

        assert!(
            scheduled.is_ok(),
            "the async single-instance listener must not panic while scheduling restore"
        );
        assert!(received.recv().unwrap());
        server.join().unwrap();
    }

    #[test]
    fn passive_metadata_and_legacy_hints_are_root_and_provider_scoped() {
        let root = temp_root("public-intent-cases");
        std::fs::create_dir_all(&root).unwrap();
        for input in [
            None,
            Some("bad json"),
            Some(r#"{"version":42,"categories":["intelligence"],"model":null}"#),
        ] {
            if let Some(input) = input {
                std::fs::write(root.join(openbot_desktop_lib::saved_intent::FILE), input).unwrap();
            }
            let unknown = already_configured_for_root(root.to_string_lossy().into_owned());
            assert_eq!(unknown.saved.model_sessions.google, None);
        }
        std::fs::write(
            root.join(openbot_desktop_lib::saved_intent::FILE),
            r#"{"version":1,"categories":["intelligence","claude-plan"],"model":"claude-plan"}"#,
        )
        .unwrap();
        let recorded = already_configured_for_root(root.to_string_lossy().into_owned());
        // A plan an older version recorded is not offered again.
        assert_eq!(recorded.saved.model, None);
        assert_eq!(recorded.saved.model_api_keys.anthropic, None);
        assert!(recorded.values.is_empty());
        let fresh = already_configured_for_root(
            temp_root("different-public-root")
                .to_string_lossy()
                .into_owned(),
        );
        assert_eq!(fresh.saved.model_sessions.google, None);
        std::fs::write(
            root.join(".env"),
            "ANTHROPIC_API_KEY=synthetic-legacy-anthropic\n",
        )
        .unwrap();
        let legacy = already_configured_for_root(root.to_string_lossy().into_owned());
        assert_eq!(legacy.saved.model_api_keys.anthropic, Some(true));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn saved_selection_refusal_never_falls_back_to_a_different_provider_or_billing_mode() {
        let root = temp_root("explicit-saved-refusal");
        for (provider, login, expected) in [
            ("openai", "api-key", "OPENAI_API_KEY"),
            ("anthropic", "api-key", "ANTHROPIC_API_KEY"),
        ] {
            for denied in [false, true] {
                let mut calls = Vec::new();
                let choice = ChosenModel {
                    provider: provider.into(),
                    login: login.into(),
                    api_key: Some("synthetic-unselected-billable-key".into()),
                    base_url: None,
                    container_base_url: None,
                    model: None,
                    saved: Some(true),
                };
                let result = start_stack_credential_with(&root, choice, |_, key| {
                    calls.push(key.to_string());
                    if denied {
                        Err(Problem::plain("synthetic access denied"))
                    } else {
                        Ok(String::new())
                    }
                });
                let problem = result.expect_err("selected credential is unavailable");
                assert!(!problem.said.is_empty());
                assert_eq!(
                    problem.connection,
                    Some(openbot_desktop_lib::problem::Connection::Model)
                );
                if denied {
                    assert_eq!(problem.said, "synthetic access denied");
                }
                assert_eq!(calls, [expected]);
            }
        }
        // A chat-plan sign-in is not a way in. It is refused by name, and no resolver is asked for
        // anything, so a window that still offers one cannot make this side spend a stored key.
        for provider in ["openai", "anthropic"] {
            let choice = ChosenModel {
                provider: provider.into(),
                login: "plan".into(),
                api_key: Some("synthetic-unselected-key".into()),
                base_url: None,
                container_base_url: None,
                model: None,
                saved: Some(true),
            };
            let problem = start_stack_credential_with(&root, choice, |_, _| {
                panic!("a plan must not resolve any stored key")
            })
            .expect_err("a chat plan is not accepted");
            assert!(problem.said.contains("cannot be connected by plan"));
        }
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn oauth_start_reads_private_session_without_contacting_unstarted_proxy() {
        let root = temp_root("oauth-start");
        std::fs::create_dir_all(root.join(".openbot")).unwrap();
        for provider in ["google", "xai"] {
            let path = root.join(openbot_desktop_lib::provider_oauth::FILE);
            let record = serde_json::json!({"version":1,"sessionId":"synthetic-session","provider":provider,"clientId":"synthetic-client","accessToken":"synthetic-access","refreshToken":"synthetic-refresh","expiresAt":1,"scope":"synthetic","proxyToken":"synthetic-proxy"});
            std::fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
            let choice = ChosenModel {
                provider: provider.into(),
                login: "oauth".into(),
                api_key: None,
                base_url: None,
                container_base_url: None,
                model: Some("chosen-model".into()),
                saved: Some(true),
            };
            let credential = start_stack_credential_with(&root, choice, |_, _| {
                panic!("OAuth must not resolve an API key")
            })
            .unwrap();
            assert_eq!(
                credential,
                openbot_env::ModelCredential::ProviderOAuth {
                    provider: provider.into(),
                    path: path.to_string_lossy().into_owned(),
                    proxy_token: "synthetic-proxy".into(),
                    model: "chosen-model".into()
                }
            );
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn start_and_ask_resolve_saved_secrets_from_the_selected_root() {
        let root_a = temp_root("selected-saved-root-a");
        let root_b = temp_root("selected-saved-root-b");
        for (root, label) in [(&root_a, "a"), (&root_b, "b")] {
            std::fs::create_dir_all(root).unwrap();
            std::fs::write(
                root.join(".env"),
                format!("MANAGED_AGENT_AG_UI_URL=https://agent-{label}.example\n"),
            )
            .unwrap();
            openbot_desktop_lib::vault::remember(
                root,
                "OPENAI_API_KEY",
                &format!("openai-{label}"),
            )
            .unwrap();
            openbot_desktop_lib::vault::remember(
                root,
                "MANAGED_AGENT_TOKEN",
                &format!("agent-{label}"),
            )
            .unwrap();
        }

        let credential = start_stack_credential_with(
            &root_b,
            ChosenModel {
                provider: "openai".into(),
                login: "api-key".into(),
                api_key: None,
                base_url: None,
                container_base_url: None,
                model: None,
                saved: Some(true),
            },
            saved_secret,
        )
        .unwrap();
        assert_eq!(
            credential,
            openbot_env::ModelCredential::OpenAi {
                api_key: "openai-b".into()
            }
        );

        let settings = ask_saved_settings(&root_b).unwrap();
        assert_eq!(
            settings.get("MANAGED_AGENT_AG_UI_URL").map(String::as_str),
            Some("https://agent-b.example")
        );
        assert_eq!(
            settings.get("MANAGED_AGENT_TOKEN").map(String::as_str),
            Some("agent-b")
        );

        std::fs::remove_dir_all(root_a).unwrap();
        std::fs::remove_dir_all(root_b).unwrap();
    }

    #[test]
    fn saved_api_key_start_reports_unreadable_env_before_store_resolution() {
        let root = temp_root("start-unreadable-env");
        std::fs::create_dir_all(root.join(".env")).unwrap();

        let problem = start_stack_credential(
            &root,
            ChosenModel {
                provider: "openai".into(),
                login: "api-key".into(),
                api_key: None,
                base_url: None,
                container_base_url: None,
                model: None,
                saved: Some(true),
            },
        )
        .expect_err("unreadable .env must stop saved-key resolution");

        assert_eq!(problem.said, "ArkAgent could not read its settings.");
        assert!(
            problem
                .detail
                .as_deref()
                .is_some_and(|detail| detail.contains(root.join(".env").to_string_lossy().as_ref())),
            "{problem:?}"
        );
        assert!(root.join(".env").is_dir());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ask_reports_unreadable_env_before_store_resolution_or_http() {
        let root = temp_root("ask-unreadable-env");
        std::fs::create_dir_all(root.join(".env")).unwrap();

        let problem =
            tauri::async_runtime::block_on(ask_the_bot_inner(root.clone(), "hello".into()))
                .expect_err("unreadable .env must stop Ask before transport");

        assert_eq!(problem.said, "ArkAgent could not read its settings.");
        assert!(
            problem
                .detail
                .as_deref()
                .is_some_and(|detail| detail.contains(root.join(".env").to_string_lossy().as_ref())),
            "{problem:?}"
        );
        assert!(root.join(".env").is_dir());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn existing_installation_rejects_unusable_original_encryption_keys() {
        for marker in ["database", "model"] {
            let root = temp_root(&format!("unusable-existing-encryption-key-{marker}"));
            std::fs::create_dir_all(&root).unwrap();
            if marker == "database" {
                std::fs::write(
                    root.join(".env"),
                    "DATABASE_URL=postgres://synthetic-local\n",
                )
                .unwrap();
            } else {
                std::fs::write(
                    root.join(openbot_desktop_lib::saved_intent::FILE),
                    r#"{"version":1,"categories":[],"model":"open-ai-api-key"}"#,
                )
                .unwrap();
                assert!(openbot_desktop_lib::saved_intent::SavedIntent::read(&root)
                    .model
                    .is_some());
            }
            for original in [
                None,
                Some(""),
                Some("   "),
                Some("not-base64"),
                Some("c2hvcnQ="),
                Some("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="),
            ] {
                let secrets = original
                    .map(|value| {
                        std::collections::BTreeMap::from([(
                            "KEY_ENCRYPTION_KEY".into(),
                            value.into(),
                        )])
                    })
                    .unwrap_or_default();
                assert!(
                    require_existing_encryption_key(&root, &secrets, || {
                        panic!("configured roots already require their original key")
                    })
                    .is_err(),
                    "{marker}: {original:?}"
                );
            }
            std::fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn configured_root_without_original_key_is_rejected_but_fresh_root_is_allowed() {
        let root = temp_root("valid-existing-encryption-key");
        std::fs::create_dir_all(&root).unwrap();
        assert!(
            require_existing_encryption_key(&root, &std::collections::BTreeMap::new(), || Ok(
                false
            ))
            .is_ok()
        );
        assert!(
            require_existing_encryption_key(&root, &std::collections::BTreeMap::new(), || Ok(true))
                .is_err()
        );
        let unavailable = Problem::plain("selected engine unavailable");
        assert_eq!(
            require_existing_encryption_key(&root, &std::collections::BTreeMap::new(), || Err(
                unavailable.clone()
            )),
            Err(unavailable)
        );
        std::fs::write(
            root.join(".env"),
            "DATABASE_URL=postgres://synthetic-local\n",
        )
        .unwrap();
        let original = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
        let secrets =
            std::collections::BTreeMap::from([("KEY_ENCRYPTION_KEY".into(), original.into())]);
        assert!(require_existing_encryption_key(&root, &secrets, || {
            panic!("normal resume with the original key needs no volume probe")
        })
        .is_ok());
        assert_eq!(secrets["KEY_ENCRYPTION_KEY"], original);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn quit_waits_for_the_engine_machine_and_shows_what_it_waits_for() {
        use tauri::Listener;
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let (told, tells) = std::sync::mpsc::channel();
        app.listen("setup:progress", move |event| {
            told.send(event.payload().to_string()).unwrap();
        });
        let work = acquire::MachineWork::default();
        let step = work.begin().unwrap();
        let (finished, finishes) = std::sync::mpsc::channel();
        let handle = app.handle().clone();
        std::thread::scope(|scope| {
            let work = &work;
            scope.spawn(move || {
                finish_machine_step(&handle, work);
                finished.send(()).unwrap();
            });
            let said: serde_json::Value = serde_json::from_str(
                &tells
                    .recv_timeout(std::time::Duration::from_secs(5))
                    .unwrap(),
            )
            .unwrap();
            assert_eq!(said["step"], "quit");
            assert_eq!(said["running"], true);
            let early = finishes.recv_timeout(std::time::Duration::from_millis(100));
            drop(step);
            assert!(early.is_err(), "it did not wait");
            finishes
                .recv_timeout(std::time::Duration::from_secs(5))
                .unwrap();
        });
        assert!(work.begin().is_none(), "nothing new begins while closing");
        // With nothing under way there is nothing to say and nothing to wait for.
        finish_machine_step(app.handle(), &work);
        assert!(tells.try_recv().is_err());
    }

    #[test]
    fn an_unfinished_machine_is_cleared_only_when_set_up_met_it_and_the_person_said_yes() {
        let shell = Shell::default();
        let never = || -> Result<Option<PathBuf>, Problem> { panic!("nobody agreed to this") };
        let offer = |found| *shell.leftover_machine.lock().unwrap() = found;
        offer(Some(LeftoverMachine::Found));
        assert!(repair_leftover_machine_with(&shell, false, false, never).is_err());
        offer(None);
        assert!(repair_leftover_machine_with(&shell, true, false, never).is_err());
        offer(Some(LeftoverMachine::Found));
        *shell.root.lock().unwrap() = Some("running".into());
        assert!(repair_leftover_machine_with(&shell, true, false, never).is_err());
        *shell.root.lock().unwrap() = None;

        // One that did not work is still there to be cleared.
        assert!(
            repair_leftover_machine_with(&shell, true, false, || Err("in use".into())).is_err()
        );
        let done =
            repair_leftover_machine_with(&shell, true, false, || Ok(Some("kept.tar".into())))
                .unwrap();
        assert_eq!(
            serde_json::to_value(done).unwrap(),
            serde_json::json!({ "copy": "kept.tar" })
        );
        assert!(repair_leftover_machine_with(&shell, true, false, never).is_err());
    }

    #[test]
    fn deleting_without_a_copy_is_only_for_one_whose_copy_was_tried_and_failed() {
        let shell = Shell::default();
        *shell.leftover_machine.lock().unwrap() = Some(LeftoverMachine::Found);
        let never = || -> Result<Option<PathBuf>, Problem> { panic!("a copy was never tried") };
        assert!(repair_leftover_machine_with(&shell, true, true, never).is_err());
        // Some other failure is not a copy that was tried.
        assert!(
            repair_leftover_machine_with(&shell, true, false, || Err("in use".into())).is_err()
        );
        assert!(repair_leftover_machine_with(&shell, true, true, never).is_err());

        let failed = || {
            let mut problem = Problem::plain("no room");
            problem.leftover_machine = Some(LeftoverMachine::CopyFailed);
            Err(problem)
        };
        assert!(repair_leftover_machine_with(&shell, true, false, failed).is_err());
        assert_eq!(
            repair_leftover_machine_with(&shell, true, true, || Ok(None)).unwrap(),
            RepairedMachine { copy: None }
        );
        assert!(repair_leftover_machine_with(&shell, true, true, never).is_err());
    }

    #[test]
    fn leftover_database_recovery_is_offered_only_for_a_proven_fresh_root() {
        let root = temp_root("leftover-database-offer");
        std::fs::create_dir_all(&root).unwrap();
        let error = require_existing_encryption_key_with_recovery(
            &root,
            &stack::Secrets::new(),
            || Ok(true),
            || Ok(Some("openbot_postgres-data".into())),
        )
        .unwrap_err();
        assert_eq!(
            serde_json::to_value(error).unwrap()["database_reset"],
            "openbot_postgres-data"
        );
        for (file, content) in [
            (".env", "DATABASE_URL=postgres://fixture\n"),
            (
                openbot_desktop_lib::saved_intent::FILE,
                r#"{"version":1,"categories":[],"model":"open-ai-api-key"}"#,
            ),
            (
                openbot_desktop_lib::saved_intent::FILE,
                "invalid-settings-secret",
            ),
            (
                openbot_desktop_lib::saved_intent::FILE,
                r#"{"version":99,"categories":[],"model":null}"#,
            ),
        ] {
            std::fs::write(root.join(file), content).unwrap();
            let error = require_existing_encryption_key_with_recovery(
                &root,
                &stack::Secrets::new(),
                || Ok(true),
                || panic!("unknown or configured roots must not offer deletion"),
            )
            .unwrap_err();
            assert!(serde_json::to_value(error)
                .unwrap()
                .get("database_reset")
                .is_none());
            std::fs::remove_file(root.join(file)).unwrap();
        }
        let secrets = stack::Secrets::from([(
            "KEY_ENCRYPTION_KEY".into(),
            "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=".into(),
        )]);
        assert!(require_existing_encryption_key_with_recovery(
            &root,
            &secrets,
            || panic!("original key needs no probe"),
            || panic!("original key needs no reset")
        )
        .is_ok());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn leftover_database_reset_rechecks_confirmation_configuration_key_and_ownership() {
        let root = temp_root("leftover-database-command");
        std::fs::create_dir_all(&root).unwrap();
        let shell = Shell::default();
        let offer = || {
            *shell.leftover_database.lock().unwrap() = Some(LeftoverDatabase {
                root: root.clone(),
                volume: "openbot_postgres-data".into(),
                address: engine::Address::new(
                    engine::Engine::Podman,
                    Some("original-machine".into()),
                ),
            });
        };
        offer();
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            "openbot_postgres-data",
            false,
            || panic!("unconfirmed must not access credentials"),
            |_, _| panic!("unconfirmed must not delete")
        )
        .is_err());
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            "openbot_postgres-data",
            true,
            || Ok(stack::Secrets::new()),
            |_, _| Ok(())
        )
        .is_ok());
        offer();
        for (file, content) in [
            (".env", "DATABASE_URL=postgres://fixture\n"),
            (
                openbot_desktop_lib::saved_intent::FILE,
                r#"{"version":1,"categories":[],"model":"open-ai-api-key"}"#,
            ),
            (
                openbot_desktop_lib::saved_intent::FILE,
                "invalid-settings-secret",
            ),
        ] {
            std::fs::write(root.join(file), content).unwrap();
            assert!(reset_leftover_database_with(
                &shell,
                &root,
                "openbot_postgres-data",
                true,
                || Ok(stack::Secrets::new()),
                |_, _| panic!("configured or unknown root must not delete")
            )
            .is_err());
            std::fs::remove_file(root.join(file)).unwrap();
        }
        std::fs::create_dir(root.join(".env")).unwrap();
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            "openbot_postgres-data",
            true,
            || Ok(stack::Secrets::new()),
            |_, _| panic!("unreadable settings must not delete")
        )
        .is_err());
        std::fs::remove_dir(root.join(".env")).unwrap();
        let secrets = stack::Secrets::from([(
            "KEY_ENCRYPTION_KEY".into(),
            "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=".into(),
        )]);
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            "openbot_postgres-data",
            true,
            || Ok(secrets),
            |_, _| panic!("restored key must prevent deletion")
        )
        .is_err());
        *shell.root.lock().unwrap() = Some(root.clone());
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            "openbot_postgres-data",
            true,
            || panic!("owned hosts must refuse before credential access"),
            |_, _| panic!("owned hosts must prevent deletion")
        )
        .is_err());
        *shell.root.lock().unwrap() = None;
        *shell.containers.lock().unwrap() = Some(ContainerDeployment {
            root: root.clone(),
            address: engine::Address::new(engine::Engine::Podman, Some("fixture".into())),
        });
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            "openbot_postgres-data",
            true,
            || panic!("owned containers must refuse"),
            |_, _| panic!("owned containers must prevent deletion")
        )
        .is_err());
        *shell.containers.lock().unwrap() = None;
        let attempt = StartAttempt::begin(&shell).unwrap();
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            "openbot_postgres-data",
            true,
            || panic!("concurrent startup must refuse"),
            |_, _| panic!("concurrent startup must prevent deletion")
        )
        .is_err());
        drop(attempt);
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            "openbot_postgres-data",
            true,
            || Ok(stack::Secrets::new()),
            |_, _| {
                assert!(
                    shell.startup.try_lock().is_err(),
                    "deletion must retain the startup lock"
                );
                assert!(
                    StartAttempt::begin(&shell).is_err(),
                    "startup must remain excluded during deletion"
                );
                Ok(())
            }
        )
        .is_ok());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn leftover_database_reset_keeps_offered_runtime_and_rejects_stale_offers() {
        if crate::test_support::isolated_process(
            "tests::leftover_database_reset_keeps_offered_runtime_and_rejects_stale_offers",
        ) {
            return;
        }
        let root = temp_root("leftover-database-affinity");
        std::fs::create_dir_all(&root).unwrap();
        let shell = Shell::default();
        let original =
            engine::Address::new(engine::Engine::Podman, Some("original-machine".into()));
        let volume = "openbot_postgres-data";
        assert!(reset_leftover_database_with(
            &shell,
            &root,
            volume,
            true,
            || panic!("a missing offer must refuse before reading credentials"),
            |_, _| panic!("a missing offer must not remove anything")
        )
        .is_err());
        *shell.leftover_database.lock().unwrap() = Some(LeftoverDatabase {
            root: root.clone(),
            volume: volume.into(),
            address: original.clone(),
        });
        for (selected_root, selected_volume) in [
            (&root, "other-volume"),
            (&root.join("another-root"), volume),
        ] {
            assert!(reset_leftover_database_with(
                &shell,
                selected_root,
                selected_volume,
                true,
                || panic!("a mismatched offer must refuse before reading credentials"),
                |_, _| panic!("a mismatched offer must not remove anything")
            )
            .is_err());
        }
        // Ambient choices may change while the confirmation is open. Both a new Docker endpoint
        // and a new Podman default remain irrelevant to the already pinned offer.
        std::env::set_var("DOCKER_HOST", "unix:///another-engine.sock");
        std::env::set_var("CONTAINER_CONNECTION", "replacement-machine");
        let unavailable = Problem::plain("the originally offered engine is unavailable");
        assert_eq!(
            reset_leftover_database_with(
                &shell,
                &root,
                volume,
                true,
                || Ok(stack::Secrets::new()),
                |address, _| {
                    assert_eq!(address, &original);
                    Err(unavailable.clone())
                }
            ),
            Err(unavailable)
        );
        reset_leftover_database_with(
            &shell,
            &root,
            volume,
            true,
            || Ok(stack::Secrets::new()),
            |address, _| {
                assert_eq!(address, &original);
                let command = address.command();
                let arguments: Vec<_> = command.get_args().collect();
                assert_eq!(arguments, ["--connection", "original-machine"]);
                Ok(())
            },
        )
        .unwrap();
        assert!(
            shell.leftover_database.lock().unwrap().is_none(),
            "successful reset consumes the offer"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    /// Real engine boundary: all root metadata can disappear while a named volume survives.
    /// Owns one isolated project and empty database; never touches an existing deployment.
    #[test]
    #[ignore = "creates an isolated database volume and starts Postgres on the explicitly selected engine"]
    fn surviving_postgres_volume_blocks_fresh_root_without_key() {
        let root = temp_root("encryption-key-volume-reinstall");
        std::fs::create_dir_all(&root).unwrap();
        let project = format!(
            "openbot-key-reinstall-fixture-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let volume = format!("{project}_postgres-data");
        std::fs::write(
            root.join("docker-compose.yml"),
            format!(
                "name: {project}\nservices:\n  postgres:\n    image: docker.io/pgvector/pgvector:pg17\n    environment:\n      POSTGRES_PASSWORD: isolated-fixture-only\n    volumes:\n      - postgres-data:/var/lib/postgresql/data\n    healthcheck:\n      test: [CMD, pg_isready, -U, postgres]\n      interval: 1s\n      timeout: 5s\n      retries: 45\nvolumes:\n  postgres-data:\n"
            ),
        )
        .unwrap();
        let selected = match std::env::var("OPENBOT_TEST_ENGINE").as_deref() {
            Ok("podman") => engine::Engine::Podman,
            Ok("docker") | Err(_) => engine::Engine::Docker,
            Ok(other) => panic!("unknown explicit test engine: {other}"),
        };
        let address = engine::Address::new(selected, std::env::var("OPENBOT_TEST_CONNECTION").ok())
            .pin()
            .expect("explicit selected test runtime");
        let created = address
            .command()
            .args([
                "volume",
                "create",
                "--label",
                "ai.copilotkit.openbot.fixture=key-reinstall",
                "--label",
                &format!("com.docker.compose.project={project}"),
                "--label",
                "com.docker.compose.volume=postgres-data",
                &volume,
            ])
            .output()
            .expect("create isolated volume");
        assert!(created.status.success(), "fixture volume creation failed");

        // Always clean up this fixture, including when an assertion inside the workflow fails.
        let workflow = std::panic::catch_unwind(|| {
            let secrets = stack::Secrets::new();
            let guarded = require_existing_encryption_key_with_recovery(
                &root,
                &secrets,
                || stack::postgres_volume_exists(&address, &root, &secrets),
                || stack::leftover_database_volume(&address, &root, &secrets),
            )
            .unwrap_err();
            assert_eq!(guarded.database_reset.as_deref(), Some(volume.as_str()));
            let shell = Shell::default();
            *shell.leftover_database.lock().unwrap() = Some(LeftoverDatabase {
                root: root.clone(),
                volume: volume.clone(),
                address: address.clone(),
            });
            assert!(reset_leftover_database_with(
                &shell,
                &root,
                &volume,
                false,
                || Ok(secrets.clone()),
                |address, secrets| stack::reset_leftover_database(address, &root, secrets, &volume)
            )
            .is_err());
            assert!(stack::postgres_volume_exists(&address, &root, &secrets).unwrap());
            assert!(!root.join(".secrets/KEY_ENCRYPTION_KEY.secret").exists());
            assert!(!root.join(".env").exists());
            reset_leftover_database_with(
                &shell,
                &root,
                &volume,
                true,
                || Ok(secrets.clone()),
                |address, secrets| stack::reset_leftover_database(address, &root, secrets, &volume),
            )
            .unwrap();
            require_existing_encryption_key(&root, &secrets, || {
                stack::postgres_volume_exists(&address, &root, &secrets)
            })
            .unwrap();
            let started = address
                .command()
                .current_dir(&root)
                .args([
                    "compose",
                    "up",
                    "--detach",
                    "--wait",
                    "--wait-timeout",
                    "60",
                    "postgres",
                ])
                .output()
                .unwrap();
            assert!(
                started.status.success(),
                "isolated Postgres must start after recovery: {}",
                String::from_utf8_lossy(&started.stderr)
            );
            // A container that is not this project's can mount the volume too. ArkAgent must leave
            // it, and the project's running database, alone.
            let foreign = format!("{project}-foreign");
            let created = address
                .command()
                .current_dir(&root)
                .args([
                    "create",
                    "--name",
                    &foreign,
                    "--volume",
                    &format!("{volume}:/data"),
                    "docker.io/pgvector/pgvector:pg17",
                ])
                .output()
                .unwrap();
            assert!(
                created.status.success(),
                "foreign container must be created: {}",
                String::from_utf8_lossy(&created.stderr)
            );
            assert!(
                stack::reset_leftover_database(&address, &root, &secrets, &volume).is_err(),
                "a container that is not this project's must block the reset"
            );
            let ready = address
                .command()
                .current_dir(&root)
                .args([
                    "compose",
                    "exec",
                    "-T",
                    "postgres",
                    "pg_isready",
                    "-U",
                    "postgres",
                ])
                .output()
                .unwrap();
            assert!(
                ready.status.success(),
                "Postgres must remain ready after the refused attached-volume reset"
            );
            // With nothing foreign left, the project's own running database service goes with
            // the data it served. The engine alone would refuse this volume while it ran.
            let dropped = address
                .command()
                .current_dir(&root)
                .args(["rm", "--force", &foreign])
                .output()
                .unwrap();
            assert!(
                dropped.status.success(),
                "foreign container must be removed"
            );
            stack::reset_leftover_database(&address, &root, &secrets, &volume).unwrap();
            assert!(
                !stack::postgres_volume_exists(&address, &root, &secrets).unwrap(),
                "the volume is deleted"
            );
            let remaining = address
                .command()
                .current_dir(&root)
                .args([
                    "ps",
                    "--all",
                    "--quiet",
                    "--filter",
                    &format!("label=com.docker.compose.project={project}"),
                ])
                .output()
                .unwrap();
            assert!(
                String::from_utf8_lossy(&remaining.stdout).trim().is_empty(),
                "the project's database service is removed with its data"
            );
        });
        // Whatever the workflow reached, remove only this fixture's own leftovers.
        address
            .command()
            .current_dir(&root)
            .args(["rm", "--force", &format!("{project}-foreign")])
            .output()
            .ok();
        let stopped = address
            .command()
            .current_dir(&root)
            .args(["compose", "down"])
            .output()
            .unwrap();
        let removed = address
            .command()
            .args(["volume", "rm", "--force", &volume])
            .output()
            .unwrap();
        std::fs::remove_dir_all(&root).unwrap();
        assert!(
            stopped.status.success(),
            "stop only the isolated fixture project"
        );
        assert!(
            removed.status.success(),
            "remove only the fixture-owned volume"
        );
        if let Err(panic) = workflow {
            std::panic::resume_unwind(panic);
        }
    }

    #[test]
    fn saved_api_key_selection_without_a_saved_key_is_rejected_before_starting_services() {
        for (provider, expected) in [
            (
                "openai",
                "That saved OpenAI API key is no longer available.",
            ),
            (
                "anthropic",
                "That saved Anthropic API key is no longer available.",
            ),
        ] {
            let root = temp_root(&format!("openbot-missing-saved-{provider}"));
            std::fs::create_dir_all(&root).unwrap();
            let mut trace = Vec::new();

            let result = start_stack_credential_with(
                &root,
                ChosenModel {
                    provider: provider.to_string(),
                    login: "api-key".to_string(),
                    api_key: None,
                    base_url: None,
                    container_base_url: None,
                    model: None,
                    saved: Some(true),
                },
                |_, key| {
                    trace.push(format!("saved-secret:{key}"));
                    Ok(String::new())
                },
            );
            if result.is_ok() {
                trace.push("external-start-boundary".to_string());
            }
            let problem = result.expect_err("missing saved key should stop before compose");

            println!(
                "DTA-004 missing provider={provider} error={} trace={trace:?}",
                problem.said
            );
            assert_eq!(problem.said, expected);
            assert_eq!(trace, [format!("saved-secret:{}", saved_api_key(provider))]);
            let _ = std::fs::remove_dir_all(root);
        }
    }

    #[test]
    fn saved_api_key_selection_uses_the_saved_key_when_it_still_exists() {
        for (provider, expected_key) in [
            ("openai", "sk-openai-still-saved"),
            ("anthropic", "sk-ant-still-saved"),
        ] {
            let root = temp_root(&format!("openbot-present-saved-{provider}"));
            std::fs::create_dir_all(&root).unwrap();

            let credential = start_stack_credential_with(
                &root,
                ChosenModel {
                    provider: provider.to_string(),
                    login: "api-key".to_string(),
                    api_key: None,
                    base_url: None,
                    container_base_url: None,
                    model: None,
                    saved: Some(true),
                },
                |_, key| {
                    assert_eq!(key, saved_api_key(provider));
                    Ok(expected_key.to_string())
                },
            )
            .expect("saved key should be accepted");

            match credential {
                openbot_env::ModelCredential::OpenAi { api_key }
                | openbot_env::ModelCredential::Anthropic { api_key } => {
                    assert_eq!(api_key, expected_key);
                    println!(
                        "DTA-004 present provider={provider} saved_key_len={}",
                        api_key.len()
                    );
                }
                other => panic!("unexpected credential: {other:?}"),
            }
            let _ = std::fs::remove_dir_all(root);
        }
    }

    fn saved_api_key(provider: &str) -> &'static str {
        match provider {
            "openai" => "OPENAI_API_KEY",
            "anthropic" => "ANTHROPIC_API_KEY",
            other => panic!("unexpected provider: {other}"),
        }
    }

    fn compatible_choice(base_url: Option<&str>, model: Option<&str>) -> ChosenModel {
        ChosenModel {
            provider: "openai-compatible".into(),
            login: "endpoint".into(),
            api_key: None,
            base_url: base_url.map(String::from),
            container_base_url: None,
            model: model.map(String::from),
            saved: None,
        }
    }

    fn persist_endpoint_fixture(root: &Path, credential: &openbot_env::ModelCredential) {
        let settings = openbot_env::compose(
            &openbot_env::Model {
                credential: credential.clone(),
            },
            &engine::EngineStatus {
                engine: None,
                address: None,
                responding: false,
                engine_socket: None,
                detail: "synthetic".into(),
            },
            &openbot_env::Ports::default(),
            &[],
            None,
            &Default::default(),
        );
        let (public, secrets) = openbot_desktop_lib::vault::split(settings);
        openbot_desktop_lib::saved_intent::persist_configuration(
            root, &public, &secrets, &secrets, credential,
        )
        .unwrap();
    }

    #[test]
    fn saved_compatible_endpoint_roundtrips_public_settings_and_scoped_key() {
        let root = temp_root("compatible-roundtrip");
        std::fs::create_dir_all(&root).unwrap();
        let mut chosen = compatible_choice(Some("https://models.example/v1"), Some("local-model"));
        chosen.api_key = Some("synthetic-endpoint-key".into());
        let credential = chosen.into_credential(&root).unwrap();
        persist_endpoint_fixture(&root, &credential);
        let configured = already_configured_for_root(root.to_string_lossy().into_owned());
        assert_eq!(
            configured.values.get("BOT_MODEL").map(String::as_str),
            Some("local-model")
        );
        assert_eq!(configured.saved.model_api_keys.compatible, Some(true));
        assert_eq!(configured.saved.model_api_keys.openai, None);
        assert!(!serde_json::to_string(&configured)
            .unwrap()
            .contains("synthetic-endpoint-key"));
        let mut reopened = compatible_choice(
            configured.values.get("OPENAI_BASE_URL").map(String::as_str),
            configured.values.get("BOT_MODEL").map(String::as_str),
        );
        reopened.saved = Some(true);
        assert_eq!(reopened.into_credential(&root).unwrap(), credential);

        for url in [
            "https://other.example/v1",
            "https://models.example/v2",
            "https://models.example:8443/v1",
        ] {
            let mut changed = compatible_choice(Some(url), Some("local-model"));
            changed.saved = Some(true);
            assert!(changed
                .into_credential_with(&root, |_, _| panic!(
                    "different endpoint must not read a credential"
                ))
                .is_err());
        }
        let other = root.join("other-root");
        let mut changed_root =
            compatible_choice(Some("https://models.example/v1"), Some("local-model"));
        changed_root.saved = Some(true);
        assert!(changed_root
            .into_credential_with(&other, |_, _| panic!(
                "different root must not read a credential"
            ))
            .is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn stale_endpoint_hint_cannot_relabel_another_endpoints_stored_key() {
        let root = temp_root("compatible-stale-record");
        std::fs::create_dir_all(&root).unwrap();
        let credential = openbot_env::ModelCredential::Compatible {
            base_url: "https://models.example/v1".into(),
            container_base_url: None,
            api_key: "synthetic-old-key".into(),
            model: "model".into(),
        };
        persist_endpoint_fixture(&root, &credential);
        let mut choice = compatible_choice(Some("https://models.example/v1"), Some("model"));
        choice.saved = Some(true);
        let mut reads = 0;
        let error = choice
            .into_credential_with(&root, |_, key| {
                reads += 1;
                assert_eq!(
                    key,
                    openbot_desktop_lib::saved_intent::COMPATIBLE_CREDENTIAL
                );
                Ok(
                    r#"{"base_url":"https://other.example/v1","api_key":"synthetic-other-key"}"#
                        .into(),
                )
            })
            .unwrap_err();
        assert_eq!(reads, 1);
        assert!(!error.said.contains("synthetic-other-key"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn compatible_endpoint_accepts_trimmed_container_url_and_rejects_invalid_one() {
        let mut choice =
            compatible_choice(Some(" http://127.0.0.1:11434/v1 "), Some(" qwen3-vl:2b "));
        choice.container_base_url = Some(" http://ollama:11434/v1 ".into());
        let credential =
            start_stack_credential(Path::new("synthetic-unused-compatible-root"), choice)
                .expect("a valid container endpoint may be stored with the compatible credential");
        let openbot_env::ModelCredential::Compatible {
            base_url,
            container_base_url,
            model,
            ..
        } = credential
        else {
            panic!("the endpoint must retain its compatible credential");
        };
        assert_eq!(base_url, "http://127.0.0.1:11434/v1");
        assert_eq!(
            container_base_url.as_deref(),
            Some("http://ollama:11434/v1")
        );
        assert_eq!(model, "qwen3-vl:2b");

        let mut invalid = compatible_choice(Some("http://127.0.0.1:11434/v1"), Some("qwen3-vl:2b"));
        invalid.container_base_url = Some("ollama:11434/v1".into());
        let problem =
            start_stack_credential(Path::new("synthetic-unused-compatible-root"), invalid)
                .expect_err("a container endpoint URL must be an absolute HTTP(S) URL");
        assert_eq!(
            problem.said,
            "Enter a valid http:// or https:// address for the container model endpoint."
        );
    }

    #[test]
    fn compatible_endpoint_rejects_missing_or_invalid_http_url() {
        for base_url in [
            None,
            Some(""),
            Some(" \t\n "),
            Some("ftp://localhost/v1"),
            Some("file:///tmp/model"),
            Some("httpx://localhost/v1"),
            Some("localhost:11434/v1"),
            Some("http://"),
            Some("https://?query"),
            Some("http://[invalid]/v1"),
        ] {
            let problem = start_stack_credential(
                Path::new("synthetic-unused-compatible-root"),
                compatible_choice(base_url, Some("local-model")),
            )
            .expect_err("a missing or invalid endpoint URL must stop setup");
            assert_eq!(
                problem.said, "Enter a valid http:// or https:// address for your model endpoint.",
                "base_url={base_url:?}"
            );
        }
    }

    #[test]
    fn compatible_endpoint_rejects_missing_or_blank_model() {
        for model in [None, Some(""), Some(" \t\n ")] {
            let problem = start_stack_credential(
                Path::new("synthetic-unused-compatible-root"),
                compatible_choice(Some("http://127.0.0.1:11434/v1"), model),
            )
            .expect_err("a missing model name must stop setup");
            assert_eq!(problem.said, "Enter the model name your endpoint serves.");
        }
    }

    #[test]
    fn compatible_endpoint_accepts_trimmed_http_urls_and_optional_keys() {
        for base_url in [
            "http://127.0.0.1:11434/v1",
            "https://models.example.invalid/v1",
        ] {
            for api_key in [None, Some(" \t "), Some(" synthetic-endpoint-key ")] {
                let mut choice =
                    compatible_choice(Some(&format!(" {base_url} ")), Some(" local-model "));
                choice.api_key = api_key.map(String::from);
                let credential =
                    start_stack_credential(Path::new("synthetic-unused-compatible-root"), choice)
                        .expect("a valid endpoint may run without an API key");
                let openbot_env::ModelCredential::Compatible {
                    base_url: actual_url,
                    api_key: actual_key,
                    model,
                    ..
                } = credential
                else {
                    panic!("the endpoint must retain its compatible credential");
                };
                assert_eq!(actual_url, base_url);
                assert_eq!(model, "local-model");
                assert_eq!(actual_key, api_key.unwrap_or_default().trim());
            }
        }
    }

    /// The NVIDIA tile sends its address, key and model as an endpoint, and they arrive as they are.
    #[test]
    fn the_nvidia_tile_becomes_an_endpoint_with_its_own_key_and_model() {
        let mut choice = compatible_choice(
            Some("https://integrate.api.nvidia.com/v1"),
            Some("nvidia/nemotron-3.5-super-vl-120b-a12b"),
        );
        choice.api_key = Some("synthetic-nvidia-key".into());
        let credential =
            start_stack_credential(Path::new("synthetic-unused-nvidia-root"), choice).unwrap();
        let openbot_env::ModelCredential::Compatible {
            base_url,
            container_base_url,
            api_key,
            model,
        } = credential
        else {
            panic!("NVIDIA is an endpoint");
        };
        assert_eq!(base_url, "https://integrate.api.nvidia.com/v1");
        assert_eq!(container_base_url, None);
        assert_eq!(api_key, "synthetic-nvidia-key");
        assert_eq!(model, "nvidia/nemotron-3.5-super-vl-120b-a12b");
    }

    #[test]
    fn linux_first_install_redetects_native_podman_without_a_virtual_machine() {
        let missing = engine::EngineStatus {
            engine: None,
            address: None,
            responding: false,
            engine_socket: None,
            detail: "No container engine yet.".into(),
        };
        let trace = std::cell::RefCell::new(Vec::new());
        let ready = ready_responding_engine_after_compose_repair(
            missing,
            true,
            || {
                trace.borrow_mut().push("install");
                Ok("Podman and Compose installed".into())
            },
            || {
                trace.borrow_mut().push("detect");
                engine::EngineStatus {
                    engine: Some(engine::Engine::Podman),
                    address: Some(engine::Address::new(engine::Engine::Podman, None)),
                    responding: true,
                    engine_socket: None,
                    detail: "native Podman answers".into(),
                }
            },
            |_| {
                trace.borrow_mut().push("compose");
                true
            },
        )
        .unwrap()
        .expect("Linux must return its newly installed native engine, not request a VM");
        assert_eq!(ready.address.engine, engine::Engine::Podman);
        assert!(ready.address.connection.is_none());
        assert_eq!(*trace.borrow(), ["install", "detect", "compose"]);
    }

    #[test]
    fn linux_failed_native_engine_is_an_error_instead_of_a_request_for_qemu() {
        let stopped = engine::EngineStatus {
            engine: Some(engine::Engine::Podman),
            address: None,
            responding: false,
            engine_socket: None,
            detail: "podman native operation failed".into(),
        };
        let result = ready_responding_engine_after_compose_repair(
            stopped.clone(),
            true,
            || Ok("installed".into()),
            || stopped.clone(),
            |_| panic!("a failed engine cannot run Compose"),
        );
        assert!(
            result.is_err(),
            "Ok(None) would enter the virtual-machine path"
        );
        assert_eq!(
            result.err().unwrap().detail.as_deref(),
            Some("podman native operation failed")
        );
    }

    fn engine_status(responding: bool) -> engine::EngineStatus {
        engine::EngineStatus {
            engine: Some(engine::Engine::Podman),
            address: Some(engine::Address::new(
                engine::Engine::Podman,
                Some("openbot".into()),
            )),
            responding,
            engine_socket: None,
            detail: if responding {
                "podman is answering on openbot.".into()
            } else {
                "podman is installed and nothing is answering.".into()
            },
        }
    }

    fn step(ok: bool, said: &str) -> acquire::StepOutcome {
        acquire::StepOutcome {
            step: acquire::Step::StartMachine,
            ok,
            said: said.into(),
            detail: None,
            leftover_machine: false,
        }
    }

    /// After a restart of the computer the engine's machine is stopped, and nothing else is wrong.
    #[test]
    fn opening_starts_the_machine_that_a_restart_left_stopped() {
        let trace = std::cell::RefCell::new(Vec::new());
        let ready = awake_engine(
            engine_status(false),
            || Ok(true),
            || {
                trace.borrow_mut().push("start");
                step(true, "openbot started.")
            },
            || {
                trace.borrow_mut().push("answers");
                step(true, "answering")
            },
            || {
                trace.borrow_mut().push("look again");
                engine_status(true)
            },
        )
        .expect("a stopped machine is started, not reported");
        assert!(ready.responding);
        assert_eq!(&*trace.borrow(), &["start", "answers", "look again"]);
    }

    #[test]
    fn opening_leaves_an_answering_engine_and_one_that_is_not_ours_alone() {
        let ready = awake_engine(
            engine_status(true),
            || panic!("an answering engine is not looked into"),
            || panic!("nor started"),
            || panic!("nor waited for"),
            || panic!("nor looked for again"),
        )
        .unwrap();
        assert!(ready.responding);
        for exists in [Ok(false), Err("podman is not installed".to_string())] {
            let same = awake_engine(
                engine_status(false),
                || exists,
                || panic!("nothing of ours to start"),
                || panic!("nor to wait for"),
                || panic!("nor to look for"),
            )
            .unwrap();
            assert!(!same.responding, "the reason given today stays");
        }
    }

    #[test]
    fn opening_says_why_the_machine_did_not_start() {
        for (starts, answers) in [(false, true), (true, false)] {
            let said = awake_engine(
                engine_status(false),
                || Ok(true),
                || step(starts, "The machine did not start."),
                || step(answers, "The machine did not answer."),
                || engine_status(false),
            )
            .expect_err("a machine that stays down is a problem")
            .said;
            let expected = if starts { "answer" } else { "start" };
            assert!(said.contains(expected), "{said}");
        }
    }

    #[test]
    fn responding_engine_without_compose_installs_then_redetects_before_returning() {
        let before = engine::EngineStatus {
            engine: Some(engine::Engine::Podman),
            address: Some(engine::Address::new(engine::Engine::Podman, None)),
            responding: true,
            engine_socket: None,
            detail: "podman is answering.".into(),
        };
        let after = engine::EngineStatus {
            engine: Some(engine::Engine::Podman),
            address: Some(engine::Address::new(
                engine::Engine::Podman,
                Some("openbot".into()),
            )),
            responding: true,
            engine_socket: None,
            detail: "podman is answering on openbot.".into(),
        };
        let trace = std::cell::RefCell::new(Vec::new());
        let mut compose_checks = 0;

        let ready = ready_responding_engine_after_compose_repair(
            before,
            false,
            || {
                trace.borrow_mut().push("install-engine".to_string());
                Ok("Compose installed.".into())
            },
            || {
                trace.borrow_mut().push("re-detect".to_string());
                after.clone()
            },
            |_| {
                compose_checks += 1;
                compose_checks > 1
            },
        )
        .expect("missing Compose should be repaired")
        .expect("responding engine should be returned");

        assert_eq!(&*trace.borrow(), &["install-engine", "re-detect"]);
        assert_eq!(ready.installed.as_deref(), Some("Compose installed."));
        assert_eq!(ready.address.connection.as_deref(), Some("openbot"));
    }

    #[test]
    fn disposable_provider_fixture_repairs_missing_compose_at_process_boundary() {
        if crate::test_support::isolated_process(
            "tests::disposable_provider_fixture_repairs_missing_compose_at_process_boundary",
        ) {
            return;
        }
        let path = SerializedPath::set_only_with("podman", "podman");
        let address = engine::Address::new(engine::Engine::Podman, None);
        assert!(address.responds(), "fake podman must answer before repair");
        assert!(
            !address.composes(),
            "fake podman must start without a compose provider"
        );
        let mut installed = false;
        let mut detections = 0;

        let ready = ready_responding_engine_after_compose_repair(
            engine::EngineStatus {
                engine: Some(engine::Engine::Podman),
                address: Some(address.clone()),
                responding: address.responds(),
                engine_socket: None,
                detail: "podman is answering.".into(),
            },
            false,
            || {
                path.write_binary(install::compose_provider_name(), "compose-provider");
                installed = true;
                Ok("Compose installed into disposable PATH.".into())
            },
            || {
                detections += 1;
                engine::EngineStatus {
                    engine: Some(engine::Engine::Podman),
                    address: Some(address.clone()),
                    responding: address.responds(),
                    engine_socket: None,
                    detail: "podman is answering after disposable provider install.".into(),
                }
            },
            engine::Address::composes,
        )
        .expect("disposable provider should repair Compose")
        .expect("responding fake podman should be ready");

        assert!(installed, "install path must run before readiness returns");
        assert_eq!(detections, 1, "readiness must re-detect after install");
        assert_eq!(ready.address.engine, engine::Engine::Podman);
        assert!(
            ready.address.composes(),
            "the later start_stack compose gate should now pass"
        );
        println!(
            "DTA-007 functional proof: installed={installed} detections={detections} composes={}",
            ready.address.composes()
        );
    }

    #[test]
    fn stop_shutdown_uses_the_active_root_at_the_external_command_boundary() {
        if crate::test_support::isolated_process(
            "tests::stop_shutdown_uses_the_active_root_at_the_external_command_boundary",
        ) {
            return;
        }
        let _path = SerializedPath::set();
        let active = temp_root("openbot-active-stop-root");
        let fallback = temp_root("openbot-default-stop-root");
        std::fs::create_dir_all(&active).unwrap();
        std::fs::write(active.join("docker-compose.yml"), "services: {}\n").unwrap();
        std::fs::create_dir_all(&fallback).unwrap();
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(active.clone());
        let selected = shutdown_root(&shell, &fallback);

        let record = temp_root("openbot-stop-record").join("commands.log");
        let engine = fake_engine(&record);
        stack::down(&engine, &selected).expect("fake compose down");

        assert_compose_down_ran_under(&record, &active);
        assert!(shell.root.lock().unwrap().is_none());
        let _ = std::fs::remove_dir_all(active);
        let _ = std::fs::remove_dir_all(fallback);
    }

    #[test]
    fn quit_shutdown_uses_the_active_root_at_the_external_command_boundary() {
        if crate::test_support::isolated_process(
            "tests::quit_shutdown_uses_the_active_root_at_the_external_command_boundary",
        ) {
            return;
        }
        let _path = SerializedPath::set();
        let active = temp_root("openbot-active-quit-root");
        let fallback = temp_root("openbot-default-quit-root");
        std::fs::create_dir_all(&active).unwrap();
        std::fs::write(active.join("docker-compose.yml"), "services: {}\n").unwrap();
        std::fs::create_dir_all(&fallback).unwrap();
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(active.clone());
        let selected = shutdown_root(&shell, &fallback);

        let record = temp_root("openbot-quit-record").join("commands.log");
        let engine = fake_engine(&record);
        stack::down(&engine, &selected).expect("fake compose down");

        assert_compose_down_ran_under(&record, &active);
        assert!(shell.root.lock().unwrap().is_none());
        let _ = std::fs::remove_dir_all(active);
        let _ = std::fs::remove_dir_all(fallback);
    }

    #[test]
    fn stop_reports_cleanup_and_down_failures_after_using_the_active_root() {
        let active = temp_root("openbot-active-stop-failures");
        let fallback = temp_root("openbot-default-stop-failures");
        std::fs::create_dir_all(&active).unwrap();
        std::fs::write(active.join("docker-compose.yml"), "services: {}\n").unwrap();
        std::fs::create_dir_all(&fallback).unwrap();
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(active.clone());
        let phases = std::cell::RefCell::new(Vec::new());

        let problem = stop_everything_with(
            &shell,
            &fallback,
            |root| {
                phases
                    .borrow_mut()
                    .push(format!("cleanup:{}", root.display()));
                Err(Problem::with(
                    "ArkAgent could not inspect or stop its host processes.",
                    "lsof exited with status 2",
                ))
            },
            |root| {
                phases.borrow_mut().push(format!("down:{}", root.display()));
                Err("compose refused".to_string())
            },
        )
        .expect_err("Stop must surface both cleanup and Compose failures");

        assert_eq!(
            phases.into_inner(),
            vec![
                format!("cleanup:{}", active.display()),
                format!("down:{}", active.display())
            ]
        );
        assert!(
            problem.contains("ArkAgent could not inspect or stop its host processes."),
            "{problem}"
        );
        assert!(problem.contains("lsof exited with status 2"), "{problem}");
        assert!(
            problem.contains("Compose down failed: compose refused"),
            "{problem}"
        );
        assert_eq!(shell.root.lock().unwrap().as_ref(), Some(&active));
        let _ = std::fs::remove_dir_all(active);
        let _ = std::fs::remove_dir_all(fallback);
    }

    #[test]
    fn exit_cleanup_body_records_cleanup_and_down_failures_after_using_the_active_root() {
        let active = temp_root("openbot-active-exit-failures");
        let fallback = temp_root("openbot-default-exit-failures");
        std::fs::create_dir_all(&active).unwrap();
        std::fs::write(active.join("docker-compose.yml"), "services: {}\n").unwrap();
        std::fs::create_dir_all(&fallback).unwrap();
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(active.clone());
        let phases = std::cell::RefCell::new(Vec::new());

        let failures = exit_cleanup_with(
            &shell,
            &fallback,
            |root| {
                phases
                    .borrow_mut()
                    .push(format!("cleanup:{}", root.display()));
                Err(Problem::with(
                    "ArkAgent could not inspect or stop its host processes.",
                    "taskkill exited with status 5",
                ))
            },
            |root| {
                phases.borrow_mut().push(format!("down:{}", root.display()));
                Err("compose down refused".to_string())
            },
        );

        assert_eq!(
            phases.into_inner(),
            vec![
                format!("cleanup:{}", active.display()),
                format!("down:{}", active.display())
            ]
        );
        assert_eq!(failures.len(), 2, "{failures:?}");
        assert!(
            failures[0].contains("taskkill exited with status 5"),
            "{failures:?}"
        );
        assert!(
            failures[1].contains("Compose down failed: compose down refused"),
            "{failures:?}"
        );
        assert_eq!(shell.root.lock().unwrap().as_ref(), Some(&active));
        let _ = std::fs::remove_dir_all(active);
        let _ = std::fs::remove_dir_all(fallback);
    }

    #[test]
    fn production_stop_root_selection_retains_resolved_root_not_menu_fallback() {
        let selected = temp_root("openbot-production-stop-selected-root");
        let fallback = temp_root("openbot-production-stop-default-root");
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(selected.clone());
        remember_selected_root(&shell, &fallback);

        let stop_root = root_for_stop(&shell, &fallback);

        assert_eq!(stop_root, selected);
        assert_eq!(
            shell.selected_root.lock().unwrap().as_ref(),
            Some(&selected)
        );
        let _ = std::fs::remove_dir_all(selected);
        let _ = std::fs::remove_dir_all(fallback);
    }

    #[test]
    fn production_stop_root_selection_retains_stopped_selected_root_not_menu_fallback() {
        let selected = temp_root("openbot-production-stop-stopped-selected-root");
        let fallback = temp_root("openbot-production-stop-stopped-default-root");
        let shell = Shell::default();
        remember_selected_root(&shell, &selected);

        let stop_root = root_for_stop(&shell, &fallback);

        assert_eq!(stop_root, selected);
        assert_eq!(
            shell.selected_root.lock().unwrap().as_ref(),
            Some(&selected)
        );
        let _ = std::fs::remove_dir_all(selected);
        let _ = std::fs::remove_dir_all(fallback);
    }

    #[test]
    fn production_stop_root_selection_uses_menu_fallback_when_no_root_is_known() {
        let fallback = temp_root("openbot-production-stop-only-default-root");
        let shell = Shell::default();

        let stop_root = root_for_stop(&shell, &fallback);

        assert_eq!(stop_root, fallback);
        assert_eq!(
            shell.selected_root.lock().unwrap().as_ref(),
            Some(&fallback)
        );
        let _ = std::fs::remove_dir_all(fallback);
    }

    #[test]
    fn successful_stop_then_exit_uses_the_retained_selected_root_not_default() {
        let selected = temp_root("openbot-selected-stop-exit");
        let fallback = temp_root("openbot-default-stop-exit");
        std::fs::create_dir_all(&selected).unwrap();
        std::fs::create_dir_all(&fallback).unwrap();
        std::fs::write(fallback.join("sentinel"), "default-root-untouched").unwrap();
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(selected.clone());
        remember_selected_root(&shell, &selected);
        let phases = std::cell::RefCell::new(Vec::new());

        stop_everything_with(
            &shell,
            &fallback,
            |root| {
                phases
                    .borrow_mut()
                    .push(format!("stop-cleanup:{}", root.display()));
                Ok(0)
            },
            |root| {
                phases
                    .borrow_mut()
                    .push(format!("stop-down:{}", root.display()));
                Ok(())
            },
        )
        .unwrap();
        assert!(shell.root.lock().unwrap().is_none());

        let failures = exit_cleanup_with(
            &shell,
            &fallback,
            |root| {
                phases
                    .borrow_mut()
                    .push(format!("exit-cleanup:{}", root.display()));
                Ok(0)
            },
            |root| {
                phases
                    .borrow_mut()
                    .push(format!("exit-down:{}", root.display()));
                Ok(())
            },
        );

        assert!(failures.is_empty(), "{failures:?}");
        assert_eq!(
            phases.into_inner(),
            vec![
                format!("stop-cleanup:{}", selected.display()),
                format!("stop-down:{}", selected.display()),
                format!("exit-cleanup:{}", selected.display()),
                format!("exit-down:{}", selected.display()),
            ]
        );
        assert_eq!(
            std::fs::read_to_string(fallback.join("sentinel")).unwrap(),
            "default-root-untouched"
        );
        let _ = std::fs::remove_dir_all(selected);
        let _ = std::fs::remove_dir_all(fallback);
    }

    // End-to-end command tests: only the Tauri window and external engine are synthetic.
    // Start, deployment validation, private credential files, Stop and Quit cleanup are real.
    #[cfg(unix)]
    mod container_root {
        use super::*;
        use sha2::{Digest, Sha256};

        struct Fixture {
            base: PathBuf,
            a: PathBuf,
            b: PathBuf,
            path: SerializedPath,
            app: tauri::App<tauri::test::MockRuntime>,
            window: tauri::WebviewWindow<tauri::test::MockRuntime>,
            previous_runtime: Option<std::ffi::OsString>,
        }

        impl Fixture {
            fn new() -> Self {
                // Unix socket paths must remain below sockaddr_un's length limit on macOS too.
                let base = PathBuf::from("/tmp")
                    .join(temp_root("container-root-workflow").file_name().unwrap());
                std::fs::create_dir_all(&base).unwrap();
                let base = base.canonicalize().unwrap();
                let runtime = base.join("runtime");
                std::fs::create_dir_all(&runtime).unwrap();
                let previous_runtime = std::env::var_os("XDG_RUNTIME_DIR");
                std::env::set_var("XDG_RUNTIME_DIR", &runtime);
                let a = base.join("a");
                let b = base.join("b");
                write_installed_deployment(&a);
                std::fs::create_dir_all(&b).unwrap();
                let path = SerializedPath::set_only_with("docker", "shutdown");
                // Both engine names stay inside this subprocess's fixture PATH.
                let source = path.bin().join("container-engine.rs");
                std::fs::write(&source, r#"
use std::{env,fs,io::Write,path::PathBuf};
fn main() {
    let original:Vec<String>=env::args().skip(1).collect();
    let mut args=original.clone();
    let cwd=env::current_dir().unwrap();
    let record=PathBuf::from(env::var_os("OPENBOT_TEST_ENGINE_RECORD").unwrap());
    let base=record.parent().unwrap();
    let engine=PathBuf::from(env::args().next().unwrap()).file_name().unwrap().to_string_lossy().into_owned();
    let default=if engine=="docker" {"docker-context"} else {"podman-connection"};
    let mut target=fs::read_to_string(base.join(default)).unwrap();
    if engine=="podman" && args.first().is_some_and(|a| a=="--remote=false") {
        target="local".into(); args.remove(0);
    } else if args.first().is_some_and(|a| ["--context","--host","--connection","--url"].contains(&a.as_str())) {
        target=args[1].clone(); args.drain(..2);
    } else if engine=="docker" {
        target=env::var("DOCKER_CONTEXT").ok().filter(|s|!s.is_empty())
            .or_else(||env::var("DOCKER_HOST").ok().filter(|s|!s.is_empty())).unwrap_or(target);
    } else {
        target=env::var("CONTAINER_CONNECTION").ok().filter(|s|!s.is_empty()).unwrap_or(target);
    }
    let identity=format!("{engine}:{target}");
    let mut trace=fs::OpenOptions::new().create(true).append(true).open(base.join("affinity.log")).unwrap();
    writeln!(trace,"{}\t{}",identity,original.join(" ")).unwrap();
    let mut log=fs::OpenOptions::new().create(true).append(true).open(&record).unwrap();
    writeln!(log,"{}\t{}",cwd.display(),args.join(" ")).unwrap();
    // Mac Podman adds its port overlay only to service-creating commands. Keep the original
    // arguments in the ownership trace, then dispatch the same fixture behavior for up/run.
    if engine=="podman" && args.iter().any(|arg| arg=="up" || arg=="run") {
        while args.get(1).is_some_and(|arg| arg=="-f") {
            assert!(std::path::Path::new(&args[2]).is_file());
            args.drain(1..3);
        }
    }
    let words:Vec<&str>=args.iter().map(String::as_str).collect();
    if words==["context","show"] { println!("{target}"); return; }
    if words.starts_with(&["context","inspect"]) { println!("unix:///owned-default.sock"); return; }
    if words.starts_with(&["system", "service"]) {
        use std::{io::Read, os::unix::net::UnixListener, time::{Duration, Instant}};
        assert_eq!(engine, "podman");
        assert_eq!(target, "local");
        let socket=PathBuf::from(words.last().unwrap().strip_prefix("unix://").unwrap());
        assert_eq!(socket, PathBuf::from(env::var_os("XDG_RUNTIME_DIR").unwrap()).join("podman/podman.sock"));
        let listener=UnixListener::bind(&socket).unwrap();
        listener.set_nonblocking(true).unwrap();
        let deadline=Instant::now()+Duration::from_secs(60);
        while Instant::now()<deadline {
            match listener.accept() {
                Ok((mut stream,_)) => {
                    // macOS hands the listener's non-blocking mode to what it accepts; Linux does not.
                    stream.set_nonblocking(false).unwrap();
                    stream.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
                    stream.set_write_timeout(Some(Duration::from_secs(1))).unwrap();
                    let mut request=Vec::new();
                    while !request.ends_with(b"\r\n\r\n") {
                        let mut byte=[0;1]; stream.read_exact(&mut byte).unwrap(); request.push(byte[0]);
                        assert!(request.len()<4096);
                    }
                    assert!(request.starts_with(b"GET /_ping HTTP/1.1\r\n"));
                    stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK").unwrap();
                }
                Err(error) if error.kind()==std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(10)),
                Err(error) => panic!("fixture API accept failed: {error}"),
            }
        }
        return;
    }
    if words.first()==Some(&"system") { println!("{target}"); return; }
    if words.first()==Some(&"machine") { println!("[]"); return; }
    if !base.join(format!("{engine}-ready")).exists() { eprintln!("synthetic original runtime unavailable"); std::process::exit(74); }
    match words.as_slice() {
        ["image", "inspect", _] => (),
        ["version","--format",_] => println!("1.44"),
        ["info","--format","{{.Host.ServiceIsRemote}}"] => println!("false"),
        ["compose","version"] => println!("Synthetic Compose"),
        ["compose","config","--environment"] => (),
        ["compose","config","--format","json"] => println!("{{\"services\":{{\"postgres\":{{\"volumes\":[{{\"type\":\"volume\",\"source\":\"postgres-data\",\"target\":\"/var/lib/postgresql/data\"}}]}}}},\"volumes\":{{\"postgres-data\":{{\"name\":\"fixture_postgres-data\"}}}}}}"),
        ["volume","ls","--format","{{.Name}}"] => (),
        ["compose","ps","--format",_] => (),
        ["compose","up",..] => {
            fs::write(cwd.join("fixture-containers-running"),&identity).unwrap();
            if cwd.join("fail-up").exists() { eprintln!("synthetic partial up failure");std::process::exit(71); }
        }
        ["compose","run","--rm","--pull","never","migrate"] => { eprintln!("synthetic migration barrier");std::process::exit(72); }
        ["compose","-f","docker-compose.yml","config","--format","json"] => println!("{{\"services\":{{\"supervisor\":{{\"environment\":{{\"COMPUTER_NAMESPACE\":\"fixture\"}}}}}}}}"),
        ["compose","-f","docker-compose.yml","stop","supervisor"] => (),
        ["ps","--quiet","--filter",_,"--filter",_] => (),
        ["compose","-f","docker-compose.yml","--profile","harness","ps","--all","--quiet"] => {
            if fs::read_to_string(cwd.join("fixture-containers-running")).ok().as_deref()==Some(&identity) { println!("fixture-container"); }
        }
        ["compose","-f","docker-compose.yml","--profile","harness","down"] => {
            if cwd.join("fail-down").exists() { eprintln!("synthetic down refusal");std::process::exit(73); }
            if fs::read_to_string(cwd.join("fixture-containers-running")).ok().as_deref()==Some(&identity) {
                fs::remove_file(cwd.join("fixture-containers-running")).unwrap();
            }
        }
        _ => { eprintln!("unexpected fixture command: {args:?}");std::process::exit(99); }
    }
}
"#).unwrap();
                for name in [
                    "DOCKER_CONTEXT",
                    "DOCKER_HOST",
                    "CONTAINER_CONNECTION",
                    "CONTAINER_HOST",
                ] {
                    std::env::remove_var(name);
                }
                std::fs::write(base.join("docker-ready"), "").unwrap();
                std::fs::write(base.join("docker-context"), "alpha").unwrap();
                std::fs::write(base.join("podman-connection"), "alpha").unwrap();
                crate::test_support::compile_fixture(&source, &path.bin().join("docker"));
                std::fs::copy(path.bin().join("docker"), path.bin().join("podman")).unwrap();
                std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", base.join("commands.log"));
                let app = tauri::test::mock_builder()
                    .manage(Shell::default())
                    .invoke_handler(tauri::generate_handler![
                        start_stack,
                        stop_stack,
                        detect_engine
                    ])
                    .build(tauri::test::mock_context(tauri::test::noop_assets()))
                    .unwrap();
                let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
                    .build()
                    .unwrap();
                Self {
                    base,
                    a,
                    b,
                    path,
                    app,
                    window,
                    previous_runtime,
                }
            }

            fn invoke(
                &self,
                cmd: &str,
                body: serde_json::Value,
            ) -> Result<serde_json::Value, serde_json::Value> {
                tauri::test::get_ipc_response(
                    &self.window,
                    tauri::webview::InvokeRequest {
                        cmd: cmd.into(),
                        callback: tauri::ipc::CallbackFn(0),
                        error: tauri::ipc::CallbackFn(1),
                        url: "tauri://localhost".parse().unwrap(),
                        body: tauri::ipc::InvokeBody::Json(body),
                        headers: Default::default(),
                        invoke_key: tauri::test::INVOKE_KEY.into(),
                    },
                )
                .map(|body| body.deserialize().unwrap())
            }

            fn start(&self, root: &Path, saved: bool) -> serde_json::Value {
                let model = if saved {
                    serde_json::json!({"provider":"openai","login":"api-key","saved":true})
                } else {
                    serde_json::json!({"provider":"openai","login":"api-key","apiKey":"synthetic-container-root-key"})
                };
                let result = self.invoke("start_stack", serde_json::json!({
                    "root":root,"apiUrl":"https://intelligence.example.test","gatewayWsUrl":"wss://gateway.example.test",
                    "apiKey":"synthetic-intelligence-key","model":model,"harness":null,
                })).expect_err("fixture Start must stop before host startup");
                println!(
                    "CONTAINER_START={}",
                    serde_json::json!({"root":root,"problem":result})
                );
                assert!(!root.join(".logs").exists(), "no hosts may start");
                result
            }

            fn stop(&self) -> Result<serde_json::Value, serde_json::Value> {
                self.invoke("stop_stack", serde_json::json!({"root":self.b}))
            }

            fn quit(&self) {
                assert!(self.quit_failures().is_empty(), "Quit cleanup failed");
            }

            fn quit_failures(&self) -> Vec<String> {
                let app = self.app.handle().clone();
                let fallback = self.b.clone();
                let (sent, received) = std::sync::mpsc::channel();
                let (reported, failures) = std::sync::mpsc::channel();
                request_quit_with(
                    std::sync::Arc::clone(&self.app.state::<Shell>().quit),
                    None,
                    || (),
                    move || {
                        exit_cleanup_with(
                            &app.state::<Shell>(),
                            &fallback,
                            stack::stop_processes_under,
                            |root| down_containers_on_quit(&app.state::<Shell>(), root),
                        )
                    },
                    QuitDiagnostics {
                        sink: move |errors: Vec<String>| {
                            for error in errors {
                                reported.send(error).unwrap();
                            }
                            Ok(())
                        },
                        failed: |_: String| {
                            panic!("container fixture diagnostics should be recorded")
                        },
                    },
                    move |code| sent.send(code).unwrap(),
                    |work| std::thread::Builder::new().spawn(work).map(|_| ()),
                )
                .unwrap();
                assert_eq!(
                    received
                        .recv_timeout(std::time::Duration::from_secs(10))
                        .unwrap(),
                    0
                );
                failures.try_iter().collect()
            }

            fn commands(&self) -> String {
                std::fs::read_to_string(self.base.join("commands.log")).unwrap_or_default()
            }

            fn assert_stopped(&self) {
                let commands = self.commands();
                println!(
                    "CONTAINER_COMMANDS={}",
                    serde_json::json!({"a":self.a,"b":self.b,"commands":commands,"aStillRunning":self.a.join("fixture-containers-running").exists()})
                );
                assert_compose_down_ran_under(&self.base.join("commands.log"), &self.a);
                assert!(!self.a.join("fixture-containers-running").exists());
                assert!(!commands
                    .lines()
                    .any(|line| line.starts_with(&format!("{}\tcompose", self.b.display()))));
            }
        }

        impl Drop for Fixture {
            fn drop(&mut self) {
                #[cfg(target_os = "linux")]
                self.app
                    .state::<Shell>()
                    .podman_api
                    .lock()
                    .unwrap()
                    .stop()
                    .expect("stop owned fixture API before deleting its runtime directory");
                match &self.previous_runtime {
                    Some(runtime) => std::env::set_var("XDG_RUNTIME_DIR", runtime),
                    None => std::env::remove_var("XDG_RUNTIME_DIR"),
                }
                println!(
                    "CONTAINER_CLEANUP={}",
                    serde_json::json!({"base":self.base,"bin":self.path.bin(),"commands":self.commands(),"affinity":std::fs::read_to_string(self.base.join("affinity.log")).unwrap_or_default(),"engineBinarySha256":format!("{:x}",Sha256::digest(std::fs::read(self.path.bin().join("docker")).unwrap())),"persistentFixtureProcesses":0})
                );
                std::fs::remove_dir_all(&self.base).expect("independent private fixture cleanup");
                std::fs::remove_dir_all(self.path.bin())
                    .expect("independent engine fixture cleanup");
                assert!(!self.base.exists());
                assert!(!self.path.bin().exists());
            }
        }

        // Docker live restore permits live containers while its API is unavailable. The compiled
        // fixture models that state; this exercises product IPC and cleanup, not a real daemon.
        fn engine_unavailable(quit: bool, host_error: bool, partial_up: bool) {
            let fixture = Fixture::new();
            if partial_up {
                std::fs::write(fixture.a.join("fail-up"), "").unwrap();
            }
            let problem = fixture.start(&fixture.a, false);
            assert!(problem["detail"].as_str().unwrap().contains(if partial_up {
                "synthetic partial up failure"
            } else {
                "synthetic migration barrier"
            }));
            let owner =
                std::fs::read_to_string(fixture.a.join("fixture-containers-running")).unwrap();
            assert_eq!(owner, "docker:alpha");
            assert!(fixture.commands().contains("\tcompose up "));

            // Neither discovery candidate answers, but losing API access does not delete the
            // containers. Probe through the generated command before independently asking Stop/Quit.
            std::fs::remove_file(fixture.base.join("docker-ready")).unwrap();
            let unavailable = fixture
                .invoke("detect_engine", serde_json::json!({}))
                .unwrap();
            assert_eq!(unavailable["responding"], false);
            assert!(unavailable["address"].is_null());
            assert_eq!(unavailable["engine"], "docker");
            assert!(unavailable["detail"]
                .as_str()
                .unwrap()
                .contains("not answering"));
            if host_error {
                std::fs::create_dir_all(fixture.a.join(".logs")).unwrap();
                std::fs::write(stack::host_pids_path(&fixture.a), "invalid ownership json")
                    .unwrap();
            }
            let before_cleanup = fixture.commands();
            let shell = fixture.app.state::<Shell>();
            let generation = shell
                .start_generation
                .load(std::sync::atomic::Ordering::SeqCst);
            let failures = if quit {
                fixture.quit_failures()
            } else {
                fixture
                    .stop()
                    .err()
                    .map(|error| error.as_str().unwrap().to_owned())
                    .into_iter()
                    .collect()
            };
            let cleanup_commands = fixture
                .commands()
                .strip_prefix(&before_cleanup)
                .unwrap()
                .to_owned();
            let retained = shell.containers.lock().unwrap().is_some();
            let still_live = fixture.a.join("fixture-containers-running").exists();
            println!(
                "ENGINE_UNAVAILABLE_PROOF={}",
                serde_json::json!({
                    "quit":quit,"hostError":host_error,"partialUp":partial_up,"owner":owner,
                    "unavailable":unavailable,"failures":failures,"retained":retained,
                    "stillLive":still_live,"cleanupCommands":cleanup_commands,
                })
            );
            assert!(
                still_live,
                "fixture must model containers surviving the unavailable API"
            );
            let diagnostic = failures.join("\n");
            assert!(
                diagnostic.contains("Compose down failed:"),
                "unavailable owned runtime was reported stopped: {diagnostic:?}"
            );
            // Namespace resolution reports the failed command/status without echoing potentially
            // private Compose output. That failure must survive the shutdown boundary.
            assert!(
                diagnostic.contains("Compose configuration failed (exit status: 74)"),
                "{diagnostic}"
            );
            assert!(retained, "unresolved cleanup must retain run ownership");
            assert!(cleanup_commands.contains("compose -f docker-compose.yml config"));
            assert!(
                !cleanup_commands.contains("version --format"),
                "cleanup must use retained runtime, not rediscover"
            );
            assert!(
                shell
                    .start_generation
                    .load(std::sync::atomic::Ordering::SeqCst)
                    > generation
            );
            if host_error {
                assert!(
                    diagnostic.contains("host-pids.json"),
                    "host cleanup error missing: {diagnostic}"
                );
                assert_eq!(
                    std::fs::read_to_string(stack::host_pids_path(&fixture.a)).unwrap(),
                    "invalid ownership json"
                );
                std::fs::remove_file(stack::host_pids_path(&fixture.a)).unwrap();
            }

            // Recover access and prove that the same run is cleaned, including supervisor stop.
            std::fs::write(fixture.base.join("docker-ready"), "").unwrap();
            fixture.stop().unwrap();
            fixture.assert_stopped();
            assert!(shell.containers.lock().unwrap().is_none());
            let trace = std::fs::read_to_string(fixture.base.join("affinity.log")).unwrap();
            assert!(trace.contains("stop supervisor"));
            for line in trace.lines().filter(|line| line.contains("compose")) {
                assert!(
                    line.starts_with(&format!("{owner}\t")),
                    "runtime changed: {line}"
                );
            }
            let stopped_commands = fixture.commands();
            fixture.stop().unwrap();
            assert_eq!(
                fixture.commands(),
                stopped_commands,
                "repeated Stop must be harmless"
            );
            println!(
                "ENGINE_UNAVAILABLE_RECOVERED={}",
                serde_json::json!({
                    "quit":quit,"hostError":host_error,"partialUp":partial_up,
                    "owner":owner,"stillLive":false,"retained":false,"trace":trace,
                })
            );
        }

        #[test]
        fn engine_unavailable_stop_retains_run_until_retry() {
            if crate::test_support::isolated_process(
                "tests::container_root::engine_unavailable_stop_retains_run_until_retry",
            ) {
                return;
            }
            engine_unavailable(false, false, false);
        }

        #[test]
        fn engine_unavailable_quit_reports_unresolved_run() {
            if crate::test_support::isolated_process(
                "tests::container_root::engine_unavailable_quit_reports_unresolved_run",
            ) {
                return;
            }
            engine_unavailable(true, false, false);
        }

        #[test]
        fn engine_unavailable_stop_preserves_host_cleanup_error() {
            if crate::test_support::isolated_process(
                "tests::container_root::engine_unavailable_stop_preserves_host_cleanup_error",
            ) {
                return;
            }
            engine_unavailable(false, true, false);
        }

        #[test]
        fn engine_unavailable_partial_up_retains_cleanup() {
            if crate::test_support::isolated_process(
                "tests::container_root::engine_unavailable_partial_up_retains_cleanup",
            ) {
                return;
            }
            engine_unavailable(false, false, true);
        }

        #[test]
        fn engine_unavailable_without_deployment_needs_no_cleanup() {
            if crate::test_support::isolated_process(
                "tests::container_root::engine_unavailable_without_deployment_needs_no_cleanup",
            ) {
                return;
            }
            let fixture = Fixture::new();
            std::fs::remove_file(fixture.base.join("docker-ready")).unwrap();
            fixture.stop().unwrap();
            fixture.quit();
            assert!(
                fixture.commands().is_empty(),
                "an empty deployment needs no engine access"
            );
            assert!(fixture
                .app
                .state::<Shell>()
                .containers
                .lock()
                .unwrap()
                .is_none());
        }

        #[test]
        fn local_podman_fixture_serves_api_on_its_private_runtime_socket() {
            if crate::test_support::isolated_process("tests::container_root::local_podman_fixture_serves_api_on_its_private_runtime_socket") { return; }
            use std::io::{Read, Write};
            let fixture = Fixture::new();
            let socket = fixture.base.join("runtime/podman/podman.sock");
            std::fs::create_dir_all(socket.parent().unwrap()).unwrap();
            let mut service = engine::Address::new(engine::Engine::Podman, None)
                .command()
                .args(["--remote=false", "system", "service", "--time=0"])
                .arg(format!("unix://{}", socket.display()))
                .spawn()
                .unwrap();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            let response = loop {
                match std::os::unix::net::UnixStream::connect(&socket) {
                    Ok(mut stream) => {
                        stream
                            .set_read_timeout(Some(std::time::Duration::from_secs(1)))
                            .unwrap();
                        // Accepted before anything is sent: the stand-in must wait for the request.
                        std::thread::sleep(std::time::Duration::from_millis(50));
                        stream.write_all(b"GET /_ping HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").unwrap();
                        let mut response = String::new();
                        let read = stream.read_to_string(&mut response);
                        break read.map(|_| response);
                    }
                    Err(error) if std::time::Instant::now() >= deadline => break Err(error),
                    Err(_) => std::thread::sleep(std::time::Duration::from_millis(10)),
                }
            };
            service.kill().unwrap();
            service.wait().unwrap();
            assert!(response.unwrap().starts_with("HTTP/1.1 200 OK\r\n"));
            assert_eq!(
                std::env::var_os("XDG_RUNTIME_DIR").unwrap(),
                fixture.base.join("runtime")
            );
        }

        #[test]
        fn local_podman_fixture_keeps_linux_selector_independent_of_remote_defaults() {
            if crate::test_support::isolated_process("tests::container_root::local_podman_fixture_keeps_linux_selector_independent_of_remote_defaults") { return; }
            let fixture = Fixture::new();
            std::fs::write(fixture.base.join("podman-ready"), "").unwrap();
            // Exercise Linux's actual pinned argv on every Unix test host. macOS normally
            // selects a named remote connection and would never cover this fixture boundary.
            let run = |root: &Path, args: &[&str]| {
                let output = engine::Address::new(engine::Engine::Podman, None)
                    .command()
                    .args(args)
                    .current_dir(root)
                    .output()
                    .unwrap();
                assert!(
                    output.status.success(),
                    "{args:?}: {}",
                    String::from_utf8_lossy(&output.stderr)
                );
                output
            };
            let version = run(&fixture.a, &["--remote=false", "compose", "version"]);
            assert_eq!(version.stdout, b"Synthetic Compose\n");
            run(&fixture.a, &["--remote=false", "compose", "up", "-d"]);
            assert_eq!(
                std::fs::read_to_string(fixture.a.join("fixture-containers-running")).unwrap(),
                "podman:local"
            );

            std::fs::write(fixture.base.join("podman-connection"), "remote-beta").unwrap();
            std::env::set_var("CONTAINER_CONNECTION", "ambient-remote");
            run(
                &fixture.b,
                &["--connection", "explicit-remote", "compose", "up", "-d"],
            );
            run(
                &fixture.a,
                &[
                    "--remote=false",
                    "compose",
                    "-f",
                    "docker-compose.yml",
                    "--profile",
                    "harness",
                    "down",
                ],
            );

            assert!(!fixture.a.join("fixture-containers-running").exists());
            assert_eq!(
                std::fs::read_to_string(fixture.b.join("fixture-containers-running")).unwrap(),
                "podman:explicit-remote"
            );
            let trace = std::fs::read_to_string(fixture.base.join("affinity.log")).unwrap();
            assert!(
                trace
                    .lines()
                    .filter(|line| line.contains("--remote=false"))
                    .all(|line| line.starts_with("podman:local\t")),
                "{trace}"
            );
        }

        fn runtime_affinity(case: &str) {
            let fixture = Fixture::new();
            let podman = case.starts_with("podman");
            if podman {
                std::fs::remove_file(fixture.base.join("docker-ready")).unwrap();
                std::fs::write(fixture.base.join("podman-ready"), "").unwrap();
            }
            if case.contains("named") {
                std::env::set_var("CONTAINER_CONNECTION", "named-owned");
            }
            if case.contains("host") {
                std::env::set_var("DOCKER_HOST", "unix:///owned-alpha.sock");
            }
            if case.contains("default") {
                std::fs::write(fixture.base.join("docker-context"), "default").unwrap();
            }
            if case.contains("partial") {
                std::fs::write(fixture.a.join("fail-up"), "").unwrap();
            }
            fixture.start(&fixture.a, false);
            let owner =
                std::fs::read_to_string(fixture.a.join("fixture-containers-running")).unwrap();
            std::fs::write(fixture.base.join("docker-ready"), "").unwrap();
            std::fs::write(fixture.base.join("docker-context"), "beta").unwrap();
            std::fs::write(fixture.base.join("podman-connection"), "beta").unwrap();
            if case.contains("host") {
                std::env::set_var("DOCKER_HOST", "unix:///unrelated-beta.sock");
            }
            if case.contains("named") {
                std::env::set_var("CONTAINER_CONNECTION", "unrelated-named");
            }
            if case.contains("default") {
                std::env::set_var("DOCKER_HOST", "unix:///unrelated-beta.sock");
            }
            if case.contains("retry") {
                std::fs::write(fixture.a.join("fail-down"), "").unwrap();
                assert!(fixture.stop().is_err());
                assert!(fixture.a.join("fixture-containers-running").exists());
                std::fs::remove_file(fixture.a.join("fail-down")).unwrap();
                fixture.start(&fixture.a, false);
                assert_eq!(
                    std::fs::read_to_string(fixture.a.join("fixture-containers-running")).unwrap(),
                    owner
                );
            }
            if case.ends_with("quit") {
                fixture.quit();
            } else {
                fixture.stop().unwrap();
            }
            let trace = std::fs::read_to_string(fixture.base.join("affinity.log")).unwrap();
            println!(
                "AFFINITY_PROOF={}",
                serde_json::json!({"case":case,"owner":owner,"trace":trace,"originalStillLive":fixture.a.join("fixture-containers-running").exists()})
            );
            assert!(
                !fixture.a.join("fixture-containers-running").exists(),
                "original runtime still owns containers"
            );
            for line in trace
                .lines()
                .filter(|line| line.contains(" down") || line.contains("stop supervisor"))
            {
                assert!(
                    line.starts_with(&format!("{owner}\t")),
                    "destructive command addressed unrelated runtime: {line}"
                );
            }
            assert!(fixture
                .app
                .state::<Shell>()
                .containers
                .lock()
                .unwrap()
                .is_none());
        }

        #[test]
        fn runtime_affinity_podman_stop() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_podman_stop",
            ) {
                return;
            }
            runtime_affinity("podman_stop");
        }

        #[test]
        fn runtime_affinity_podman_quit() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_podman_quit",
            ) {
                return;
            }
            runtime_affinity("podman_quit");
        }

        #[test]
        fn runtime_affinity_docker_context_stop() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_docker_context_stop",
            ) {
                return;
            }
            runtime_affinity("docker_context_stop");
        }

        #[test]
        fn runtime_affinity_docker_context_quit() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_docker_context_quit",
            ) {
                return;
            }
            runtime_affinity("docker_context_quit");
        }

        #[test]
        fn runtime_affinity_podman_named_stop() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_podman_named_stop",
            ) {
                return;
            }
            runtime_affinity("podman_named_stop");
        }

        #[test]
        fn runtime_affinity_docker_host_stop() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_docker_host_stop",
            ) {
                return;
            }
            runtime_affinity("docker_host_stop");
        }

        #[test]
        fn runtime_affinity_podman_partial_stop() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_podman_partial_stop",
            ) {
                return;
            }
            runtime_affinity("podman_partial_stop");
        }

        #[test]
        fn runtime_affinity_podman_retry_stop() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_podman_retry_stop",
            ) {
                return;
            }
            runtime_affinity("podman_retry_stop");
        }

        #[test]
        fn runtime_affinity_docker_default_stop() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_docker_default_stop",
            ) {
                return;
            }
            runtime_affinity("docker_default_stop");
        }

        #[test]
        fn quit_after_only_viewing_setup_does_not_report_unowned_containers() {
            if crate::test_support::isolated_process(
                "tests::container_root::quit_after_only_viewing_setup_does_not_report_unowned_containers",
            ) {
                return;
            }
            let fixture = Fixture::new();
            remember_selected_root(&fixture.app.state::<Shell>(), &fixture.a);
            assert!(fixture.a.join("docker-compose.yml").exists());
            fixture.quit();
            assert!(
                fixture.commands().is_empty(),
                "viewing setup must not stop another runtime"
            );
        }

        #[test]
        fn runtime_affinity_unknown_legacy_and_repeated_cleanup() {
            if crate::test_support::isolated_process(
                "tests::container_root::runtime_affinity_unknown_legacy_and_repeated_cleanup",
            ) {
                return;
            }
            let fixture = Fixture::new();
            remember_selected_root(&fixture.app.state::<Shell>(), &fixture.a);
            assert!(fixture
                .stop()
                .unwrap_err()
                .as_str()
                .unwrap()
                .contains("no runtime ownership"));
            assert!(
                !fixture.commands().contains(" down"),
                "with nothing of this installation's on any engine, Stop must not take anything down"
            );
            fixture.start(&fixture.a, false);
            fixture.stop().unwrap();
            let commands = fixture.commands();
            fixture.stop().unwrap();
            fixture.quit();
            assert_eq!(
                fixture.commands(),
                commands,
                "verified down needs no further engine selection"
            );
        }

        #[test]
        fn stop_takes_over_containers_an_earlier_session_left_running() {
            if crate::test_support::isolated_process(
                "tests::container_root::stop_takes_over_containers_an_earlier_session_left_running",
            ) {
                return;
            }
            let fixture = Fixture::new();
            fixture.start(&fixture.a, false);
            // The desktop was restarted (or updated) while its stack kept running: this session has
            // no record of the engine that started the containers.
            let shell = fixture.app.state::<Shell>();
            *shell.containers.lock().unwrap() = None;
            remember_selected_root(&shell, &fixture.a);
            fixture.stop().unwrap();
            fixture.assert_stopped();
        }

        #[test]
        fn runtime_affinity_unavailable_owner_retains_retry_without_fallback() {
            if crate::test_support::isolated_process("tests::container_root::runtime_affinity_unavailable_owner_retains_retry_without_fallback") { return; }
            let fixture = Fixture::new();
            std::fs::remove_file(fixture.base.join("docker-ready")).unwrap();
            std::fs::write(fixture.base.join("podman-ready"), "").unwrap();
            fixture.start(&fixture.a, false);
            std::fs::remove_file(fixture.base.join("podman-ready")).unwrap();
            std::fs::write(fixture.base.join("docker-ready"), "").unwrap();
            let error = fixture.stop().unwrap_err();
            assert!(
                error
                    .as_str()
                    .unwrap()
                    .contains("Compose configuration failed"),
                "{error}"
            );
            assert!(fixture
                .app
                .state::<Shell>()
                .containers
                .lock()
                .unwrap()
                .is_some());
            assert!(fixture.a.join("fixture-containers-running").exists());
            let trace = std::fs::read_to_string(fixture.base.join("affinity.log")).unwrap();
            assert!(!trace
                .lines()
                .any(|line| line.starts_with("docker:") && line.contains("compose")));
            std::fs::write(fixture.base.join("podman-ready"), "").unwrap();
            fixture.stop().unwrap();
            fixture.assert_stopped();
        }

        fn failed_retry(quit: bool, partial_up: bool) {
            let fixture = Fixture::new();
            if partial_up {
                std::fs::write(fixture.a.join("fail-up"), "").unwrap();
            }
            let problem = fixture.start(&fixture.a, false);
            assert!(
                problem["detail"].as_str().unwrap().contains(if partial_up {
                    "synthetic partial up failure"
                } else {
                    "synthetic migration barrier"
                }),
                "{problem}"
            );
            assert!(fixture.a.join("fixture-containers-running").exists());
            let ready = engine::detect();
            assert!(ready.responding);
            assert!(ready.address.unwrap().composes());
            let retry = fixture.start(&fixture.b, true);
            assert!(retry["said"].is_string());
            assert!(!fixture.b.join("docker-compose.yml").exists());
            if quit {
                fixture.quit();
            } else {
                fixture.stop().unwrap();
            }
            fixture.assert_stopped();
        }

        #[test]
        fn stop_retains_a_after_b_preflight_refusal() {
            if crate::test_support::isolated_process(
                "tests::container_root::stop_retains_a_after_b_preflight_refusal",
            ) {
                return;
            }
            failed_retry(false, false);
        }

        #[test]
        fn quit_retains_a_after_b_preflight_refusal() {
            if crate::test_support::isolated_process(
                "tests::container_root::quit_retains_a_after_b_preflight_refusal",
            ) {
                return;
            }
            failed_retry(true, false);
        }

        #[test]
        fn partial_up_retains_a_for_stop() {
            if crate::test_support::isolated_process(
                "tests::container_root::partial_up_retains_a_for_stop",
            ) {
                return;
            }
            failed_retry(false, true);
        }

        #[test]
        fn same_root_retry_reuses_a_and_failed_down_remains_retryable() {
            if crate::test_support::isolated_process(
                "tests::container_root::same_root_retry_reuses_a_and_failed_down_remains_retryable",
            ) {
                return;
            }
            let fixture = Fixture::new();
            for _ in 0..2 {
                assert!(fixture.start(&fixture.a, false)["detail"]
                    .as_str()
                    .unwrap()
                    .contains("synthetic migration barrier"));
            }
            assert_eq!(
                fixture
                    .commands()
                    .lines()
                    .filter(|line| line.contains("\tcompose up "))
                    .count(),
                2
            );
            std::fs::write(fixture.a.join("fail-down"), "").unwrap();
            assert!(fixture
                .stop()
                .unwrap_err()
                .as_str()
                .unwrap()
                .contains("synthetic down refusal"));
            fixture.start(&fixture.b, true);
            std::fs::remove_file(fixture.a.join("fail-down")).unwrap();
            fixture.stop().unwrap();
            fixture.assert_stopped();
        }

        #[test]
        fn successful_down_releases_a_for_a_new_deployment() {
            if crate::test_support::isolated_process(
                "tests::container_root::successful_down_releases_a_for_a_new_deployment",
            ) {
                return;
            }
            let fixture = Fixture::new();
            fixture.start(&fixture.a, false);
            fixture.stop().unwrap();
            write_installed_deployment(&fixture.b);
            let problem = fixture.start(&fixture.b, false);
            assert!(problem["detail"]
                .as_str()
                .unwrap()
                .contains("synthetic migration barrier"));
            fixture.stop().unwrap();
            for root in [&fixture.a, &fixture.b] {
                assert_compose_down_ran_under(&fixture.base.join("commands.log"), root);
                assert!(!root.join("fixture-containers-running").exists());
            }
        }

        #[test]
        fn uninstalled_b_control_does_not_issue_compose_cleanup() {
            if crate::test_support::isolated_process(
                "tests::container_root::uninstalled_b_control_does_not_issue_compose_cleanup",
            ) {
                return;
            }
            let fixture = Fixture::new();
            let problem = fixture.start(&fixture.b, true);
            assert!(problem["said"]
                .as_str()
                .unwrap()
                .contains("saved OpenAI API key"));
            fixture.stop().unwrap();
            assert!(!fixture.commands().contains("compose"));
        }

        #[test]
        fn rejected_concurrent_start_does_not_change_selected_root() {
            if crate::test_support::isolated_process(
                "tests::container_root::rejected_concurrent_start_does_not_change_selected_root",
            ) {
                return;
            }
            let fixture = Fixture::new();
            let shell = fixture.app.state::<Shell>();
            remember_selected_root(&shell, &fixture.a);
            let _attempt = StartAttempt::begin(&shell).unwrap();
            assert!(fixture.start(&fixture.b, true)["said"]
                .as_str()
                .unwrap()
                .contains("already starting"));
            assert_eq!(
                shell.selected_root.lock().unwrap().as_ref(),
                Some(&fixture.a)
            );
            assert!(fixture.commands().is_empty());
        }
    }

    fn harness_start_ipc_case(case: &str) {
        struct Cleanup(Vec<PathBuf>);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                for path in &self.0 {
                    std::fs::remove_dir_all(path).expect("remove owned IPC fixture");
                }
            }
        }
        let root = temp_root("openbot-harness-start-ipc");
        write_installed_deployment(&root);
        let mut images: deployment::Images =
            serde_json::from_str(&std::fs::read_to_string(deployment::images_path(&root)).unwrap())
                .unwrap();
        for name in ["agent-langgraph-agui", "agent-claude-sdk"] {
            images.images.insert(
                name.into(),
                deployment::Image {
                    reference: format!("localhost/{name}@sha256:00"),
                },
            );
        }
        std::fs::write(
            deployment::images_path(&root),
            serde_json::to_string(&images).unwrap(),
        )
        .unwrap();
        let _path = SerializedPath::set_only_with("docker", "harness");
        let _cleanup = Cleanup(vec![root.clone(), _path.bin().to_path_buf()]);
        let record = root.join("commands.log");
        std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", &record);
        // Reserve only an owned ephemeral loopback endpoint; no service thread until Start returns.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let remote = format!("http://{}/ag-ui", listener.local_addr().unwrap());
        let mut model = serde_json::json!({
            "provider":"openai", "login":"api-key", "apiKey":"synthetic-provider-key"
        });
        let mut choice = serde_json::json!({"id":"byo-url", "agentUrl":remote});
        let (expected_up, expected_image) = match case {
            "remote" | "remote-stale-image" => (
                "compose up -d --no-build --pull never postgres hub supervisor agent-computer agent-bot agent-langgraph",
                None,
            ),
            "anthropic-api" => {
                model = serde_json::json!({"provider":"anthropic", "login":"api-key", "apiKey":"synthetic-anthropic-key"});
                choice = serde_json::json!({"id":"langgraph"});
                ("compose --profile harness up -d --no-build --pull never postgres hub supervisor agent-computer agent-langgraph agent-harness", Some("agent-langgraph-agui"))
            }
            "compatible" => {
                model = serde_json::json!({"provider":"openai-compatible", "login":"endpoint", "baseUrl":"http://127.0.0.1:11434/v1", "model":"synthetic-model", "apiKey":""});
                ("compose up -d --no-build --pull never postgres hub supervisor agent-computer agent-bot agent-langgraph", None)
            }
            "installed" => {
                choice = serde_json::json!({"id":"langgraph"});
                ("compose --profile harness up -d --no-build --pull never postgres hub supervisor agent-computer agent-bot agent-langgraph agent-harness", Some("agent-langgraph-agui"))
            }
            "none" => {
                choice = serde_json::Value::Null;
                ("compose up -d --no-build --pull never postgres hub supervisor agent-computer agent-bot agent-langgraph", None)
            }
            "chatgpt-plan" => {
                model = serde_json::json!({"provider":"openai", "login":"plan", "token":"{\"refresh_token\":\"synthetic-plan\"}"});
                ("compose --profile harness up -d --no-build --pull never postgres hub supervisor agent-computer agent-harness", Some("agent-langgraph-agui"))
            }
            "claude-plan" => {
                model = serde_json::json!({"provider":"anthropic", "login":"plan", "token":"synthetic-claude-plan"});
                ("compose --profile harness up -d --no-build --pull never postgres hub supervisor agent-computer agent-harness", Some("agent-claude-sdk"))
            }
            _ => panic!("unknown test case"),
        };
        if case.ends_with("-plan") {
            std::fs::write(
                root.join(".env"),
                "MANAGED_AGENT_AG_UI_URL=http://127.0.0.1:4201/ag-ui\n",
            )
            .unwrap();
        }
        if case == "remote-stale-image" {
            std::fs::write(
                root.join(".env"),
                "PICKED_HARNESS_IMAGE=localhost/old-image@sha256:00\nPICKED_HARNESS_PORT=4206\n",
            )
            .unwrap();
        }
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .invoke_handler(tauri::generate_handler![start_stack, ask_the_bot])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let invoke = |command: &str, body: serde_json::Value| {
            tauri::test::get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: command.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(any(windows, target_os = "android")) {
                        "http://tauri.localhost"
                    } else {
                        "tauri://localhost"
                    }
                    .parse()
                    .unwrap(),
                    body: tauri::ipc::InvokeBody::Json(body),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.into(),
                },
            )
            .map(|body| body.deserialize::<serde_json::Value>().unwrap())
        };
        let prepared_choice: Option<harness::HarnessChoice> =
            serde_json::from_value(choice.clone()).unwrap();
        preparation::record(
            &root,
            prepared_choice.as_ref(),
            vec!["fixture-image".into()],
        )
        .unwrap();
        let problem = invoke("start_stack", serde_json::json!({
            "root":root, "apiUrl":"https://intelligence.example.test", "gatewayWsUrl":"wss://gateway.example.test",
            "apiKey":"synthetic-intelligence-key", "model":model, "harness":choice,
        })).expect_err("intentional migration barrier prevents host/DB startup");
        if case.ends_with("-plan") {
            // The chat-plan sign-ins were removed (docs/ark/04-llm-providers.md). Start refuses one in a
            // sentence, before it writes a setting or runs a service, so this case now says so.
            let said = problem["said"].as_str().unwrap_or_default();
            assert!(said.contains("cannot be connected by plan"), "{problem:?}");
            let commands = std::fs::read_to_string(&record).unwrap_or_default();
            assert!(
                !commands.contains(" up -d "),
                "nothing was started: {commands}"
            );
            return;
        }
        let commands = std::fs::read_to_string(&record).unwrap_or_default();
        assert!(
            problem["detail"]
                .as_str()
                .unwrap_or_default()
                .contains("synthetic migration barrier"),
            "{problem:?} {commands}"
        );
        let up: Vec<_> = commands
            .lines()
            .filter_map(|line| {
                let (_, command) = line.split_once('\t')?;
                command.contains(" up -d ").then_some(command)
            })
            .collect();
        assert_eq!(
            up,
            vec![expected_up],
            "case={case}, actual Start IPC commands:\n{commands}"
        );
        assert!(commands.contains("\tcompose run --rm --pull never migrate\n"));
        assert!(!root.join(".logs").exists(), "no host runtime was launched");
        let settings = openbot_env::read_already_set(
            &root.join(".env"),
            &[
                "TENANT_PACKAGE_DIR",
                "MANAGED_AGENT_AG_UI_URL",
                "PICKED_HARNESS_NAME",
                "PICKED_HARNESS_URL",
                "PICKED_HARNESS_KIND",
                "PICKED_HARNESS_IMAGE",
            ],
        )
        .unwrap();
        assert_eq!(
            settings.get("TENANT_PACKAGE_DIR").map(String::as_str),
            Some("../examples/fintech")
        );
        let bundled_url = settings
            .get("MANAGED_AGENT_AG_UI_URL")
            .map(String::as_str)
            .unwrap_or("");
        assert_eq!(
            bundled_url.is_empty(),
            !expected_up
                .split_whitespace()
                .any(|service| service == "agent-langgraph"),
            "case={case}, persisted advertisement must match actual Start services"
        );
        let mut asked = false;
        if case.starts_with("remote") || case == "compatible" {
            assert_eq!(settings.get("PICKED_HARNESS_URL"), Some(&remote));
            assert_eq!(
                settings.get("PICKED_HARNESS_KIND").map(String::as_str),
                Some("remote-ag-ui")
            );
            let server = TestServer::from_listener(listener,
                "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n\
                 data: {\"type\":\"TEXT_MESSAGE_CONTENT\",\"messageId\":\"m1\",\"delta\":\"D53-BYO-REMOTE-ANSWER\"}\n\n\
                 data: {\"type\":\"RUN_FINISHED\",\"threadId\":\"t1\",\"runId\":\"r1\"}\n\n");
            let answer = invoke(
                "ask_the_bot",
                serde_json::json!({"root":root,"question":"D53 remote IPC question"}),
            )
            .unwrap();
            let request = server.request();
            assert_eq!(answer, "D53-BYO-REMOTE-ANSWER");
            assert_eq!(request.path, "/ag-ui");
            assert!(request.body.contains("D53 remote IPC question"));
            assert!(request
                .headers
                .iter()
                .any(|line| line.starts_with("x-openbot-agent-token: ")));
            asked = true;
        } else if let Some(image) = expected_image {
            assert_eq!(
                settings.get("PICKED_HARNESS_IMAGE"),
                Some(&format!("localhost/{image}@sha256:00"))
            );
            assert_ne!(settings.get("PICKED_HARNESS_URL"), Some(&remote));
        } else {
            assert!(!settings.contains_key("PICKED_HARNESS_URL"));
        }
        println!(
            "D53_START_IPC={}",
            serde_json::json!({
                "case":case, "composeUp":up, "commands":commands, "intentionalMigrationBarrier":true,
                "publicSettings":settings,
                "defaultPackage":"../examples/fintech", "remoteEndpointPersistedAndConsumed":asked,
                "actualAskIpcResponse":asked.then_some("D53-BYO-REMOTE-ANSWER"),
                "noHostStartup":true, "nativeGui":false, "realEngineOrDatabase":false,
            })
        );
    }

    #[test]
    fn remote_harness_start_ipc_skips_local_service_and_asks_persisted_endpoint() {
        if crate::test_support::isolated_process(
            "tests::remote_harness_start_ipc_skips_local_service_and_asks_persisted_endpoint",
        ) {
            return;
        }
        harness_start_ipc_case("remote");
    }

    #[test]
    fn remote_harness_start_ipc_ignores_stale_local_image() {
        if crate::test_support::isolated_process(
            "tests::remote_harness_start_ipc_ignores_stale_local_image",
        ) {
            return;
        }
        harness_start_ipc_case("remote-stale-image");
    }

    #[test]
    fn installed_harness_start_ipc_keeps_local_service() {
        if crate::test_support::isolated_process(
            "tests::installed_harness_start_ipc_keeps_local_service",
        ) {
            return;
        }
        harness_start_ipc_case("installed");
    }

    #[test]
    fn no_harness_start_ipc_keeps_only_core_and_eligible_bundled_services() {
        if crate::test_support::isolated_process(
            "tests::no_harness_start_ipc_keeps_only_core_and_eligible_bundled_services",
        ) {
            return;
        }
        harness_start_ipc_case("none");
    }

    #[test]
    fn chatgpt_plan_start_is_refused() {
        if crate::test_support::isolated_process("tests::chatgpt_plan_start_is_refused") {
            return;
        }
        harness_start_ipc_case("chatgpt-plan");
    }

    #[test]
    fn claude_plan_start_is_refused() {
        if crate::test_support::isolated_process("tests::claude_plan_start_is_refused") {
            return;
        }
        harness_start_ipc_case("claude-plan");
    }

    #[test]
    fn anthropic_api_harness_start_ipc_advertises_eligible_bundled_agent() {
        if crate::test_support::isolated_process(
            "tests::anthropic_api_harness_start_ipc_advertises_eligible_bundled_agent",
        ) {
            return;
        }
        harness_start_ipc_case("anthropic-api");
    }

    #[test]
    fn compatible_harness_start_ipc_advertises_eligible_bundled_agent() {
        if crate::test_support::isolated_process(
            "tests::compatible_harness_start_ipc_advertises_eligible_bundled_agent",
        ) {
            return;
        }
        harness_start_ipc_case("compatible");
    }

    #[test]
    fn start_fails_when_required_compose_service_exited_before_host_startup() {
        if crate::test_support::isolated_process(
            "tests::start_fails_when_required_compose_service_exited_before_host_startup",
        ) {
            return;
        }
        let root = temp_root("openbot-dead-compose-start");
        write_installed_deployment(&root);
        let record = temp_root("openbot-dead-compose-record").join("commands.log");
        std::fs::create_dir_all(record.parent().expect("record parent")).unwrap();
        let _path = SerializedPath::set_only_with("docker", "dead-service");
        std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", &record);
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();

        let problem = tauri::async_runtime::block_on(start_stack_inner(
            app.handle().clone(),
            root.clone(),
            ChosenModel {
                provider: "openai".into(),
                login: "api-key".into(),
                api_key: Some("synthetic-openai-key".into()),
                base_url: None,
                container_base_url: None,
                model: None,
                saved: Some(false),
            },
            None,
        ))
        .expect_err("a dead required Compose service must fail Start");

        let commands = std::fs::read_to_string(&record).expect("command record");
        assert_eq!(
            problem.said, "Part of ArkAgent stopped during startup.",
            "problem={problem:?} commands={commands}"
        );
        assert_eq!(
            problem.detail.as_deref(),
            Some("agent-computer stopped: agent-computer died after boot")
        );
        println!("SLOT1B dead Compose Start proof:\nproblem={problem:?}\ncommands={commands}");
        assert!(
            commands.contains("\tversion --format {{.Server.APIVersion}}\n"),
            "{commands}"
        );
        assert!(commands.contains("\tcompose version\n"), "{commands}");
        assert!(commands.contains("\tcompose up -d --no-build --pull never postgres hub supervisor agent-computer agent-bot agent-langgraph\n"), "{commands}");
        assert!(
            commands.contains("\tcompose run --rm --pull never migrate\n"),
            "{commands}"
        );
        assert!(
            commands.contains("\tcompose ps -a --format {{.Service}}\t{{.State}}\n"),
            "{commands}"
        );
        assert!(
            commands.contains("\tcompose logs --tail 20 agent-computer\n"),
            "{commands}"
        );
        assert!(
            !root.join(".logs/server.log").exists(),
            "host processes must not spawn after dead service"
        );
        assert!(
            !root.join("node_modules").exists(),
            "dependency install must not run after dead service"
        );
        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(record.parent().expect("record parent"));
    }

    #[test]
    fn anthropic_start_does_not_raise_openai_only_agent_bot_or_fail_on_its_stale_exit() {
        if crate::test_support::isolated_process(
            "tests::anthropic_start_does_not_raise_openai_only_agent_bot_or_fail_on_its_stale_exit",
        ) {
            return;
        }
        let root = temp_root("openbot-anthropic-bot-selection-start");
        write_installed_deployment(&root);
        let record = temp_root("openbot-anthropic-bot-selection-record").join("commands.log");
        std::fs::create_dir_all(record.parent().expect("record parent")).unwrap();
        let _path = SerializedPath::set_only_with("docker", "anthropic");
        std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", &record);
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();

        let problem = tauri::async_runtime::block_on(start_stack_inner(
            app.handle().clone(),
            root.clone(),
            ChosenModel {
                provider: "anthropic".into(),
                login: "api-key".into(),
                api_key: Some("synthetic-anthropic-key".into()),
                base_url: None,
                container_base_url: None,
                model: None,
                saved: Some(false),
            },
            None,
        ))
        .expect_err("dead selected LangGraph service must fail Start");

        let commands = std::fs::read_to_string(&record).expect("command record");
        assert!(
            commands.contains(
                "\tcompose up -d --no-build --pull never postgres hub supervisor agent-computer agent-langgraph\n"
            ),
            "{commands}"
        );
        assert!(
            !commands
                .contains("compose up -d --no-build --pull never postgres hub supervisor agent-computer agent-bot"),
            "Anthropic Start must not target the OpenAI-only agent-bot: {commands}"
        );
        assert_eq!(problem.said, "Part of ArkAgent stopped during startup.");
        let detail = problem.detail.as_deref().unwrap_or_default();
        assert!(
            detail.contains("agent-langgraph stopped: langgraph died after boot"),
            "{detail}"
        );
        assert!(
            !detail.contains("agent-bot"),
            "stale, unrequested agent-bot exit must not fail this Anthropic Start: {detail}"
        );
        assert!(
            !commands.contains("\tcompose logs --tail 20 agent-bot\n"),
            "stale unrequested agent-bot should not get reported: {commands}"
        );
        assert!(
            commands.contains("\tcompose logs --tail 20 agent-langgraph\n"),
            "selected dead LangGraph service should get reported: {commands}"
        );
        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(record.parent().expect("record parent"));
    }

    #[test]
    fn ask_the_bot_uses_native_mastra_for_a_picked_mastra_harness() {
        let server = TestServer::new(
            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n\
             data: {\"type\":\"text-delta\",\"payload\":{\"text\":\"391\"}}\n\n\
             data: {\"type\":\"finish\",\"payload\":{\"stepResult\":{\"reason\":\"stop\"}}}\n\n",
        );
        let root = temp_root("openbot-mastra-ask");
        let answer = tauri::async_runtime::block_on(ask_the_bot_with_settings(
            root.clone(),
            "What is 17 times 23?".to_string(),
            std::collections::BTreeMap::from([
                ("PICKED_HARNESS_URL".to_string(), server.url.clone()),
                (
                    "PICKED_HARNESS_KIND".to_string(),
                    "remote-mastra".to_string(),
                ),
                ("PICKED_HARNESS_AGENT_ID".to_string(), "openbot".to_string()),
                (
                    "MANAGED_AGENT_TOKEN".to_string(),
                    "managed-token".to_string(),
                ),
            ]),
        ))
        .expect("answer");

        let request = server.request();
        assert_eq!(answer, "391");
        assert_eq!(request.path, "/api/agents/openbot/stream");
        assert!(
            request
                .headers
                .iter()
                .any(|line| line == "x-openbot-agent-token: managed-token"),
            "{:?}",
            request.headers
        );
        let body: serde_json::Value = serde_json::from_str(&request.body).expect("json body");
        assert_eq!(
            body.pointer("/messages/0/content").and_then(|v| v.as_str()),
            Some("What is 17 times 23?")
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn ask_the_bot_uses_the_picked_byo_ag_ui_endpoint_before_managed_fallback() {
        let server = TestServer::new(
            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n\
             data: {\"type\":\"TEXT_MESSAGE_CONTENT\",\"messageId\":\"m1\",\"delta\":\"391\"}\n\n\
             data: {\"type\":\"RUN_FINISHED\",\"threadId\":\"t1\",\"runId\":\"r1\"}\n\n",
        );
        let root = temp_root("openbot-byo-ask");
        let answer = tauri::async_runtime::block_on(ask_the_bot_with_settings(
            root.clone(),
            "What is 17 times 23?".to_string(),
            std::collections::BTreeMap::from([
                ("PICKED_HARNESS_URL".to_string(), server.url.clone()),
                (
                    "PICKED_HARNESS_KIND".to_string(),
                    "remote-ag-ui".to_string(),
                ),
                (
                    "MANAGED_AGENT_AG_UI_URL".to_string(),
                    "http://127.0.0.1:9/ag-ui".to_string(),
                ),
                (
                    "MANAGED_AGENT_TOKEN".to_string(),
                    "managed-token".to_string(),
                ),
            ]),
        ))
        .expect("answer");

        let request = server.request();
        assert_eq!(answer, "391");
        assert_eq!(request.path, "/");
        assert!(
            request
                .headers
                .iter()
                .any(|line| line == "x-openbot-agent-token: managed-token"),
            "{:?}",
            request.headers
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn ask_the_bot_keeps_body_read_errors_out_of_the_empty_answer_path() {
        let body = "data: {\"type\":\"TEXT_MESSAGE_CONTENT\",\"messageId\":\"m1\",\"delta\":\"391";
        let response = format!(
            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len() + 64
        );
        let server = TestServer::new(response);
        let root = temp_root("openbot-body-read-ask");

        let problem = tauri::async_runtime::block_on(ask_the_bot_with_settings(
            root.clone(),
            "What is 17 times 23?".to_string(),
            std::collections::BTreeMap::from([
                ("PICKED_HARNESS_URL".to_string(), server.url.clone()),
                (
                    "PICKED_HARNESS_KIND".to_string(),
                    "remote-ag-ui".to_string(),
                ),
                (
                    "MANAGED_AGENT_TOKEN".to_string(),
                    "managed-token".to_string(),
                ),
            ]),
        ))
        .expect_err("body read errors must propagate as real problems");

        assert!(
            problem
                .said
                .contains("The digital employee started answering and then stopped"),
            "{}",
            problem.said
        );
        let detail = problem.detail.as_deref().expect("body read detail");
        assert!(detail.contains("kind remote-ag-ui"), "{detail}");
        assert!(detail.contains(&server.url), "{detail}");
        assert!(detail.contains("HTTP 200 OK"), "{detail}");
        assert!(
            detail.contains("body") || detail.contains("error"),
            "{detail}"
        );
        let _ = server.request();
        let _ = std::fs::remove_dir_all(root);
    }

    /// Exercise the generated command and the settings writer/reader, with real loopback HTTP
    /// and a disposable external Compose executable. No model, engine or native GUI is started.
    #[test]
    fn ask_command_attributes_empty_answers_to_the_selected_endpoint() {
        const TEST: &str = "tests::ask_command_attributes_empty_answers_to_the_selected_endpoint";
        if crate::test_support::isolated_process(TEST) {
            return;
        }
        let path = SerializedPath::set_only_with("docker", "empty-answer");
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![ask_the_bot])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let mut failures = Vec::new();
        for case in [
            "byo",
            "installed-to-byo",
            "legacy",
            "unknown",
            "installed-ag-ui",
            "installed-mastra",
            "managed",
        ] {
            let root = temp_root(&format!("ask-provenance-{case}"));
            std::fs::create_dir_all(&root).unwrap();
            let record = root.join("commands.log");
            std::fs::write(&record, "").unwrap();
            std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", &record);
            let server = TestServer::new(
                "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n\
                 data: {\"type\":\"RUN_STARTED\",\"threadId\":\"t1\",\"runId\":\"r1\"}\n\n\
                 data: {\"type\":\"RUN_FINISHED\",\"threadId\":\"t1\",\"runId\":\"r1\"}\n\n",
            );
            let endpoint = format!("{}/ag-ui", server.url);
            let installed = openbot_env::PickedHarness::Installed {
                image: "localhost/synthetic-old-harness@sha256:00".into(),
                port: test_server_port(&server),
                name: "Installed fixture".into(),
                mastra: case == "installed-mastra",
                run_path: "/ag-ui".into(),
                remote_agent_id: "fixture-agent".into(),
            };
            let byo = openbot_env::PickedHarness::RemoteAgUi {
                url: format!("  {endpoint}  "),
                name: "An agent you already run".into(),
                remote_agent_id: String::new(),
            };
            let ports = openbot_env::Ports {
                langgraph: test_server_port(&server),
                ..Default::default()
            };
            let compose = |harness| {
                openbot_env::compose(
                    &openbot_env::Model {
                        credential: openbot_env::ModelCredential::OpenAi {
                            api_key: "synthetic-provider-key".into(),
                        },
                    },
                    &engine::EngineStatus {
                        engine: None,
                        address: None,
                        responding: false,
                        engine_socket: None,
                        detail: String::new(),
                    },
                    &ports,
                    &[],
                    harness,
                    &std::collections::BTreeMap::from([(
                        "MANAGED_AGENT_TOKEN".into(),
                        "synthetic-ask-token".into(),
                    )]),
                )
            };
            let file = root.join(".env");
            let write_settings = |values: &std::collections::BTreeMap<String, String>| {
                openbot_env::write(&file, values, &Default::default()).unwrap();
            };
            if ["installed-to-byo", "legacy", "unknown"].contains(&case) {
                write_settings(&compose(Some(&installed)));
            }
            write_settings(&compose(match case {
                "managed" => None,
                "installed-ag-ui" | "installed-mastra" => Some(&installed),
                _ => Some(&byo),
            }));
            // Simulate older/unknown metadata only after the real installed -> BYO writes. The
            // image/port remain stale, and KIND is the same as an installed AG-UI selection.
            if case == "legacy" {
                let text = std::fs::read_to_string(&file).unwrap();
                std::fs::write(
                    &file,
                    text.lines()
                        .filter(|line| !line.starts_with("PICKED_HARNESS_SOURCE="))
                        .collect::<Vec<_>>()
                        .join("\n"),
                )
                .unwrap();
            } else if case == "unknown" {
                write_settings(&std::collections::BTreeMap::from([(
                    "PICKED_HARNESS_SOURCE".into(),
                    "future-source".into(),
                )]));
            }
            let public_settings = openbot_env::read_already_set(
                &file,
                &[
                    "PICKED_HARNESS_URL",
                    "PICKED_HARNESS_KIND",
                    "PICKED_HARNESS_SOURCE",
                    "PICKED_HARNESS_IMAGE",
                    "PICKED_HARNESS_PORT",
                    "MANAGED_AGENT_AG_UI_URL",
                ],
            )
            .unwrap();
            let result = tauri::test::get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: "ask_the_bot".into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: if cfg!(any(windows, target_os = "android")) {
                        "http://tauri.localhost"
                    } else {
                        "tauri://localhost"
                    }
                    .parse()
                    .unwrap(),
                    body: tauri::ipc::InvokeBody::Json(
                        serde_json::json!({"root":root,"question":"F5499 endpoint provenance question"}),
                    ),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.into(),
                },
            );
            // Join the HTTP fixture and remove the private root before any result assertion.
            let request = server.request();
            let commands = std::fs::read_to_string(&record).unwrap();
            let problem = result.expect_err("completed stream without text is a Problem");
            let said = problem["said"].as_str().unwrap();
            let detail = problem["detail"].as_str().unwrap_or("");
            let local =
                case.starts_with("installed-") && case != "installed-to-byo" || case == "managed";
            let expected_service = if case == "managed" {
                "agent-langgraph"
            } else {
                "agent-harness"
            };
            let correct = if local {
                said.contains("That key was refused")
                    && detail.contains(expected_service)
                    && commands
                        .lines()
                        .filter(|line| line.contains("compose logs"))
                        .count()
                        == 1
                    && commands.contains(&format!("\tcompose logs --tail 40 {expected_service}\n"))
            } else {
                said.contains("selected endpoint")
                    && detail.contains(&endpoint)
                    && !said.contains("key was refused")
                    && !detail.contains("refused the key")
                    && commands.is_empty()
            };
            let request_correct = request.path
                == if case == "installed-mastra" {
                    "/api/agents/fixture-agent/stream"
                } else {
                    "/ag-ui"
                }
                && request.body.contains("F5499 endpoint provenance question")
                && request
                    .headers
                    .iter()
                    .any(|header| header == "x-openbot-agent-token: synthetic-ask-token");
            std::fs::remove_dir_all(&root).unwrap();
            println!(
                "F5499_ASK_IPC={}",
                serde_json::json!({
                    "case":case, "publicSettings":public_settings, "problem":problem, "commands":commands,
                    "requestPath":request.path, "requestBody":request.body, "syntheticTokenHeaderCorrect":request_correct,
                    "expectedBehavior":correct, "httpThreadJoined":true, "rootRemoved":!root.exists(),
                })
            );
            if !correct || !request_correct {
                failures.push(case);
            }
        }
        std::fs::remove_dir_all(path.bin()).unwrap();
        assert!(
            failures.is_empty(),
            "incorrect endpoint diagnostics: {failures:?}"
        );
    }

    #[test]
    fn ask_the_bot_uses_managed_log_for_managed_fallback_empty_answer() {
        if crate::test_support::isolated_process(
            "tests::ask_the_bot_uses_managed_log_for_managed_fallback_empty_answer",
        ) {
            return;
        }
        let _path = SerializedPath::set_with("docker", "empty-answer");
        let record = temp_root("openbot-managed-empty-answer-record").join("commands.log");
        std::fs::create_dir_all(record.parent().expect("record parent")).unwrap();
        std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", &record);
        let server = TestServer::new(
            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n\
             data: {\"type\":\"RUN_STARTED\",\"threadId\":\"t1\",\"runId\":\"r1\"}\n\n\
             data: {\"type\":\"RUN_FINISHED\",\"threadId\":\"t1\",\"runId\":\"r1\"}\n\n",
        );
        let root = temp_root("openbot-managed-empty-answer");
        std::fs::create_dir_all(&root).unwrap();

        let problem = tauri::async_runtime::block_on(ask_the_bot_with_settings(
            root.clone(),
            "What is 17 times 23?".to_string(),
            std::collections::BTreeMap::from([
                ("MANAGED_AGENT_AG_UI_URL".to_string(), server.url.clone()),
                (
                    "MANAGED_AGENT_TOKEN".to_string(),
                    "managed-token".to_string(),
                ),
            ]),
        ))
        .expect_err("empty managed answer must be diagnosed from managed digital employee logs");

        let request = server.request();
        assert_eq!(request.path, "/");
        assert!(
            problem.said.contains("That key was refused"),
            "{}",
            problem.said
        );
        let detail = problem.detail.as_deref().expect("managed log detail");
        assert!(
            detail.contains("agent-langgraph refused the key"),
            "{detail}"
        );
        let commands = std::fs::read_to_string(&record).expect("command record");
        assert!(
            commands
                .lines()
                .any(|line| line.ends_with("\tcompose logs --tail 40 agent-langgraph")),
            "{commands}"
        );
        assert!(
            !commands
                .lines()
                .any(|line| line.ends_with("\tcompose logs --tail 40 agent-harness")),
            "{commands}"
        );
        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(record.parent().expect("record parent"));
    }

    #[test]
    fn ask_the_bot_keeps_harness_log_for_picked_harness_empty_answer() {
        if crate::test_support::isolated_process(
            "tests::ask_the_bot_keeps_harness_log_for_picked_harness_empty_answer",
        ) {
            return;
        }
        let _path = SerializedPath::set_with("docker", "empty-answer");
        let record = temp_root("openbot-picked-empty-answer-record").join("commands.log");
        std::fs::create_dir_all(record.parent().expect("record parent")).unwrap();
        std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", &record);
        let server = TestServer::new(
            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n\
             data: {\"type\":\"RUN_STARTED\",\"threadId\":\"t1\",\"runId\":\"r1\"}\n\n\
             data: {\"type\":\"RUN_FINISHED\",\"threadId\":\"t1\",\"runId\":\"r1\"}\n\n",
        );
        let root = temp_root("openbot-picked-empty-answer");
        std::fs::create_dir_all(&root).unwrap();

        let problem = tauri::async_runtime::block_on(ask_the_bot_with_settings(
            root.clone(),
            "What is 17 times 23?".to_string(),
            std::collections::BTreeMap::from([
                ("PICKED_HARNESS_URL".to_string(), server.url.clone()),
                ("PICKED_HARNESS_SOURCE".to_string(), "installed".to_string()),
                (
                    "PICKED_HARNESS_KIND".to_string(),
                    "remote-ag-ui".to_string(),
                ),
                (
                    "MANAGED_AGENT_AG_UI_URL".to_string(),
                    "http://127.0.0.1:9/ag-ui".to_string(),
                ),
                (
                    "MANAGED_AGENT_TOKEN".to_string(),
                    "managed-token".to_string(),
                ),
            ]),
        ))
        .expect_err("picked harness empty answer must still be diagnosed from harness logs");

        let request = server.request();
        assert_eq!(request.path, "/");
        assert!(
            problem.said.contains("That key was refused"),
            "{}",
            problem.said
        );
        let detail = problem.detail.as_deref().expect("harness log detail");
        assert!(detail.contains("agent-harness refused the key"), "{detail}");
        let commands = std::fs::read_to_string(&record).expect("command record");
        assert!(
            commands
                .lines()
                .any(|line| line.ends_with("\tcompose logs --tail 40 agent-harness")),
            "{commands}"
        );
        assert!(
            !commands
                .lines()
                .any(|line| line.ends_with("\tcompose logs --tail 40 agent-langgraph")),
            "{commands}"
        );
        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(record.parent().expect("record parent"));
    }

    fn write_installed_deployment(root: &Path) {
        // The version this app was cut from: a deployment older than the app is refused at Start
        // until it is updated (see `deployment_release::behind_app`).
        let deployment_version = format!("v{}", deployment_release::APP_VERSION);
        let deployment_version = deployment_version.as_str();
        std::fs::create_dir_all(root.join("server")).unwrap();
        std::fs::create_dir_all(root.join("app")).unwrap();
        std::fs::create_dir_all(root.join("worker")).unwrap();
        std::fs::write(root.join("docker-compose.yml"), "services: {}\n").unwrap();
        std::fs::write(
            root.join("app/package.json"),
            r#"{"scripts":{"serve":"vite preview"}}"#,
        )
        .unwrap();
        // What a fetch of the release's own archive lays down: the page, already built.
        std::fs::create_dir_all(root.join("app/dist")).unwrap();
        std::fs::write(root.join("app/dist/index.html"), "<html>").unwrap();
        std::fs::write(
            root.join("app/dist").join(deployment::PREBUILT_MARKER),
            format!("{deployment_version}\n"),
        )
        .unwrap();
        let images = deployment::Images {
            version: deployment_version.into(),
            images: std::collections::BTreeMap::from([
                (
                    "server".into(),
                    deployment::Image {
                        reference: "localhost/openbot-server@sha256:00".into(),
                    },
                ),
                (
                    "hub".into(),
                    deployment::Image {
                        reference: "localhost/ark-hub@sha256:00".into(),
                    },
                ),
                (
                    "supervisor".into(),
                    deployment::Image {
                        reference: "localhost/openbot-supervisor@sha256:00".into(),
                    },
                ),
                (
                    "agent-computer".into(),
                    deployment::Image {
                        reference: "localhost/openbot-agent-computer@sha256:00".into(),
                    },
                ),
                (
                    "agent-bot".into(),
                    deployment::Image {
                        reference: "localhost/openbot-agent-bot@sha256:00".into(),
                    },
                ),
                (
                    "agent-langgraph".into(),
                    deployment::Image {
                        reference: "localhost/openbot-agent-langgraph@sha256:00".into(),
                    },
                ),
            ]),
        };
        std::fs::write(
            deployment::images_path(root),
            serde_json::to_string(&images).unwrap(),
        )
        .unwrap();
        deployment::record(root, deployment_version).unwrap();
        for package in ["", "server", "worker"] {
            std::fs::write(root.join(package).join("package.json"), "{}").unwrap();
        }
        std::fs::write(root.join("bun.lock"), "synthetic-lock").unwrap();
        preparation::record_dependencies(root, Path::new("bun")).unwrap();
        preparation::record(root, None, vec!["fixture-image".into()]).unwrap();
    }

    struct TestRequest {
        path: String,
        headers: Vec<String>,
        body: String,
    }

    struct TestServer {
        url: String,
        received: std::sync::mpsc::Receiver<TestRequest>,
        done: Option<std::thread::JoinHandle<()>>,
    }

    impl TestServer {
        fn new(response: impl Into<String>) -> Self {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
            Self::from_listener(listener, response)
        }

        fn from_listener(listener: std::net::TcpListener, response: impl Into<String>) -> Self {
            let response = response.into();
            let url = format!("http://{}", listener.local_addr().expect("addr"));
            let (sender, received) = std::sync::mpsc::channel();
            let done = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut request = Vec::new();
                let mut buffer = [0; 1024];
                loop {
                    let read = stream.read(&mut buffer).expect("read");
                    request.extend_from_slice(&buffer[..read]);
                    if request.windows(4).any(|window| window == b"\r\n\r\n") {
                        break;
                    }
                }
                let header_end = request
                    .windows(4)
                    .position(|window| window == b"\r\n\r\n")
                    .expect("headers")
                    + 4;
                let headers = String::from_utf8_lossy(&request[..header_end]).to_string();
                let content_length = headers
                    .lines()
                    .find_map(|line| {
                        let (name, value) = line.split_once(':')?;
                        name.eq_ignore_ascii_case("content-length")
                            .then(|| value.trim().parse::<usize>().expect("content length"))
                    })
                    .unwrap_or(0);
                while request.len() < header_end + content_length {
                    let read = stream.read(&mut buffer).expect("read body");
                    request.extend_from_slice(&buffer[..read]);
                }
                let mut lines = headers.lines();
                let path = lines
                    .next()
                    .and_then(|line| line.split_whitespace().nth(1))
                    .expect("path")
                    .to_string();
                let headers = lines
                    .filter(|line| !line.trim().is_empty())
                    .map(|line| line.to_ascii_lowercase())
                    .collect();
                let body =
                    String::from_utf8_lossy(&request[header_end..header_end + content_length])
                        .to_string();
                sender
                    .send(TestRequest {
                        path,
                        headers,
                        body,
                    })
                    .expect("send request");
                stream
                    .write_all(response.as_bytes())
                    .expect("write response");
            });
            Self {
                url,
                received,
                done: Some(done),
            }
        }

        fn request(mut self) -> TestRequest {
            let request = self.received.recv().expect("request");
            self.done.take().expect("thread").join().expect("join");
            request
        }
    }

    fn test_server_port(server: &TestServer) -> u16 {
        server
            .url
            .strip_prefix("http://127.0.0.1:")
            .expect("loopback url")
            .parse()
            .expect("port")
    }

    #[test]
    fn already_running_requires_selected_root_ownership_for_loopback_answer() {
        let root_a = temp_root("already-running-root-a");
        let root_b = temp_root("already-running-root-b");
        write_installed_deployment(&root_a);
        write_installed_deployment(&root_b);

        let server_a = TestServer::new("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
        let port_a = test_server_port(&server_a);
        assert!(
            !already_running_on(&root_a, port_a, |root, port| {
                assert_eq!(root, root_a.as_path());
                assert_eq!(port, port_a);
                Ok(false)
            }),
            "an answering shared port without selected-root ownership must not auto-adopt root A"
        );
        assert_eq!(server_a.request().path, "/api/capabilities");

        let server_b = TestServer::new("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
        let port_b = test_server_port(&server_b);
        assert!(already_running_on(&root_b, port_b, |root, port| {
            assert_eq!(root, root_b.as_path());
            assert_eq!(port, port_b);
            Ok(true)
        }));
        assert_eq!(server_b.request().path, "/api/capabilities");

        std::fs::remove_dir_all(root_a).unwrap();
        std::fs::remove_dir_all(root_b).unwrap();
    }

    #[test]
    fn already_running_returns_false_when_ownership_is_unproven() {
        let root = temp_root("already-running-unproven-root");
        write_installed_deployment(&root);
        let server = TestServer::new("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
        let port = test_server_port(&server);
        assert!(!already_running_on(&root, port, |_, _| {
            Err(Problem::with("ownership unavailable", "synthetic failure"))
        }));
        assert_eq!(server.request().path, "/api/capabilities");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    struct InitialHostFixture {
        base: PathBuf,
        root: PathBuf,
        bun: PathBuf,
        pids: std::cell::RefCell<Vec<u32>>,
    }

    #[cfg(unix)]
    impl InitialHostFixture {
        fn new(mode: &str) -> Self {
            use std::os::unix::fs::PermissionsExt;
            let base = temp_root("initial-host-launch");
            let root = base.join("deployment");
            std::fs::create_dir_all(&root).unwrap();
            for process in stack::HOST_PROCESSES {
                if mode == "first-fails"
                    || ((mode == "second-fails" || mode == "cleanup-refuses")
                        && process.name != "server")
                {
                    break;
                }
                std::fs::create_dir(root.join(process.cwd)).unwrap();
            }
            let bun = base.join("bun");
            // The production spawn boundary supplies cwd/argv/log files. Only the executable is
            // synthetic: one direct child with no network, engine, or credential access.
            std::fs::write(
                &bun,
                "#!/bin/sh\nprintf '%s' \"$$\" > child.pid\nexec /bin/sleep 60\n",
            )
            .unwrap();
            std::fs::set_permissions(&bun, std::fs::Permissions::from_mode(0o700)).unwrap();
            Self {
                base,
                root,
                bun,
                pids: std::cell::RefCell::new(Vec::new()),
            }
        }

        fn observe(&self, name: &str) {
            let path = self.root.join(name).join("child.pid");
            let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
            let pid = loop {
                if let Ok(text) = std::fs::read_to_string(&path) {
                    if let Ok(pid) = text.parse::<u32>() {
                        break pid;
                    }
                }
                assert!(std::time::Instant::now() < until, "child did not start");
                std::thread::sleep(std::time::Duration::from_millis(5));
            };
            self.pids.borrow_mut().push(pid);
        }

        fn alive(&self) -> Vec<u32> {
            self.pids
                .borrow()
                .iter()
                .copied()
                .filter(|pid| unsafe { libc::kill(*pid as i32, 0) } == 0)
                .collect()
        }
    }

    #[cfg(unix)]
    impl Drop for InitialHostFixture {
        fn drop(&mut self) {
            // Even an old-code regression failure must not orphan the fixture. waitpid first
            // proves this is still our direct, unreaped child; ECHILD never authorizes a signal.
            for pid in self.pids.get_mut() {
                if unsafe { libc::waitpid(*pid as i32, std::ptr::null_mut(), libc::WNOHANG) } == 0 {
                    unsafe {
                        libc::kill(*pid as i32, libc::SIGKILL);
                        libc::waitpid(*pid as i32, std::ptr::null_mut(), 0);
                    }
                }
            }
            if self.base.is_file() {
                std::fs::remove_file(&self.base).unwrap();
            } else {
                std::fs::remove_dir_all(&self.base).unwrap();
            }
        }
    }

    #[cfg(unix)]
    struct SupervisionFixture {
        host: InitialHostFixture,
        app: tauri::App<tauri::test::MockRuntime>,
        watcher: Option<std::thread::JoinHandle<()>>,
    }

    #[cfg(unix)]
    impl Drop for SupervisionFixture {
        fn drop(&mut self) {
            let shell = self.app.state::<Shell>();
            shell
                .generation
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            stop_held_process_handles(
                &mut shell
                    .children
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner),
            )
            .unwrap();
            *shell
                .root
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
            if let Some(watcher) = self.watcher.take() {
                watcher.join().unwrap();
            }
            eprintln!(
                "{}",
                serde_json::json!({"supervisionCleanup": self.host.root,
                "heldChildren": shell.children.lock().unwrap_or_else(std::sync::PoisonError::into_inner).len(), "watcherJoined": true})
            );
        }
    }

    #[cfg(unix)]
    fn failed_retry_keeps_survivor_supervised(failed_role: &str) {
        let host = InitialHostFixture::new("success");
        std::fs::write(
            &host.bun,
            "#!/bin/sh\nprintf '%s' \"$$\" > child.pid\nif [ -f fail ]; then exit 71; fi\nexec /bin/sleep 300\n",
        ).unwrap();
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .invoke_handler(tauri::generate_handler![start_stack])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let mut fixture = SupervisionFixture {
            host,
            app,
            watcher: None,
        };
        let shell = fixture.app.state::<Shell>();
        let setup = "tauri://localhost/failed-retry-setup";
        *shell.setup_url.lock().unwrap() = Some(setup.into());
        let attempt = StartAttempt::begin(&shell).unwrap();
        let generation = tauri::async_runtime::block_on(start_host_processes(
            &attempt,
            &fixture.host.root,
            &fixture.host.root.join(".logs"),
            &fixture.host.bun,
            &stack::Secrets::new(),
            |name| fixture.host.observe(name),
            |_| Ok(()),
        ))
        .unwrap();
        drop(attempt);
        fixture.watcher = Some(supervise_host_processes(
            fixture.app.handle().clone(),
            fixture.host.root.clone(),
            fixture.host.root.join(".logs"),
            fixture.host.bun.clone(),
            stack::Secrets::new(),
            generation,
            openbot_env::Ports::default(),
        ));
        // The actual watcher exhausts its actual budget and backoffs after this role fails.
        std::fs::write(fixture.host.root.join(failed_role).join("fail"), "").unwrap();
        {
            let mut children = shell.children.lock().unwrap();
            children
                .iter_mut()
                .find(|(name, _)| *name == failed_role)
                .unwrap()
                .1
                .kill()
                .unwrap();
        }
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(70);
        loop {
            if shell
                .last_failure
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|p| p.said.contains("could not be started again"))
                && window.url().unwrap().as_str() == setup
            {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "watcher did not produce recovery setup"
            );
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let survivor_pid = {
            let mut children = shell.children.lock().unwrap();
            assert!(!children.iter().any(|(name, _)| *name == failed_role));
            let (_, survivor) = children
                .iter_mut()
                .find(|(name, _)| *name == "worker")
                .unwrap();
            assert!(survivor.try_wait().unwrap().is_none());
            survivor.id()
        };
        // Deliberate invalid input rejects before saved-secret/deployment/engine access. This is
        // the generated production Start handler, after recovery has exposed ordinary Start.
        let problem = tauri::test::get_ipc_response(&window, tauri::webview::InvokeRequest {
            cmd: "start_stack".into(), callback: tauri::ipc::CallbackFn(0), error: tauri::ipc::CallbackFn(1),
            url: "tauri://localhost".parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(serde_json::json!({
                "root": fixture.host.root, "apiUrl": "https://intelligence.example.test",
                "gatewayWsUrl": "wss://gateway.example.test", "apiKey": "synthetic-unused-key",
                "model": {"provider": "synthetic-invalid-provider", "login": "api-key"}, "harness": null,
            })),
            headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.into(),
        }).expect_err("credential preflight must reject the synthetic provider");
        assert!(problem["said"]
            .as_str()
            .unwrap()
            .contains("synthetic-invalid-provider"));
        assert_eq!(
            shell.root.lock().unwrap().as_ref(),
            Some(&fixture.host.root)
        );
        assert!(!shell.starting.load(std::sync::atomic::Ordering::SeqCst));
        {
            let mut children = shell.children.lock().unwrap();
            let (_, survivor) = children
                .iter_mut()
                .find(|(name, _)| *name == "worker")
                .unwrap();
            assert_eq!(survivor.id(), survivor_pid);
            assert!(
                survivor.try_wait().unwrap().is_none(),
                "preflight unexpectedly reclaimed survivor"
            );
            survivor.kill().unwrap();
        }
        // A subsequent real child death must still cause the existing watcher to restart it.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        let replacement = loop {
            let replacement = shell
                .children
                .lock()
                .unwrap()
                .iter_mut()
                .find(|(name, child)| *name == "worker" && child.id() != survivor_pid)
                .and_then(|(_, child)| child.try_wait().unwrap().is_none().then_some(child.id()));
            if replacement.is_some()
                || fixture.watcher.as_ref().unwrap().is_finished()
                || std::time::Instant::now() >= deadline
            {
                break replacement;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        };
        eprintln!(
            "{}",
            serde_json::json!({
                "failedRole": failed_role, "recoveryUrl": window.url().unwrap().as_str(),
                "ipcError": problem, "survivorPid": survivor_pid, "replacementPid": replacement,
                "watcherRetired": fixture.watcher.as_ref().unwrap().is_finished(),
                "generationBefore": generation,
                "generationAfterPreflight": shell.generation.load(std::sync::atomic::Ordering::SeqCst),
            })
        );
        assert!(
            replacement.is_some(),
            "failed retry preflight abandoned the surviving host's watcher"
        );
    }

    #[cfg(unix)]
    #[test]
    fn worker_exhaustion_does_not_adopt_healthy_survivors() {
        if crate::test_support::isolated_process(
            "tests::worker_exhaustion_does_not_adopt_healthy_survivors",
        ) {
            return;
        }
        let host = InitialHostFixture::new("success");
        write_installed_deployment(&host.root);
        let source = host.base.join("worker-recovery-host.rs");
        std::fs::write(&source, r#"
use std::{fs,io::{Read,Write},net::TcpListener,time::Duration};
fn main() {
    let cwd=std::env::current_dir().unwrap();
    let role=cwd.file_name().unwrap().to_str().unwrap();
    fs::write("child.pid",std::process::id().to_string()).unwrap();
    let mut starts=fs::OpenOptions::new().create(true).append(true).open("starts.log").unwrap();
    writeln!(starts,"{}",std::process::id()).unwrap();
    if role=="worker" {
        loop {
            if cwd.join("fail").exists() { std::process::exit(71); }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    let port=match role { "server"=>3001,"app"=>3010,_=>panic!("unexpected role") };
    let listener=TcpListener::bind(("127.0.0.1",port)).unwrap();
    for stream in listener.incoming() {
        let mut stream=stream.unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let mut request=[0;2048];
        if stream.read(&mut request).unwrap_or(0)>0 {
            let _=stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        }
    }
}
"#).unwrap();
        crate::test_support::compile_fixture(&source, &host.bun);
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .invoke_handler(tauri::generate_handler![
                already_running,
                show_openbot,
                last_failure
            ])
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let mut fixture = SupervisionFixture {
            host,
            app,
            watcher: None,
        };
        let shell = fixture.app.state::<Shell>();
        let setup = "tauri://localhost/worker-recovery-setup";
        *shell.setup_url.lock().unwrap() = Some(setup.into());
        let attempt = StartAttempt::begin(&shell).unwrap();
        let logs = fixture.host.root.join(".logs");
        let wait_logs = logs.clone();
        let generation = tauri::async_runtime::block_on(start_host_processes(
            &attempt,
            &fixture.host.root,
            &logs,
            &fixture.host.bun,
            &stack::Secrets::new(),
            |name| fixture.host.observe(name),
            move |children| {
                stack::wait_until_answering(
                    children,
                    &wait_logs,
                    &stack::Ready {
                        api: 3001,
                        app: 3010,
                    },
                    std::time::Duration::from_secs(10),
                )
            },
        ))
        .unwrap();
        drop(attempt);
        fixture.watcher = Some(supervise_host_processes(
            fixture.app.handle().clone(),
            fixture.host.root.clone(),
            logs,
            fixture.host.bun.clone(),
            stack::Secrets::new(),
            generation,
            openbot_env::Ports::default(),
        ));
        std::fs::write(fixture.host.root.join("worker/fail"), "").unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(70);
        loop {
            if shell
                .last_failure
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|p| {
                    p.said.contains("(worker)") && p.said.contains("could not be started again")
                })
                && window.url().unwrap().as_str() == setup
            {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "worker did not exhaust actual restart budget"
            );
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(server_capabilities_answer(3001));
        assert!(stack::recorded_server_owns_port(&fixture.host.root, 3001).unwrap());
        assert!(stack::recorded_process_owns_port(&fixture.host.root, "app", 3010).unwrap());
        let invoke = |command: &str, body: serde_json::Value| {
            tauri::test::get_ipc_response(
                &window,
                tauri::webview::InvokeRequest {
                    cmd: command.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: tauri::ipc::InvokeBody::Json(body),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.into(),
                },
            )
            .map(|response| response.deserialize::<serde_json::Value>().unwrap())
        };
        let result = invoke(
            "already_running",
            serde_json::json!({"root":fixture.host.root}),
        )
        .unwrap()
        .as_bool()
        .unwrap();
        let children = shell.children.lock().unwrap();
        let survivors: Vec<_> = children
            .iter()
            .map(|(name, child)| (*name, child.id()))
            .collect();
        drop(children);
        let starts = std::fs::read_to_string(fixture.host.root.join("worker/starts.log")).unwrap();
        let failure = shell.last_failure.lock().unwrap().clone();
        println!(
            "WORKER_RECOVERY_PROOF={}",
            serde_json::json!({
                "root":fixture.host.root,"base":fixture.host.base,"generation":generation,
                "setupUrl":window.url().unwrap().as_str(),"alreadyRunning":result,
                "survivors":survivors,"workerStarts":starts,"failure":failure,
            })
        );
        assert_eq!(starts.lines().count(), supervise::MAX_RESTARTS as usize + 1);
        assert!(
            !result,
            "exhausted worker was automatically adopted through generated already_running IPC"
        );
        let notification = invoke("last_failure", serde_json::json!({})).unwrap();
        assert!(notification["said"].as_str().unwrap().contains("(worker)"));
        assert!(invoke("last_failure", serde_json::json!({}))
            .unwrap()
            .is_null());
        assert!(recovery_required(&shell, &fixture.host.root));
        let show_error = invoke("show_openbot", serde_json::json!({})).unwrap_err();
        assert!(show_error["said"]
            .as_str()
            .unwrap()
            .contains("needs recovery"));
        restore_window_on(fixture.app.handle(), &openbot_env::Ports::default());
        assert_eq!(window.url().unwrap().as_str(), setup);
        println!(
            "WORKER_RECOVERY_COMMANDS={}",
            serde_json::json!({
                "notification":notification,"generatedShowError":show_error,
                "recoveryAfterNoticeRead":true,"restoreUrl":window.url().unwrap().as_str(),
            })
        );
    }

    #[cfg(unix)]
    #[test]
    fn recovery_transient_worker_restart_does_not_require_recovery() {
        let host = InitialHostFixture::new("success");
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let mut fixture = SupervisionFixture {
            host,
            app,
            watcher: None,
        };
        let shell = fixture.app.state::<Shell>();
        let attempt = StartAttempt::begin(&shell).unwrap();
        let generation = tauri::async_runtime::block_on(start_host_processes(
            &attempt,
            &fixture.host.root,
            &fixture.host.root.join(".logs"),
            &fixture.host.bun,
            &stack::Secrets::new(),
            |name| fixture.host.observe(name),
            |_| Ok(()),
        ))
        .unwrap();
        drop(attempt);
        fixture.watcher = Some(supervise_host_processes(
            fixture.app.handle().clone(),
            fixture.host.root.clone(),
            fixture.host.root.join(".logs"),
            fixture.host.bun.clone(),
            stack::Secrets::new(),
            generation,
            openbot_env::Ports::default(),
        ));
        let original = {
            let mut children = shell.children.lock().unwrap();
            let (_, worker) = children
                .iter_mut()
                .find(|(name, _)| *name == "worker")
                .unwrap();
            worker.kill().unwrap();
            worker.id()
        };
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
        let replacement = loop {
            let replacement = shell
                .children
                .lock()
                .unwrap()
                .iter_mut()
                .find(|(name, child)| *name == "worker" && child.id() != original)
                .and_then(|(_, child)| child.try_wait().unwrap().is_none().then_some(child.id()));
            if let Some(pid) = replacement {
                break pid;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "transient worker was not restarted"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        assert!(!recovery_required(&shell, &fixture.host.root));
        assert!(shell.last_failure.lock().unwrap().is_none());
        println!(
            "WORKER_TRANSIENT_PROOF={}",
            serde_json::json!({"original":original,"replacement":replacement,"generation":generation,"recoveryRequired":false})
        );
    }

    #[cfg(unix)]
    #[test]
    fn recovery_ready_start_and_completed_stop_resolve_condition() {
        let host = InitialHostFixture::new("success");
        let shell = Shell::default();
        mark_recovery_required(&shell, &host.root, 0);
        *shell.last_failure.lock().unwrap() = Some(Problem::plain("worker exhausted"));
        assert!(recovery_required(&shell, &host.root));
        assert!(!recovery_required(&shell, &host.base.join("other")));
        let attempt = StartAttempt::begin(&shell).unwrap();
        tauri::async_runtime::block_on(start_host_processes(
            &attempt,
            &host.root,
            &host.root.join(".logs"),
            &host.bun,
            &stack::Secrets::new(),
            |name| host.observe(name),
            |_| Ok(()),
        ))
        .unwrap();
        drop(attempt);
        assert!(!recovery_required(&shell, &host.root));
        assert!(shell.last_failure.lock().unwrap().is_none());
        mark_recovery_required(&shell, &host.root, 0);
        assert!(
            stop_everything_with(&shell, &host.root, stack::stop_processes_under, |_| Err(
                "synthetic container cleanup refusal".into()
            ))
            .is_err()
        );
        assert!(
            recovery_required(&shell, &host.root),
            "failed Stop cannot resolve recovery"
        );
        stop_everything_with(&shell, &host.root, stack::stop_processes_under, |_| Ok(())).unwrap();
        assert!(!recovery_required(&shell, &host.root));
        assert!(host.alive().is_empty());
    }

    #[test]
    fn recovery_notice_consumption_and_failed_retry_preserve_gate() {
        let f = RestoreFixture::new();
        let setup = if cfg!(any(windows, target_os = "android")) {
            "http://tauri.localhost/recovery"
        } else {
            "tauri://localhost/recovery"
        };
        let app = f.app(&f.owned, setup);
        let shell = app.state::<Shell>();
        *shell.root.lock().unwrap() = Some(f.owned.clone());
        {
            let _startup = shell.startup.lock().unwrap();
            mark_recovery_required(&shell, &f.owned, 0);
        }
        *shell.last_failure.lock().unwrap() = Some(Problem::plain("worker exhausted"));
        assert!(last_failure(app.handle().clone()).is_some());
        assert!(last_failure(app.handle().clone()).is_none());
        assert!(recovery_required(&shell, &f.owned));
        write_quit_cleanup_notice(
            &f.owned,
            &["[exit] cleanup failed: Compose down failed: synthetic".into()],
        )
        .unwrap();
        let notice = last_failure(app.handle().clone()).expect("persisted Quit notice");
        assert_eq!(notice.said, "ArkAgent had trouble shutting down last time.");
        assert!(notice
            .detail
            .as_ref()
            .unwrap()
            .contains("containers stopped"));
        assert!(!quit_cleanup_notice_path(&f.owned).exists());
        assert!(
            recovery_required(&shell, &f.owned),
            "consuming the persisted notice cannot make survivors adoptable"
        );
        assert!(last_failure(app.handle().clone()).is_none());
        let window = app.get_webview_window("main").unwrap();
        let problem = tauri::test::get_ipc_response(&window, tauri::webview::InvokeRequest {
            cmd: "start_stack".into(), callback: tauri::ipc::CallbackFn(0), error: tauri::ipc::CallbackFn(1),
            url: setup.parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(serde_json::json!({
                "root": f.owned, "apiUrl": "https://intelligence.example.test",
                "gatewayWsUrl": "wss://gateway.example.test", "apiKey": "synthetic-unused-key",
                "model": {"provider": "synthetic-invalid-provider", "login": "api-key"}, "harness": null,
            })), headers: Default::default(), invoke_key: tauri::test::INVOKE_KEY.into(),
        }).expect_err("synthetic credential preflight must reject before store access");
        assert!(problem["said"]
            .as_str()
            .unwrap()
            .contains("synthetic-invalid-provider"));
        assert_eq!(
            shell.generation.load(std::sync::atomic::Ordering::SeqCst),
            0
        );
        assert!(recovery_required(&shell, &f.owned));
        assert!(
            owned_app_url(&f.owned, &f.ports).is_some(),
            "survivors must still answer"
        );
        assert!(show_openbot_on(app.handle().clone(), &f.ports, None).is_err());
        restore_window_on(app.handle(), &f.ports);
        assert_eq!(window.url().unwrap().as_str(), setup);
        // Reclaim may advance the active generation before a later Start failure. It still
        // cannot clear the recovery marker; only accepted readiness can do that.
        let attempt = StartAttempt::begin(&shell).unwrap();
        cleanup_before_start(app.handle(), &attempt, &f.owned, |_| Ok(0)).unwrap();
        assert!(recovery_required(&shell, &f.owned));
    }

    #[test]
    fn pending_quit_notice_blocks_restore_before_react_consumes_it() {
        let f = RestoreFixture::new();
        let setup = if cfg!(any(windows, target_os = "android")) {
            "http://tauri.localhost/recovery"
        } else {
            "tauri://localhost/recovery"
        };
        write_quit_cleanup_notice(
            &f.owned,
            &["[exit] cleanup failed: Compose down failed: synthetic".into()],
        )
        .unwrap();
        let app = f.app(&f.owned, setup);
        let shell = app.state::<Shell>();
        let window = app.get_webview_window("main").unwrap();
        assert!(
            owned_app_url(&f.owned, &f.ports).is_some(),
            "survivors must still answer before restore"
        );
        assert!(!recovery_required(&shell, &f.owned));

        restore_window_on(app.handle(), &f.ports);

        assert_eq!(window.url().unwrap().as_str(), setup);
        assert!(recovery_required(&shell, &f.owned));
        assert!(
            quit_cleanup_notice_path(&f.owned).exists(),
            "restore must not consume the persisted notice before React asks for it"
        );
        let notice = last_failure(app.handle().clone()).expect("persisted Quit notice");
        assert_eq!(notice.said, "ArkAgent had trouble shutting down last time.");
        assert!(notice
            .detail
            .as_ref()
            .unwrap()
            .contains("containers stopped"));
        assert!(!quit_cleanup_notice_path(&f.owned).exists());
        assert!(recovery_required(&shell, &f.owned));
    }

    #[test]
    fn quit_notice_sink_failure_marks_recovery_and_shows_setup() {
        let f = RestoreFixture::new();
        let setup = if cfg!(any(windows, target_os = "android")) {
            "http://tauri.localhost/recovery"
        } else {
            "tauri://localhost/recovery"
        };
        let app = f.app(&f.owned, setup);
        let shell = app.state::<Shell>();
        *shell.root.lock().unwrap() = Some(f.owned.clone());
        let window = app.get_webview_window("main").unwrap();
        window
            .navigate("http://127.0.0.1:3010/running".parse().unwrap())
            .unwrap();
        window.hide().unwrap();

        publish_quit_notice_failure(app.handle().clone(), "notice path is unavailable".into());

        assert!(recovery_required(&shell, &f.owned));
        let failure = last_failure(app.handle().clone()).expect("volatile sink failure");
        assert_eq!(
            failure.said,
            "ArkAgent could not record a shutdown problem."
        );
        assert!(failure
            .detail
            .as_ref()
            .unwrap()
            .contains("notice path is unavailable"));
        assert_eq!(window.url().unwrap().as_str(), setup);
        assert!(window.is_visible().unwrap());
    }

    #[test]
    fn recovery_publication_wins_over_restore_already_probing() {
        let f = RestoreFixture::new();
        let app = f.app(&f.owned, "tauri://localhost/recovery");
        std::fs::write(f.owned.join("pause-response"), "").unwrap();
        let restoring = app.handle().clone();
        let ports = openbot_env::Ports {
            server: f.ports.server,
            app: f.ports.app,
            ..Default::default()
        };
        let restore = std::thread::spawn(move || restore_window_on(&restoring, &ports));
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !f.owned.join("response-entered").exists() {
            assert!(
                std::time::Instant::now() < until,
                "restore did not reach owned responder"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        // The actual probe holds startup until its navigation completes. Exhaustion publication
        // uses that same lock, so it must follow the stale probe and leave setup as the destination.
        assert!(app.state::<Shell>().startup.try_lock().is_err());
        let recovering = app.handle().clone();
        let root = f.owned.clone();
        let recovery = std::thread::spawn(move || {
            let shell = recovering.state::<Shell>();
            let _startup = shell.startup.lock().unwrap();
            mark_recovery_required(&shell, &root, 0);
            show_setup(recovering.clone()).unwrap();
        });
        std::fs::remove_file(f.owned.join("pause-response")).unwrap();
        restore.join().unwrap();
        recovery.join().unwrap();
        assert_eq!(
            app.get_webview_window("main")
                .unwrap()
                .url()
                .unwrap()
                .as_str(),
            "tauri://localhost/recovery"
        );
        assert!(recovery_required(&app.state::<Shell>(), &f.owned));
    }

    #[cfg(unix)]
    #[test]
    fn failed_retry_after_server_exhaustion_keeps_survivor_supervised() {
        failed_retry_keeps_survivor_supervised("server");
    }

    #[cfg(unix)]
    #[test]
    fn failed_retry_after_app_exhaustion_keeps_survivor_supervised() {
        failed_retry_keeps_survivor_supervised("app");
    }

    #[cfg(unix)]
    fn initial_host_case(mode: &'static str) {
        let fixture = InitialHostFixture::new(mode);
        let shell = Shell::default();
        let attempt = StartAttempt::begin(&shell).unwrap();
        let result = tauri::async_runtime::block_on(start_host_processes(
            &attempt,
            &fixture.root,
            &fixture.root.join(".logs"),
            &fixture.bun,
            &stack::Secrets::new(),
            |name| {
                fixture.observe(name);
                if mode == "cleanup-refuses" {
                    // A real filesystem failure prevents both the second spawn and verification
                    // of the first child's deployment. No cleanup failure is mocked away.
                    std::fs::remove_dir_all(&fixture.base).unwrap();
                    std::fs::write(&fixture.base, b"blocked fixture parent").unwrap();
                }
            },
            move |_| match mode {
                "wait-fails" => Err("synthetic readiness failure".into()),
                "wait-panics" => panic!("synthetic readiness task panic"),
                "success" => Ok(()),
                _ => panic!("readiness must not run after a spawn failure"),
            },
        ));
        let alive = fixture.alive();
        eprintln!(
            "{}",
            serde_json::json!({
                "initialHostCase": mode,
                "spawned": fixture.pids.borrow().len(),
                "aliveAfterStart": alive,
                "heldAfterStart": shell.children.lock().unwrap().len(),
                "error": result.as_ref().err().map(|problem| &problem.said),
            })
        );
        if mode == "success" {
            assert!(result.is_ok(), "{result:?}");
            assert_eq!(alive.len(), 3);
            assert_eq!(stack::recorded_host_pids(&fixture.root).unwrap().len(), 3);
        } else {
            let problem = result.unwrap_err();
            let expected = match mode {
                "first-fails" => "could not start server:",
                "second-fails" | "cleanup-refuses" => "could not start app:",
                "wait-fails" => "synthetic readiness failure",
                "wait-panics" => "the wait did not run:",
                _ => unreachable!(),
            };
            if matches!(mode, "wait-fails" | "wait-panics") {
                assert!(
                    problem.said.contains("could not finish starting"),
                    "{problem:?}"
                );
                assert!(
                    problem
                        .detail
                        .as_deref()
                        .unwrap_or_default()
                        .starts_with(expected),
                    "{problem:?}"
                );
            } else {
                assert!(problem.said.starts_with(expected), "{problem:?}");
            }
            if mode == "cleanup-refuses" {
                assert_eq!(alive.len(), 1);
                assert_eq!(shell.children.lock().unwrap().len(), 1);
                assert_eq!(shell.root.lock().unwrap().as_ref(), Some(&fixture.root));
                assert!(
                    problem.detail.is_some(),
                    "cleanup failure must remain visible"
                );
                std::fs::remove_file(&fixture.base).unwrap();
                std::fs::create_dir_all(&fixture.root).unwrap();
            } else {
                assert!(
                    alive.is_empty(),
                    "failed Start left owned children alive: {alive:?}"
                );
                assert!(shell.children.lock().unwrap().is_empty());
                assert!(shell.root.lock().unwrap().is_none());
            }
        }
        if mode == "success" || mode == "cleanup-refuses" {
            retire_host_processes(&shell, &fixture.root, stack::stop_processes_under).unwrap();
            assert!(fixture.alive().is_empty());
            assert!(shell.children.lock().unwrap().is_empty());
            assert!(shell.root.lock().unwrap().is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn initial_start_stopped_during_readiness_cannot_publish_and_cleans_real_children() {
        use std::sync::{atomic::Ordering::SeqCst, Arc, Barrier};
        let fixture = InitialHostFixture::new("success");
        let shell = Arc::new(Shell::default());
        let entered = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let starter = {
            let (shell, root, bun, entered, release) = (
                shell.clone(),
                fixture.root.clone(),
                fixture.bun.clone(),
                entered.clone(),
                release.clone(),
            );
            std::thread::spawn(move || {
                let attempt = StartAttempt::begin(&shell).unwrap();
                tauri::async_runtime::block_on(start_host_processes(
                    &attempt,
                    &root,
                    &root.join(".logs"),
                    &bun,
                    &stack::Secrets::new(),
                    |_| {},
                    move |_| {
                        entered.wait();
                        release.wait();
                        Ok(())
                    },
                ))
            })
        };
        entered.wait();
        for process in stack::HOST_PROCESSES {
            fixture.observe(process.cwd);
        }
        assert_eq!(
            stack::recorded_host_pids(&fixture.root).unwrap().len(),
            stack::HOST_PROCESSES.len()
        );
        stop_everything_with(&shell, &fixture.root, stack::stop_processes_under, |_| {
            Ok(())
        })
        .unwrap();
        let stopped_generation = shell.generation.load(SeqCst);
        assert!(shell.children.lock().unwrap().is_empty());
        assert!(shell.root.lock().unwrap().is_none());
        release.wait();
        let result = starter.join().unwrap();
        let published = shell.children.lock().unwrap().len();
        let active_root = shell.root.lock().unwrap().clone();
        let completed_generation = shell.generation.load(SeqCst);
        let alive = fixture.alive();
        // The old-code run must also leave no fixture processes behind.
        retire_host_processes(&shell, &fixture.root, stack::stop_processes_under).unwrap();
        eprintln!(
            "{}",
            serde_json::json!({
                "stoppedGeneration": stopped_generation,
                "completedGeneration": completed_generation,
                "publishedAfterStop": published,
                "aliveAfterStartFinished": alive,
                "result": result.as_ref().err().map(|problem| &problem.said),
            })
        );
        assert!(
            result.is_err(),
            "Start succeeded after Stop completed: {result:?}"
        );
        assert_eq!(completed_generation, stopped_generation);
        assert_eq!(published, 0);
        assert!(active_root.is_none());
        assert!(
            alive.is_empty(),
            "cancelled Start leaked its children: {alive:?}"
        );
    }

    #[test]
    fn initial_start_cancelled_during_preparation_never_launches_hosts() {
        let shell = Shell::default();
        let attempt = StartAttempt::begin(&shell).unwrap();
        // Deployment/download or dependency preparation returns after Stop has completed.
        stop_everything_with(&shell, Path::new("unused-root"), |_| Ok(0), |_| Ok(())).unwrap();
        let problem = tauri::async_runtime::block_on(start_host_processes(
            &attempt,
            Path::new("unused-root"),
            Path::new("unused-logs"),
            Path::new("must-not-be-launched"),
            &stack::Secrets::new(),
            |_| panic!("cancelled preparation launched a host"),
            |_| panic!("cancelled preparation reached readiness"),
        ))
        .unwrap_err();
        assert_eq!(problem.said, StartAttempt::cancelled().said);
        assert!(shell.root.lock().unwrap().is_none());
        assert!(shell.children.lock().unwrap().is_empty());
        assert!(
            StartAttempt::begin(&shell).is_err(),
            "cancelled attempt is still unwinding"
        );
        drop(attempt);
        assert!(
            StartAttempt::begin(&shell).is_ok(),
            "a fresh Start can proceed after cleanup"
        );
    }

    #[test]
    fn initial_start_side_effects_serialize_with_stop_and_quit_cleanup() {
        use std::sync::Arc;
        for quitting in [false, true] {
            let shell = Arc::new(Shell::default());
            let attempt = StartAttempt::begin(&shell).unwrap();
            let startup = attempt.lock_current().unwrap();
            let (sent, completed) = std::sync::mpsc::channel();
            let stopper = {
                let shell = shell.clone();
                std::thread::spawn(move || {
                    let cleanup = |_: &Path| Ok(0);
                    let down = |_: &Path| {
                        sent.send(()).unwrap();
                        Ok(())
                    };
                    if quitting {
                        assert!(
                            exit_cleanup_with(&shell, Path::new("unused-root"), cleanup, down)
                                .is_empty()
                        );
                    } else {
                        stop_everything_with(&shell, Path::new("unused-root"), cleanup, down)
                            .unwrap();
                    }
                })
            };
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            while attempt.require_current().is_ok() {
                assert!(
                    std::time::Instant::now() < deadline,
                    "shutdown did not invalidate Start"
                );
                std::thread::yield_now();
            }
            assert!(attempt.require_current().is_err());
            let cleanup_waited = matches!(
                completed.try_recv(),
                Err(std::sync::mpsc::TryRecvError::Empty)
            );
            drop(startup);
            completed
                .recv_timeout(std::time::Duration::from_secs(5))
                .unwrap();
            stopper.join().unwrap();
            assert!(
                cleanup_waited,
                "shutdown completed before the startup side effect released its lock"
            );
            assert!(
                attempt.lock_current().is_err(),
                "a cancelled Start resumed a side effect"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn initial_host_second_spawn_failure_cleans_the_real_first_child() {
        initial_host_case("second-fails");
    }

    #[cfg(unix)]
    #[test]
    fn initial_host_first_spawn_failure_never_waits_or_publishes() {
        initial_host_case("first-fails");
    }

    #[cfg(unix)]
    #[test]
    fn initial_host_success_records_then_stops_all_children() {
        initial_host_case("success");
    }

    #[cfg(unix)]
    #[test]
    fn initial_host_readiness_failure_preserves_error_and_cleans_children() {
        initial_host_case("wait-fails");
    }

    #[cfg(unix)]
    #[test]
    fn initial_host_wait_panic_keeps_children_available_for_cleanup() {
        initial_host_case("wait-panics");
    }

    #[cfg(unix)]
    #[test]
    fn initial_host_cleanup_refusal_keeps_original_error_and_stop_ownership() {
        initial_host_case("cleanup-refuses");
    }

    #[cfg(unix)]
    #[test]
    fn failed_host_recording_retires_children_and_preserves_recording_failure() {
        let root = temp_root("failed-recording-lifecycle");
        std::fs::create_dir_all(&root).unwrap();
        let worker = std::process::Command::new("/bin/sleep")
            .arg("60")
            .current_dir(&root)
            .spawn()
            .unwrap();
        let children = vec![("bogus", worker)];
        let shell = Shell::default();
        let attempt = StartAttempt::begin(&shell).unwrap();
        let result = finish_host_start(&attempt, &root, children, Ok(())).unwrap_err();
        assert_eq!(
            result.said,
            "ArkAgent could not verify its host process ownership."
        );
        assert!(
            result
                .detail
                .as_deref()
                .is_some_and(|detail| detail.contains("invalid host launch bogus")),
            "{result:?}"
        );
        assert!(shell.children.lock().unwrap().is_empty());
        assert!(shell.root.lock().unwrap().is_none());
        assert_eq!(
            shell.generation.load(std::sync::atomic::Ordering::SeqCst),
            1
        );
        assert!(
            !restart_host_process_with(&shell, &root, "worker", 0, || panic!(
                "failed recording attempt restarted"
            ))
            .unwrap()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn failed_host_recording_keeps_root_and_handles_when_forced_cleanup_fails() {
        let root = temp_root("failed-recording-stubborn-child");
        std::fs::create_dir_all(&root).unwrap();
        let child = std::process::Command::new("/bin/sleep")
            .arg("60")
            .current_dir(&root)
            .spawn()
            .unwrap();
        let pid = child.id();
        let mut children = vec![("server", child)];
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(root.clone());
        let result = cleanup_after_host_recording_failure(
            &shell,
            &root,
            &mut children,
            Problem::with("recording failed", "recording detail"),
            |_, _| {
                Err(Problem::with(
                    "normal cleanup failed",
                    "normal cleanup detail",
                ))
            },
            |_| {
                Err(Problem::with(
                    "forced cleanup failed",
                    "forced cleanup detail",
                ))
            },
        )
        .unwrap_err();

        assert_eq!(result.said, "recording failed");
        let detail = result.detail.as_deref().unwrap_or_default();
        assert!(detail.contains("recording detail"), "{detail}");
        assert!(detail.contains("normal cleanup detail"), "{detail}");
        assert!(detail.contains("forced cleanup detail"), "{detail}");
        assert_eq!(shell.root.lock().unwrap().as_deref(), Some(root.as_path()));
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].1.id(), pid);
        for (_, child) in children.iter_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn failed_host_recording_clears_root_and_handles_when_forced_cleanup_succeeds() {
        let root = temp_root("failed-recording-forced-cleanup");
        std::fs::create_dir_all(&root).unwrap();
        let child = std::process::Command::new("/bin/sleep")
            .arg("60")
            .current_dir(&root)
            .spawn()
            .unwrap();
        let mut children = vec![("server", child)];
        let shell = Shell::default();
        *shell.root.lock().unwrap() = Some(root.clone());
        let result = cleanup_after_host_recording_failure(
            &shell,
            &root,
            &mut children,
            Problem::with("recording failed", "recording detail"),
            |_, _| {
                Err(Problem::with(
                    "normal cleanup failed",
                    "normal cleanup detail",
                ))
            },
            |children| {
                for (_, child) in children.iter_mut() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
                children.clear();
                Ok(())
            },
        )
        .unwrap_err();

        assert_eq!(result.said, "recording failed");
        let detail = result.detail.as_deref().unwrap_or_default();
        assert!(detail.contains("recording detail"), "{detail}");
        assert!(detail.contains("normal cleanup detail"), "{detail}");
        assert!(!detail.contains("forced cleanup"), "{detail}");
        assert!(shell.root.lock().unwrap().is_none());
        assert!(children.is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn failed_readiness_retires_children_and_preserves_original_failure() {
        let root = temp_root("failed-readiness-lifecycle");
        std::fs::create_dir_all(&root).unwrap();
        let mut failed = std::process::Command::new("/bin/sh")
            .args(["-c", "exit 71"])
            .spawn()
            .unwrap();
        failed.wait().unwrap();
        let worker = std::process::Command::new("/bin/sleep")
            .arg("60")
            .current_dir(&root)
            .spawn()
            .unwrap();
        let mut children = vec![("server", failed), ("worker", worker)];
        let original = stack::wait_until_answering(
            &mut children,
            &root,
            &stack::Ready { api: 0, app: 0 },
            std::time::Duration::from_secs(1),
        )
        .unwrap_err();
        let shell = Shell::default();
        let attempt = StartAttempt::begin(&shell).unwrap();
        let result =
            finish_host_start(&attempt, &root, children, Err(original.clone())).unwrap_err();
        assert_eq!(result.said, original);
        assert!(result.detail.is_none());
        assert!(shell.children.lock().unwrap().is_empty());
        assert!(shell.root.lock().unwrap().is_none());
        assert_eq!(
            shell.generation.load(std::sync::atomic::Ordering::SeqCst),
            1
        );
        assert!(
            !restart_host_process_with(&shell, &root, "server", 0, || panic!(
                "failed attempt restarted"
            ))
            .unwrap()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn stop_serializes_with_a_restart_already_inside_spawn() {
        use std::sync::{atomic::Ordering::SeqCst, Arc, Barrier};
        let root = temp_root("restart-stop-barrier");
        std::fs::create_dir_all(&root).unwrap();
        let shell = Arc::new(Shell::default());
        *shell.root.lock().unwrap() = Some(root.clone());
        shell.generation.store(1, SeqCst);
        let entered = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let restart = {
            let (shell, root, entered, release) = (
                shell.clone(),
                root.clone(),
                entered.clone(),
                release.clone(),
            );
            std::thread::spawn(move || {
                restart_host_process_with(&shell, &root, "server", 1, || {
                    entered.wait();
                    release.wait();
                    std::process::Command::new("/bin/sleep")
                        .arg("60")
                        .current_dir(&root)
                        .spawn()
                })
            })
        };
        entered.wait();
        let (sent, completed) = std::sync::mpsc::channel();
        let stop = {
            let (shell, root) = (shell.clone(), root.clone());
            std::thread::spawn(move || {
                let result =
                    stop_everything_with(&shell, &root, stack::stop_processes_under, |_| Ok(()));
                sent.send(()).unwrap();
                result
            })
        };
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while shell.generation.load(SeqCst) == 1 {
            assert!(std::time::Instant::now() < deadline);
            std::thread::yield_now();
        }
        assert!(matches!(
            completed.try_recv(),
            Err(std::sync::mpsc::TryRecvError::Empty)
        ));
        release.wait();
        assert!(!restart.join().unwrap().unwrap());
        stop.join().unwrap().unwrap();
        assert!(shell.children.lock().unwrap().is_empty());
        assert!(shell.root.lock().unwrap().is_none());
        assert!(
            !restart_host_process_with(&shell, &root, "server", 1, || panic!(
                "retired restart spawned"
            ))
            .unwrap()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_retry_cleanup_retires_generation_and_retains_selected_root() {
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let shell = app.state::<Shell>();
        let root = temp_root("retry-cleanup-failure");
        *shell.root.lock().unwrap() = Some(root.clone());
        shell
            .generation
            .store(4, std::sync::atomic::Ordering::SeqCst);
        let attempt = StartAttempt::begin(&shell).unwrap();
        let _startup = attempt.lock_current().unwrap();
        assert_eq!(
            shell.generation.load(std::sync::atomic::Ordering::SeqCst),
            4
        );
        assert!(
            StartAttempt::begin(&shell).is_err(),
            "replacement Starts must remain serialized"
        );
        let problem = cleanup_before_start(
            app.handle(),
            &attempt,
            Path::new("unused-fallback"),
            |selected| {
                assert_eq!(selected, root);
                Err(Problem::plain("synthetic cleanup refused"))
            },
        )
        .unwrap_err();
        assert_eq!(problem.said, "synthetic cleanup refused");
        assert!(
            attempt.require_current().is_ok(),
            "reclaim must not cancel its own Start"
        );
        assert_eq!(
            shell.generation.load(std::sync::atomic::Ordering::SeqCst),
            5
        );
        assert_eq!(shell.root.lock().unwrap().as_ref(), Some(&root));
        assert!(
            !restart_host_process_with(&shell, &root, "server", 4, || panic!(
                "old generation resumed"
            ))
            .unwrap()
        );
    }

    fn temp_root(name: &str) -> PathBuf {
        static NEXT_TEMP_ROOT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let next = NEXT_TEMP_ROOT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let mut path = std::env::temp_dir();
        path.push(format!("{name}-{}-{next}", std::process::id()));
        let _ = std::fs::remove_dir_all(&path);
        path
    }

    struct SerializedPath {
        previous: Option<std::ffi::OsString>,
        previous_record: Option<std::ffi::OsString>,
        bin: PathBuf,
        _guard: std::sync::MutexGuard<'static, ()>,
    }

    impl SerializedPath {
        fn set() -> Self {
            Self::set_with("docker", "shutdown")
        }

        fn set_with(binary: &str, scenario: &str) -> Self {
            Self::set_with_path(binary, scenario, true)
        }

        fn set_only_with(binary: &str, scenario: &str) -> Self {
            Self::set_with_path(binary, scenario, false)
        }

        fn set_with_path(binary: &str, scenario: &str, inherit_path: bool) -> Self {
            static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
            let guard = LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let previous = std::env::var_os("PATH");
            let previous_record = std::env::var_os("OPENBOT_TEST_ENGINE_RECORD");
            let bin = temp_root("openbot-fake-engine-bin");
            std::fs::create_dir_all(&bin).unwrap();
            Self::write_binary_under(&bin, binary, scenario);
            Self::write_binary_under(&bin, "bun", "runtime");
            let mut path = std::ffi::OsString::from(bin.clone());
            if inherit_path {
                if let Some(previous) = previous.as_ref().filter(|previous| !previous.is_empty()) {
                    path.push(if cfg!(windows) { ";" } else { ":" });
                    path.push(previous);
                }
            }
            #[cfg(windows)]
            if !inherit_path {
                // Start saves synthetic credentials through DPAPI. Keep its OS interpreter
                // available without exposing real engines from the inherited developer PATH.
                let system_root = std::env::var_os("SystemRoot")
                    .filter(|root| !root.is_empty())
                    .expect("Windows fixtures require SystemRoot to locate Windows PowerShell");
                path.push(";");
                path.push(
                    PathBuf::from(system_root)
                        .join("System32")
                        .join("WindowsPowerShell")
                        .join("v1.0"),
                );
            }
            std::env::set_var("PATH", path);
            Self {
                previous,
                previous_record,
                bin,
                _guard: guard,
            }
        }

        fn bin(&self) -> &Path {
            &self.bin
        }

        fn write_binary(&self, name: &str, scenario: &str) {
            Self::write_binary_under(&self.bin, name, scenario);
        }

        fn write_binary_under(bin: &Path, name: &str, scenario: &str) {
            let source = bin.join(format!("{name}.rs"));
            std::fs::write(
                &source,
                format!(
                    "const SCENARIO: &str = {scenario:?};\n{}",
                    include_str!("../tests/fixtures/engine.rs")
                ),
            )
            .unwrap();
            let binary = bin.join(if cfg!(windows) && !name.ends_with(".exe") {
                format!("{name}.exe")
            } else {
                name.to_string()
            });
            crate::test_support::compile_fixture(&source, &binary);
        }
    }

    impl Drop for SerializedPath {
        fn drop(&mut self) {
            if let Some(previous) = &self.previous {
                std::env::set_var("PATH", previous);
            } else {
                std::env::remove_var("PATH");
            }
            if let Some(previous) = &self.previous_record {
                std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", previous);
            } else {
                std::env::remove_var("OPENBOT_TEST_ENGINE_RECORD");
            }
        }
    }

    fn fake_engine(record: &Path) -> engine::Address {
        std::fs::create_dir_all(record.parent().expect("record parent")).unwrap();
        std::env::set_var("OPENBOT_TEST_ENGINE_RECORD", record);
        engine::Address::new(engine::Engine::Docker, None)
    }

    fn assert_compose_down_ran_under(record: &Path, root: &Path) {
        let root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        let lines = std::fs::read_to_string(record).expect("command record");
        assert!(
            lines.lines().any(|line| line
                == format!(
                    "{}\tcompose -f docker-compose.yml --profile harness down",
                    root.display()
                )),
            "{lines}"
        );
    }
    /// Real loopback responder in a separate process, so root/PID ownership checks use the same
    /// OS inventory as production. The Tauri mock replaces only the window, never the HTTP/PID path.
    struct RestoreFixture {
        base: PathBuf,
        selected: PathBuf,
        owned: PathBuf,
        child: std::process::Child,
        app_child: std::process::Child,
        app_descendant_pid: Option<u32>,
        ports: openbot_env::Ports,
    }

    impl RestoreFixture {
        fn new() -> Self {
            Self::with_app_descendant(false)
        }

        fn with_app_descendant(descendant: bool) -> Self {
            let base = temp_root("restore-owned-loopback");
            let selected = base.join("selected");
            let owned = base.join("owned");
            write_installed_deployment(&selected);
            write_installed_deployment(&owned);
            let source = base.join("listener.rs");
            std::fs::write(&source, r#"
use std::io::{Read, Write};
use std::net::TcpListener;
fn serve(listener: TcpListener) {
    for stream in listener.incoming() {
        let mut stream = stream.unwrap();
        stream.set_read_timeout(Some(std::time::Duration::from_secs(2))).unwrap();
        let mut request = [0; 2048];
        if stream.read(&mut request).unwrap_or(0) > 0 {
            if std::path::Path::new("pause-response").exists() {
                std::fs::write("response-entered", "").unwrap();
                while std::path::Path::new("pause-response").exists() {
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
            }
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
        }
    }
}
fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("--parent") {
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .arg("--record-pid").arg(&args[2]).stdin(std::process::Stdio::null()).spawn().unwrap();
        let mut stop = [0; 1];
        let _ = std::io::stdin().read(&mut stop);
        let _ = child.kill();
        let _ = child.wait();
        return;
    }
    if args.get(1).map(String::as_str) == Some("--record-pid") {
        std::fs::write(&args[2], std::process::id().to_string()).unwrap();
    }
    let api = TcpListener::bind("127.0.0.1:0").unwrap();
    let app = TcpListener::bind("127.0.0.1:0").unwrap();
    println!("{} {}", api.local_addr().unwrap().port(), app.local_addr().unwrap().port());
    std::io::stdout().flush().unwrap();
    std::thread::spawn(move || serve(api));
    serve(app);
}
"#).unwrap();
            let binary = base.join(if cfg!(windows) {
                "listener.exe"
            } else {
                "listener"
            });
            crate::test_support::compile_fixture(&source, &binary);
            let mut child = std::process::Command::new(&binary)
                .current_dir(&owned)
                .stdout(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            let mut line = String::new();
            std::io::BufRead::read_line(
                &mut std::io::BufReader::new(child.stdout.take().unwrap()),
                &mut line,
            )
            .unwrap();
            let numbers: Vec<u16> = line
                .split_whitespace()
                .map(|n| n.parse().unwrap())
                .collect();
            let mut app_command = std::process::Command::new(&binary);
            let descendant_file = base.join("app-listener.pid");
            if descendant {
                app_command.arg("--parent").arg(&descendant_file);
            }
            let mut app_child = app_command
                .stdin(std::process::Stdio::piped())
                .current_dir(&owned)
                .stdout(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            let mut app_line = String::new();
            std::io::BufRead::read_line(
                &mut std::io::BufReader::new(app_child.stdout.take().unwrap()),
                &mut app_line,
            )
            .unwrap();
            let app_numbers: Vec<u16> = app_line
                .split_whitespace()
                .map(|n| n.parse().unwrap())
                .collect();
            let app_descendant_pid = descendant.then(|| {
                std::fs::read_to_string(descendant_file)
                    .unwrap()
                    .parse()
                    .unwrap()
            });
            let fixture = Self {
                base,
                selected,
                owned,
                child,
                app_child,
                app_descendant_pid,
                ports: openbot_env::Ports {
                    server: numbers[0],
                    app: app_numbers[1],
                    ..Default::default()
                },
            };
            stack::record_host_processes(
                &fixture.owned,
                &[
                    ("server", fixture.child.id()),
                    ("app", fixture.app_child.id()),
                ],
            )
            .unwrap();
            fixture
        }

        fn app(&self, root: &Path, setup: &str) -> tauri::App<tauri::test::MockRuntime> {
            let shell = Shell::default();
            remember_selected_root(&shell, root);
            *shell.setup_url.lock().unwrap() = Some(setup.into());
            let app = tauri::test::mock_builder()
                .manage(shell)
                .invoke_handler(tauri::generate_handler![start_stack])
                .build(tauri::test::mock_context(tauri::test::noop_assets()))
                .unwrap();
            let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
                .build()
                .unwrap();
            window
                .navigate("http://127.0.0.1:9/stale-page".parse().unwrap())
                .unwrap();
            app
        }
    }

    impl Drop for RestoreFixture {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
            if self.app_descendant_pid.is_some() {
                // Dropping the pipe asks the fixture launcher to kill and reap its own child.
                drop(self.app_child.stdin.take());
            } else {
                let _ = self.app_child.kill();
            }
            let _ = self.app_child.wait();
            let _ = std::fs::remove_dir_all(&self.base);
        }
    }

    #[cfg(windows)]
    #[test]
    fn restricted_engine_path_keeps_windows_credential_storage_available() {
        if crate::test_support::isolated_process(
            "tests::restricted_engine_path_keeps_windows_credential_storage_available",
        ) {
            return;
        }
        let path = SerializedPath::set_only_with("docker", "shutdown");
        let root = temp_root("openbot-restricted-path-credential-store");
        std::fs::create_dir_all(&root).unwrap();
        let saved = openbot_desktop_lib::vault::remember(
            &root,
            "OPENAI_API_KEY",
            "synthetic-path-regression-key",
        );
        std::fs::remove_dir_all(&root).expect("remove owned credential fixture");
        std::fs::remove_dir_all(path.bin()).expect("remove owned engine fixture");
        saved.expect("restricted engine PATH must retain Windows protected-storage support");
    }

    #[test]
    fn fixture_compilation_works_while_engine_path_is_replaced() {
        if crate::test_support::isolated_process(
            "tests::fixture_compilation_works_while_engine_path_is_replaced",
        ) {
            return;
        }
        let path = SerializedPath::set_only_with("docker", "shutdown");
        path.write_binary("provider", "compose-provider");
        let binary = path.bin().join(if cfg!(windows) {
            "provider.exe"
        } else {
            "provider"
        });
        let output = std::process::Command::new(binary).output().unwrap();
        assert!(output.status.success());
        assert!(String::from_utf8_lossy(&output.stdout)
            .contains("Docker Compose version disposable-provider"));
    }

    fn setup_navigation_config() -> tauri::utils::config::Config {
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap()
    }

    /// DT Lab (#109, v0.1.48): a download in the window was saved silently into the working folder.
    /// A download handler can only be given to a window as it is built, so the shell builds the
    /// main window itself, from the same configuration, rather than letting Tauri build it first.
    #[test]
    fn the_main_window_is_built_by_the_shell_so_its_downloads_are_handled() {
        let config = setup_navigation_config();
        assert!(!config.app.windows[0].create);
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().app.windows = config.app.windows.clone();
        let app = tauri::test::mock_builder()
            .manage(Shell::default())
            .build(context)
            .unwrap();
        assert!(app.get_webview_window("main").is_none());
        build_main_window(app.handle()).unwrap();
        assert_eq!(app.get_webview_window("main").unwrap().label(), "main");
    }

    #[test]
    fn setup_navigation_bundled_destination_uses_platform_scheme_and_ignores_dev_server() {
        let mut config = setup_navigation_config();
        for (windows, https, expected) in [
            (false, false, "tauri://localhost/"),
            (false, true, "tauri://localhost/"),
            (true, false, "http://tauri.localhost/"),
            (true, true, "https://tauri.localhost/"),
        ] {
            config.app.windows[0].use_https_scheme = https;
            assert_eq!(
                configured_setup_url(&config, false, windows)
                    .unwrap()
                    .as_str(),
                expected,
            );
        }
    }

    #[test]
    fn setup_navigation_development_uses_configured_url_and_app_path() {
        let mut config = setup_navigation_config();
        config.build.dev_url = Some("http://localhost:4137/desktop/".parse().unwrap());
        assert_eq!(
            configured_setup_url(&config, true, true).unwrap().as_str(),
            "http://localhost:4137/desktop/",
        );
        config.app.windows[0].url = tauri::WebviewUrl::App("setup.html".into());
        assert_eq!(
            configured_setup_url(&config, true, false).unwrap().as_str(),
            "http://localhost:4137/desktop/setup.html",
        );
    }

    #[test]
    fn setup_navigation_hosted_frontend_uses_configured_production_url() {
        let mut config = setup_navigation_config();
        config.build.frontend_dist = Some(tauri::utils::config::FrontendDist::Url(
            "https://setup.example/desktop/".parse().unwrap(),
        ));
        assert_eq!(
            configured_setup_url(&config, false, true).unwrap().as_str(),
            "https://setup.example/desktop/",
        );
    }

    #[test]
    fn setup_navigation_missing_main_config_is_reported() {
        let mut config = setup_navigation_config();
        config.app.windows[0].label = "another-window".into();
        assert_eq!(
            configured_setup_url(&config, true, true).unwrap_err(),
            "the ArkAgent setup window is not configured",
        );
    }

    #[test]
    fn setup_navigation_ignores_initial_blank_and_returns_after_deployment_navigation() {
        for setup in [
            "tauri://localhost/",
            "http://tauri.localhost/",
            "https://tauri.localhost/",
            "http://localhost:3020/",
        ] {
            let mut context = tauri::test::mock_context(tauri::test::noop_assets());
            context.config_mut().app.windows = vec![tauri::utils::config::WindowConfig {
                url: serde_json::from_value(serde_json::json!(setup)).unwrap(),
                ..Default::default()
            }];
            let app = tauri::test::mock_builder()
                .manage(Shell::default())
                .build(context)
                .unwrap();
            let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
                .build()
                .unwrap();
            window.navigate("about:blank".parse().unwrap()).unwrap();
            // Restore can arrive before startup has initialized the cached destination.
            show_setup(app.handle().clone()).unwrap();
            assert_eq!(window.url().unwrap().as_str(), setup);
            window.navigate("about:blank".parse().unwrap()).unwrap();
            remember_setup_url(app.handle()).unwrap();
            show_setup(app.handle().clone()).unwrap();
            assert_eq!(window.url().unwrap().as_str(), setup);
            // Initial setup eventually loads, then a running deployment replaces it.
            window.navigate(setup.parse().unwrap()).unwrap();
            window
                .navigate("http://127.0.0.1:3000/ask".parse().unwrap())
                .unwrap();
            show_setup(app.handle().clone()).unwrap();
            assert_eq!(window.url().unwrap().as_str(), setup);
        }
    }

    #[test]
    fn restore_matches_only_the_destination_app() {
        for destination in [
            "tauri://localhost/",
            "http://tauri.localhost/",
            "https://tauri.localhost/",
            "http://localhost:3020/",
            "http://127.0.0.1:3010/",
        ] {
            let destination: tauri::Url = destination.parse().unwrap();
            assert!(
                same_window_app(&destination, &destination),
                "even identical navigation reloads the page"
            );
            assert!(same_window_app(
                &destination.join("ask?thread=existing#message").unwrap(),
                &destination
            ));
            for unrelated in [
                "about:blank",
                "http://127.0.0.1:9/stale-page",
                "https://example.com/",
            ] {
                assert!(!same_window_app(&unrelated.parse().unwrap(), &destination));
            }
        }
        assert!(!same_window_app(
            &"http://localhost:3020/".parse().unwrap(),
            &"http://localhost:3010/".parse().unwrap()
        ));
        assert!(!same_window_app(
            &"http://tauri.localhost/".parse().unwrap(),
            &"https://tauri.localhost/".parse().unwrap()
        ));
    }

    #[test]
    fn restore_window_preserves_setup_location_when_runtime_is_unavailable() {
        let f = RestoreFixture::new();
        for setup in [
            "tauri://localhost/",
            "http://tauri.localhost/",
            "http://localhost:3020/",
        ] {
            let app = f.app(&f.selected, setup);
            let window = app.get_webview_window("main").unwrap();
            let current = format!("{setup}#credentials");
            window.navigate(current.parse().unwrap()).unwrap();
            window.hide().unwrap();
            restore_window_on(app.handle(), &f.ports);
            assert_eq!(window.url().unwrap().as_str(), current);
            assert!(window.is_visible().unwrap());
        }
    }

    #[test]
    fn restore_window_preserves_owned_app_route() {
        let f = RestoreFixture::new();
        let app = f.app(&f.owned, "tauri://localhost/");
        let window = app.get_webview_window("main").unwrap();
        let current = format!(
            "http://127.0.0.1:{}/ask?thread=existing#message",
            f.ports.app
        );
        window.navigate(current.parse().unwrap()).unwrap();
        restore_window_on(app.handle(), &f.ports);
        assert_eq!(window.url().unwrap().as_str(), current);
    }

    #[test]
    fn reopening_uses_persisted_ports_and_still_requires_deployment_ownership() {
        let f = RestoreFixture::new();
        for root in [&f.owned, &f.selected] {
            openbot_env::write(
                &root.join(".env"),
                &f.ports.settings(),
                &std::collections::BTreeMap::new(),
            )
            .unwrap();
        }
        let app = f.app(&f.owned, "tauri://localhost/");
        assert_eq!(ports_for_shell(app.handle()).unwrap(), f.ports);
        assert!(already_running(
            app.handle().clone(),
            f.owned.to_string_lossy().into_owned()
        ));
        tauri::async_runtime::block_on(show_openbot(app.handle().clone(), None)).unwrap();
        assert_eq!(
            app.get_webview_window("main")
                .unwrap()
                .url()
                .unwrap()
                .port(),
            Some(f.ports.app)
        );
        let other = f.app(&f.selected, "tauri://localhost/");
        assert!(!already_running(
            other.handle().clone(),
            f.selected.to_string_lossy().into_owned()
        ));
        assert!(
            tauri::async_runtime::block_on(show_openbot(other.handle().clone(), None)).is_err()
        );
    }

    #[test]
    fn restore_window_refuses_answering_other_deployment_and_shows_recorded_setup() {
        let f = RestoreFixture::new();
        assert!(server_capabilities_answer(f.ports.server));
        assert!(stack::app_url(f.ports.app).is_some());
        assert!(!stack::recorded_server_owns_port(&f.selected, f.ports.server).unwrap());
        assert!(stack::recorded_server_owns_port(&f.owned, f.ports.server).unwrap());
        for setup in ["tauri://localhost/", "http://tauri.localhost/"] {
            let app = f.app(&f.selected, setup);
            restore_window_on(app.handle(), &f.ports);
            assert_eq!(
                app.get_webview_window("main")
                    .unwrap()
                    .url()
                    .unwrap()
                    .as_str(),
                setup,
                "tray/reopen must not adopt an unrelated successful app-port responder"
            );
        }
    }

    #[test]
    fn an_organization_address_an_earlier_version_left_behind_is_not_followed() {
        // Earlier versions could send the window to somebody else's sign-in before the app. Nothing
        // here does that any more, so a setting left in the file by one is simply not read: the
        // window goes to this deployment's own app and nowhere else.
        let f = RestoreFixture::new();
        std::fs::write(
            f.owned.join(".env"),
            "OPENBOT_ORGANIZATION_AUTH_URL=https://company.example\n",
        )
        .unwrap();
        let app = f.app(&f.owned, "tauri://localhost/");
        show_openbot_on(app.handle().clone(), &f.ports, None).unwrap();
        assert_eq!(
            app.get_webview_window("main")
                .unwrap()
                .url()
                .unwrap()
                .as_str(),
            format!("http://127.0.0.1:{}/", f.ports.app)
        );
        assert_eq!(
            app.state::<Shell>().selected_root.lock().unwrap().as_ref(),
            Some(&f.owned)
        );
        assert!(stack::recorded_server_owns_port(&f.owned, f.ports.server).unwrap());
    }

    #[test]
    fn restore_window_owned_runtime_opens_app_and_active_root_takes_precedence() {
        let f = RestoreFixture::new();
        for active in [false, true] {
            let app = f.app(
                if active { &f.selected } else { &f.owned },
                "tauri://localhost/",
            );
            if active {
                *app.state::<Shell>().root.lock().unwrap() = Some(f.owned.clone());
            }
            restore_window_on(app.handle(), &f.ports);
            assert_eq!(
                app.get_webview_window("main")
                    .unwrap()
                    .url()
                    .unwrap()
                    .as_str(),
                format!("http://127.0.0.1:{}/", f.ports.app)
            );
        }
    }

    #[test]
    fn restore_window_unavailable_runtime_replaces_stale_page_with_setup() {
        let mut f = RestoreFixture::new();
        f.child.kill().unwrap();
        f.child.wait().unwrap();
        let app = f.app(&f.owned, "tauri://localhost/");
        restore_window_on(app.handle(), &f.ports);
        assert_eq!(
            app.get_webview_window("main")
                .unwrap()
                .url()
                .unwrap()
                .as_str(),
            "tauri://localhost/"
        );
    }

    #[test]
    fn restore_window_unproven_identity_shows_setup_without_losing_selected_root() {
        let f = RestoreFixture::new();
        std::fs::write(f.owned.join(".logs/host-pids.json"), "not-json").unwrap();
        let app = f.app(&f.owned, "tauri://localhost/");
        restore_window_on(app.handle(), &f.ports);
        assert_eq!(
            app.get_webview_window("main")
                .unwrap()
                .url()
                .unwrap()
                .as_str(),
            "tauri://localhost/"
        );
        assert_eq!(
            app.state::<Shell>()
                .selected_root
                .lock()
                .unwrap()
                .as_deref(),
            Some(f.owned.as_path())
        );
    }
    #[test]
    fn app_adoption_and_restore_refuse_foreign_app_with_owned_api_still_running() {
        let f = RestoreFixture::new();
        stack::record_host_processes(&f.owned, &[("server", f.child.id())]).unwrap();
        stack::record_host_processes(&f.selected, &[("app", f.app_child.id())]).unwrap();
        assert!(already_running_on(
            &f.owned,
            f.ports.server,
            stack::recorded_server_owns_port
        ));
        assert!(stack::app_url(f.ports.app).is_some());
        let initial_adoption = already_running_at(&f.owned, &f.ports);
        let app = f.app(&f.owned, "tauri://localhost/");
        let shown = show_openbot_on(app.handle().clone(), &f.ports, None);
        restore_window_on(app.handle(), &f.ports);
        let destination = app.get_webview_window("main").unwrap().url().unwrap();
        assert!(!initial_adoption && shown.is_err() && destination.as_str() == "tauri://localhost/",
            "owned API must not authorize a foreign app: initial={initial_adoption}, shown={shown:?}, restore={destination}");
    }

    #[test]
    fn a_running_stack_older_than_this_app_is_not_adopted() {
        let f = RestoreFixture::with_app_descendant(false);
        assert!(already_running_at(&f.owned, &f.ports));
        // The DT Lab installed 0.1.14 while 0.1.13's stack was up, and the new app showed the old
        // stack with no offer to update it.
        deployment::record(&f.owned, "v0.0.1").unwrap();
        assert!(
            !already_running_at(&f.owned, &f.ports),
            "an older deployment must reach setup, where Update and start is offered"
        );
    }

    #[test]
    fn app_adoption_and_restore_allow_owned_app_direct_and_launcher_descendant() {
        for descendant in [false, true] {
            let f = RestoreFixture::with_app_descendant(descendant);
            assert_ne!(f.child.id(), f.app_child.id());
            if descendant {
                assert_ne!(f.app_descendant_pid.unwrap(), f.app_child.id());
            }
            assert!(already_running_at(&f.owned, &f.ports));
            let app = f.app(&f.owned, "tauri://localhost/");
            show_openbot_on(app.handle().clone(), &f.ports, None).unwrap();
            restore_window_on(app.handle(), &f.ports);
            assert_eq!(
                app.get_webview_window("main")
                    .unwrap()
                    .url()
                    .unwrap()
                    .as_str(),
                format!("http://127.0.0.1:{}/", f.ports.app)
            );
        }
    }

    /// Desk #40: Podman's server is loopback-only exactly when a container was seen to reach loopback.
    #[test]
    fn podman_listens_on_loopback_only_when_a_container_reached_it() {
        use openbot_desktop_lib::bridge::LoopbackReach;
        let mut said = Vec::new();
        assert!(podman_listens_on_loopback(
            LoopbackReach::Reached,
            true,
            |line| said.push(line)
        ));
        assert!(said.is_empty());

        // Not reached: every interface, as before, and the model's unreachability said now.
        assert!(!podman_listens_on_loopback(
            LoopbackReach::NotReached,
            true,
            |line| said.push(line)
        ));
        assert_eq!(said.len(), 1);
        assert!(said[0].contains("cannot reach the model on this computer"));
        assert!(!podman_listens_on_loopback(
            LoopbackReach::NotReached,
            false,
            |line| said.push(line)
        ));
        assert_eq!(said.len(), 1, "no model, nothing to say about it");

        // Not known (no image, an older Podman without host-gateway): nothing changes, nothing said.
        assert!(!podman_listens_on_loopback(
            LoopbackReach::Unknown("image not known".into()),
            true,
            |line| said.push(line)
        ));
        assert_eq!(said.len(), 1);
    }

    // ---- desk #71: the relays of a stack a reopened window adopts ------------------------------

    fn deployment_with_env(label: &str, env: &str) -> PathBuf {
        let root = temp_root(label);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(".env"), env).unwrap();
        root
    }

    #[test]
    fn the_adopted_models_port_is_the_running_programs_and_the_one_the_containers_were_told() {
        let local = deployment_with_env(
            "adopted-model-local",
            "ARK_OFFLINE_MODEL_LABEL=Gemma 4 E4B\nOPENAI_CONTAINER_BASE_URL=http://host.docker.internal:51234/v1\n",
        );
        assert_eq!(
            adopted_model(&local, |_| Some(51234)),
            AdoptedModel::Running(51234)
        );
        // The program exited, or another one now runs elsewhere: the containers cannot reach it.
        assert_eq!(adopted_model(&local, |_| None), AdoptedModel::Gone);
        assert_eq!(adopted_model(&local, |_| Some(40000)), AdoptedModel::Gone);

        // A provider the person named has a port too, and is not this machine's to relay; nor is
        // the server's own model proxy, which the server relay already covers. Neither asks the
        // program anything.
        for env in [
            "ARK_OFFLINE_MODEL_LABEL=\nOPENAI_CONTAINER_BASE_URL=http://host.docker.internal:11434/v1\n",
            "OPENAI_CONTAINER_BASE_URL=http://host.docker.internal:3001/api/model-provider/v1\n",
            "",
        ] {
            let root = deployment_with_env("adopted-model-elsewhere", env);
            assert_eq!(
                adopted_model(&root, |_| panic!("not asked")),
                AdoptedModel::NotUsed,
                "{env}"
            );
        }
        // Said to be on this computer with no port the containers could have been given.
        let unreadable = deployment_with_env(
            "adopted-model-unreadable",
            "ARK_OFFLINE_MODEL_LABEL=Gemma 4 E4B\nOPENAI_CONTAINER_BASE_URL=not a url\n",
        );
        assert_eq!(adopted_model(&unreadable, |_| Some(1)), AdoptedModel::Gone);
    }

    /// A loopback service, as the desktop server and the model are, answering `ok` to anything.
    #[cfg(target_os = "linux")]
    fn loopback_service() -> u16 {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let _ = stream.write_all(b"ok");
            }
        });
        port
    }

    #[cfg(target_os = "linux")]
    fn answer_through(address: std::net::SocketAddr) -> String {
        use std::io::Read;
        let mut stream = std::net::TcpStream::connect(address).unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        answer
    }

    /// The DT Lab's case: the window was closed with the stack and the model running, and a new one
    /// adopts them. Both relays come back, and traffic through them reaches the loopback services.
    /// A second loopback address stands in for the Docker bridge, as in `bridge.rs`.
    #[cfg(target_os = "linux")]
    #[test]
    fn an_adopted_stack_gets_its_server_and_model_relays_back() {
        let bridge = std::net::Ipv4Addr::new(127, 0, 0, 5);
        let ports = openbot_env::Ports {
            server: loopback_service(),
            ..openbot_env::Ports::default()
        };
        let model_port = loopback_service();
        let root = temp_root("adopted-relays");
        let shell = Shell::default();
        restore_adopted_relays_with(
            &shell,
            &root,
            &ports,
            |_| Some(bridge),
            |_| AdoptedModel::Running(model_port),
            openbot_desktop_lib::bridge::forward,
        )
        .unwrap();
        let relays = shell.bridges.lock().unwrap();
        let mut relayed: Vec<u16> = relays.iter().map(|relay| relay.listening.port()).collect();
        relayed.sort_unstable();
        let mut wanted = vec![ports.server, model_port];
        wanted.sort_unstable();
        assert_eq!(relayed, wanted);
        for relay in relays.iter() {
            assert_eq!(relay.listening.ip(), std::net::IpAddr::V4(bridge));
            assert_eq!(answer_through(relay.listening), "ok");
        }
    }

    /// Showing the app again in the same session, or showing one this session started, makes no
    /// second set: Start owns those relays, and binding them twice would fail.
    #[test]
    fn relays_are_restored_only_for_a_stack_this_session_did_not_start() {
        let root = temp_root("adopted-relays-owned");
        let ports = openbot_env::Ports::default();
        let never = |_: std::net::Ipv4Addr,
                     _: u16|
         -> std::io::Result<openbot_desktop_lib::bridge::Forwarder> {
            panic!("no relay should be made")
        };
        let shell = Shell::default();
        *shell.containers.lock().unwrap() = Some(ContainerDeployment {
            root: root.clone(),
            address: engine::Address::new(engine::Engine::Docker, None),
        });
        restore_adopted_relays_with(
            &shell,
            &root,
            &ports,
            |_| panic!("the engine is not asked"),
            |_| panic!("the model is not asked"),
            never,
        )
        .unwrap();

        // Not Docker Engine on Linux (or its bridge unreadable): nothing to relay, nothing said.
        let shell = Shell::default();
        restore_adopted_relays_with(
            &shell,
            &root,
            &ports,
            |_| None,
            |_| panic!("the model is not asked"),
            never,
        )
        .unwrap();
        assert!(shell.bridges.lock().unwrap().is_empty());
    }

    /// A relay that cannot be made, or a model that is gone, is said before the app is shown, with
    /// the step that fixes it, rather than leaving every employee answering "connection refused".
    #[test]
    fn an_adopted_stack_that_cannot_be_reconnected_says_so() {
        let root = temp_root("adopted-relays-failing");
        let ports = openbot_env::Ports::default();
        let held = |_: std::net::Ipv4Addr,
                    _: u16|
         -> std::io::Result<openbot_desktop_lib::bridge::Forwarder> {
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "refused",
            ))
        };
        let shell = Shell::default();
        let problem = restore_adopted_relays_with(
            &shell,
            &root,
            &ports,
            |_| Some(std::net::Ipv4Addr::new(172, 17, 0, 1)),
            |_| AdoptedModel::NotUsed,
            held,
        )
        .unwrap_err();
        assert!(problem.said.contains("digital employees cannot reach"));
        assert!(problem.said.contains("Start ArkAgent again"));
        assert!(!problem.said.to_lowercase().contains("bot"));

        // Docker Desktop on Linux: the bridge is in its VM, so Start kept every interface instead.
        let elsewhere = |_: std::net::Ipv4Addr,
                         _: u16|
         -> std::io::Result<openbot_desktop_lib::bridge::Forwarder> {
            Err(std::io::ErrorKind::AddrNotAvailable.into())
        };
        let shell = Shell::default();
        restore_adopted_relays_with(
            &shell,
            &root,
            &ports,
            |_| Some(std::net::Ipv4Addr::new(172, 17, 0, 1)),
            |_| AdoptedModel::NotUsed,
            elsewhere,
        )
        .unwrap();

        let shell = Shell::default();
        let problem = restore_adopted_relays_with(
            &shell,
            &root,
            &ports,
            |_| Some(std::net::Ipv4Addr::new(172, 17, 0, 1)),
            |_| AdoptedModel::Gone,
            elsewhere,
        )
        .unwrap_err();
        assert!(problem
            .said
            .contains("model on this computer is no longer running"));
    }
}

/// Where the installer puts FFmpeg (`tauri.windows-node.conf.json`, `scripts/fetch-ffmpeg.ts`).
fn bundled_ffmpeg(resource_dir: &Path, os: &str) -> PathBuf {
    resource_dir.join("ffmpeg").join(if os == "windows" {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    })
}

#[cfg(test)]
mod bundled_ffmpeg_tests {
    use super::bundled_ffmpeg;
    use std::path::Path;

    #[test]
    fn the_windows_installer_s_ffmpeg_is_beside_its_resources() {
        assert_eq!(
            bundled_ffmpeg(Path::new("C:/ArkAgent"), "windows"),
            Path::new("C:/ArkAgent").join("ffmpeg").join("ffmpeg.exe")
        );
    }
}
