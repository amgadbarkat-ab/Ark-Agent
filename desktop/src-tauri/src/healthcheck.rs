//! Container health checks on Linux computers where nothing else runs them.
//!
//! Podman runs a container's `HEALTHCHECK` from a systemd timer. Rootless Podman on a Linux computer
//! that does not boot with systemd, or whose Podman cannot reach a systemd user session (it then
//! reports the `cgroupfs` cgroup manager), has no timer to run, so every container with a health
//! check stays `starting` for ever and Compose never starts a service that `depends_on` it with
//! `condition: service_healthy`. Measured by DT Lab on 14 Dec 2026 (Debian, rootless Podman, no
//! systemd): the database's dependants never started, and a hand-run loop of
//! `podman healthcheck run` every 30 seconds was what got them going.
//!
//! So on such a computer the desktop runs that loop itself: before `compose up`, because `up` waits
//! for the health it needs, and for as long as the stack runs, so a container that later fails its
//! check is still seen as unhealthy. Elsewhere it does nothing, because the engine already does it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Present when systemd is the computer's init (the check `sd_booted(3)` makes).
pub const SYSTEMD_BOOTED_MARKER: &str = "/run/systemd/system";

/// How often while some container is not healthy yet: Compose is waiting on it.
pub const WHILE_STARTING: Duration = Duration::from_secs(3);
/// How often once every container with a check is healthy: Compose's own default interval.
pub const WHILE_HEALTHY: Duration = Duration::from_secs(30);

/// Whether this desktop has to run its containers' health checks itself.
///
/// Only Podman on Linux: Docker runs health checks in its own daemon, and Podman on macOS and
/// Windows runs inside a machine that boots with systemd.
pub fn desktop_runs_health_checks(
    os: &str,
    podman: bool,
    systemd_booted: bool,
    cgroup_manager: Option<&str>,
) -> bool {
    if os != "linux" || !podman {
        return false;
    }
    let cgroupfs = cgroup_manager
        .map(|manager| manager.trim().eq_ignore_ascii_case("cgroupfs"))
        .unwrap_or(false);
    !systemd_booted || cgroupfs
}

/// What asks Podman which cgroup manager it uses.
pub fn cgroup_manager_args() -> Vec<String> {
    ["info", "--format", "{{.Host.CgroupManager}}"]
        .map(String::from)
        .to_vec()
}

/// What lists the running containers with their health.
///
/// Every running container of this engine, not only the Compose project's: the containers the
/// supervisor starts for a Bot's computer carry health checks too, and running a check is what the
/// engine would have done anyway.
pub fn listing_args() -> Vec<String> {
    ["ps", "--format", "{{.Names}}\t{{.Status}}"]
        .map(String::from)
        .to_vec()
}

/// What runs one container's health check now.
pub fn healthcheck_args(container: &str) -> Vec<String> {
    vec!["healthcheck".into(), "run".into(), container.into()]
}

/// A running container that has a health check, and whether it last passed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Checked {
    pub name: String,
    pub healthy: bool,
}

/// The containers in a `ps` listing that have a health check.
///
/// Podman ends a container's status with its health in brackets, `Up 2 minutes (starting)`, and
/// says nothing there for one without a check.
pub fn containers_with_health_checks(listing: &str) -> Vec<Checked> {
    listing
        .lines()
        .filter_map(|line| {
            let (name, status) = line.split_once('\t')?;
            let name = name.trim();
            let status = status.trim();
            if name.is_empty() || !status.ends_with(')') {
                return None;
            }
            let health = &status[status.rfind('(')? + 1..status.len() - 1];
            match health {
                "healthy" => Some(true),
                "starting" | "unhealthy" => Some(false),
                _ => None,
            }
            .map(|healthy| Checked {
                name: name.to_string(),
                healthy,
            })
        })
        .collect()
}

/// How long to wait before the next round.
pub fn next_wait(checked: &[Checked]) -> Duration {
    if !checked.is_empty() && checked.iter().all(|container| container.healthy) {
        WHILE_HEALTHY
    } else {
        WHILE_STARTING
    }
}

/// One round: list the containers with a check, run each one's, say when to come back.
///
/// A failed listing or check is not fatal: the stack may be starting or stopping, and the next
/// round asks again.
pub fn round(run: &mut dyn FnMut(&[String]) -> Result<String, String>) -> Duration {
    let Ok(listing) = run(&listing_args()) else {
        return WHILE_STARTING;
    };
    let checked = containers_with_health_checks(&listing);
    for container in &checked {
        let _ = run(&healthcheck_args(&container.name));
    }
    next_wait(&checked)
}

/// The loop, for as long as it is held. Dropping it stops it within a fraction of a second.
pub struct Poller {
    stop: Arc<AtomicBool>,
}

impl Poller {
    /// Start running health checks with `run`, which runs the engine with the given arguments.
    pub fn start(
        mut run: impl FnMut(&[String]) -> Result<String, String> + Send + 'static,
    ) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        std::thread::spawn(move || {
            while !stopped.load(Ordering::SeqCst) {
                let wait = round(&mut run);
                let mut waited = Duration::ZERO;
                while waited < wait && !stopped.load(Ordering::SeqCst) {
                    let slice = Duration::from_millis(200).min(wait - waited);
                    std::thread::sleep(slice);
                    waited += slice;
                }
            }
        });
        Self { stop }
    }
}

impl Drop for Poller {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

/// The poller for this engine, when this computer needs one.
pub fn for_engine(address: &crate::engine::Address) -> Option<Poller> {
    let podman = address.engine == crate::engine::Engine::Podman;
    if !podman || std::env::consts::OS != "linux" {
        return None;
    }
    let systemd_booted = std::path::Path::new(SYSTEMD_BOOTED_MARKER).is_dir();
    let run = {
        let address = address.clone();
        move |args: &[String]| -> Result<String, String> {
            let output = address
                .command()
                .args(args)
                .output()
                .map_err(|error| error.to_string())?;
            if output.status.success() {
                Ok(String::from_utf8_lossy(&output.stdout).into_owned())
            } else {
                Err(String::from_utf8_lossy(&output.stderr).into_owned())
            }
        }
    };
    let manager = run(&cgroup_manager_args()).ok();
    if !desktop_runs_health_checks(
        std::env::consts::OS,
        podman,
        systemd_booted,
        manager.as_deref(),
    ) {
        return None;
    }
    Some(Poller::start(run))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn podman_on_linux_without_systemd_runs_its_own_health_checks() {
        assert!(desktop_runs_health_checks(
            "linux",
            true,
            false,
            Some("systemd")
        ));
        assert!(desktop_runs_health_checks("linux", true, false, None));
    }

    #[test]
    fn podman_on_linux_without_a_systemd_session_runs_its_own_health_checks() {
        assert!(desktop_runs_health_checks(
            "linux",
            true,
            true,
            Some("cgroupfs\n")
        ));
    }

    #[test]
    fn health_checks_are_left_to_the_engine_where_it_runs_them() {
        assert!(!desktop_runs_health_checks(
            "linux",
            true,
            true,
            Some("systemd")
        ));
        assert!(!desktop_runs_health_checks("linux", true, true, None));
        assert!(!desktop_runs_health_checks("linux", false, false, None));
        assert!(!desktop_runs_health_checks(
            "macos",
            true,
            false,
            Some("cgroupfs")
        ));
        assert!(!desktop_runs_health_checks(
            "windows",
            true,
            false,
            Some("cgroupfs")
        ));
    }

    #[test]
    fn the_commands_are_the_ones_podman_takes() {
        assert_eq!(
            cgroup_manager_args(),
            ["info", "--format", "{{.Host.CgroupManager}}"]
        );
        assert_eq!(
            listing_args(),
            ["ps", "--format", "{{.Names}}\t{{.Status}}"]
        );
        assert_eq!(
            healthcheck_args("arkagent-postgres-1"),
            ["healthcheck", "run", "arkagent-postgres-1"]
        );
    }

    #[test]
    fn only_containers_with_a_health_check_are_checked() {
        let listing = "arkagent-postgres-1\tUp 12 seconds (starting)\n\
                       agent-bot-1\tUp 3 minutes (healthy)\n\
                       arkagent-migrate-1\tExited (0) 2 seconds ago\n\
                       arkagent-hub-1\tUp 5 seconds\n\
                       supervisor-1\tUp 1 minute (unhealthy)\n\
                       \n";
        assert_eq!(
            containers_with_health_checks(listing),
            vec![
                Checked {
                    name: "arkagent-postgres-1".into(),
                    healthy: false
                },
                Checked {
                    name: "agent-bot-1".into(),
                    healthy: true
                },
                Checked {
                    name: "supervisor-1".into(),
                    healthy: false
                },
            ]
        );
    }

    #[test]
    fn it_comes_back_soon_until_everything_is_healthy_then_less_often() {
        let starting = Checked {
            name: "a".into(),
            healthy: false,
        };
        let healthy = Checked {
            name: "b".into(),
            healthy: true,
        };
        assert_eq!(next_wait(&[]), WHILE_STARTING);
        assert_eq!(
            next_wait(&[starting.clone(), healthy.clone()]),
            WHILE_STARTING
        );
        assert_eq!(next_wait(&[healthy]), WHILE_HEALTHY);
        assert!(WHILE_STARTING < WHILE_HEALTHY);
    }

    #[test]
    fn a_round_runs_each_containers_check_and_survives_failures() {
        let mut ran: Vec<Vec<String>> = Vec::new();
        let wait = round(&mut |args: &[String]| {
            ran.push(args.to_vec());
            match args.first().map(String::as_str) {
                Some("ps") => Ok("db-1\tUp 1 second (starting)\nweb-1\tUp 1 second\n\
                                  bot-1\tUp 1 second (healthy)\n"
                    .into()),
                _ if args.get(2).map(String::as_str) == Some("db-1") => Err("unhealthy".into()),
                _ => Ok(String::new()),
            }
        });
        assert_eq!(
            ran,
            vec![
                listing_args(),
                healthcheck_args("db-1"),
                healthcheck_args("bot-1")
            ]
        );
        assert_eq!(wait, WHILE_STARTING);

        let wait = round(&mut |_: &[String]| Err("engine not answering".into()));
        assert_eq!(wait, WHILE_STARTING);
    }

    #[test]
    fn the_loop_runs_until_it_is_dropped() {
        let (sent, received) = std::sync::mpsc::channel::<Vec<String>>();
        let poller = Poller::start(move |args: &[String]| {
            let _ = sent.send(args.to_vec());
            Ok("db-1\tUp 1 second (starting)\n".into())
        });
        let first = received.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(first, listing_args());
        let second = received.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(second, healthcheck_args("db-1"));
        drop(poller);
        std::thread::sleep(Duration::from_millis(400));
        while received.try_recv().is_ok() {}
        assert!(received
            .recv_timeout(WHILE_STARTING + Duration::from_secs(1))
            .is_err());
    }
}
