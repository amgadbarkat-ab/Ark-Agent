//! What a person is told when something fails, and what a developer is told at the same time.
//!
//! TWO PARTS, ALWAYS, and this exists because one part is never enough for both readers. The
//! person needs a sentence about their situation and what to do next; whoever is debugging needs
//! the actual output, verbatim, including the bits that are only meaningful to them. Collapse them
//! and one of the two is failed: a plain sentence alone throws away the evidence, and raw engine
//! output alone is what put "pull access denied for openbot-agent-langgraph-agui, repository does
//! not exist or may require 'docker login'" in front of somebody who was setting up an app.
//!
//! The window shows `said` as the failure and keeps `detail` behind a disclosure, so the default
//! reading is the human one and nothing is lost.

use serde::Serialize;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Connection {
    Model,
}

/// What the repair of a leftover engine machine would do next. See `machine_repair`.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum LeftoverMachine {
    /// Found. A copy is kept before anything is deleted.
    Found,
    /// No copy could be kept, so it asks again before deleting without one.
    CopyFailed,
}

/// A failure, in both registers.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Problem {
    /// For the person. Their situation, and the next thing they can do about it.
    pub said: String,
    /// For whoever is debugging. Verbatim, and never shown as the headline.
    ///
    /// `None` where the plain sentence IS the whole truth — a refusal this deployment decided, with
    /// no underlying output behind it.
    pub detail: Option<String>,
    /// The credential operation that failed, never inferred from provider log text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connection: Option<Connection>,
    /// The full, verified Compose volume name offered for an explicit fresh-install reset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub database_reset: Option<String>,
    /// Set-up stopped at an engine machine that was never finished, and can clear it if the person says so.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub leftover_machine: Option<LeftoverMachine>,
    /// With `leftover_machine`: a set-up on this computer has finished before, so what is in the way may be
    /// somebody's work, and asking support comes before clearing it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub set_up_before: bool,
}

impl Problem {
    /// A refusal this deployment made itself, where there is nothing underneath to show.
    pub fn plain(said: impl Into<String>) -> Self {
        Self {
            said: said.into(),
            detail: None,
            connection: None,
            database_reset: None,
            leftover_machine: None,
            set_up_before: false,
        }
    }

    /// A sentence for the person, with the real output kept beside it.
    pub fn with(said: impl Into<String>, detail: impl Into<String>) -> Self {
        let detail = detail.into();
        Self {
            said: said.into(),
            detail: (!detail.trim().is_empty()).then_some(detail),
            connection: None,
            database_reset: None,
            leftover_machine: None,
            set_up_before: false,
        }
    }

    pub fn connection(mut self, connection: Connection) -> Self {
        self.connection = Some(connection);
        self
    }
}

/*
 * Every error that is still a bare string becomes a plain problem.
 *
 * So `?` keeps working on the paths that have not been given a sentence yet, and those read exactly
 * as they did before rather than losing their message during the conversion. What it does NOT do is
 * let a raw engine dump masquerade as a sentence: `said_about` below is what turns one of those into
 * both halves, and the call sites that produce engine output use it.
 */
impl From<String> for Problem {
    fn from(said: String) -> Self {
        Self::plain(said)
    }
}

impl From<&str> for Problem {
    fn from(said: &str) -> Self {
        Self::plain(said)
    }
}

/**
A sentence for engine output, chosen by what the output actually says.

Pure and tested, because these are the failures a first run hits and the sentence is the only part
the person reads. Anything unrecognised keeps a general sentence rather than a guess: being vague is
fixable, and being confidently wrong about somebody's machine is not.
*/
pub fn said_about(output: &str) -> String {
    let lower = output.to_lowercase();

    // The one this was written for. A pull that is refused reads as a permissions problem, and is
    // almost always an image this release did not publish.
    if lower.contains("pull access denied")
        || lower.contains("repository does not exist")
        || lower.contains("manifest unknown")
        || lower.contains("not found: manifest")
    {
        return "ArkAgent could not download one of the parts it needs. That version may not have \
                been published yet. Check for an ArkAgent update, and try again."
            .into();
    }
    // Only reached when this app could not repair its own engine, which means the engine is the
    // person's own (or the repair itself failed, and its detail is shown below).
    if crate::acquire::missing_pids_controller(output) {
        return "The container engine on this computer does not let programs start many \
                processes, which ArkAgent's containers need. In Podman's settings \
                (containers.conf) set pids_limit = 0, or let your user manage the \"pids\" \
                cgroup controller, then try again."
            .into();
    }
    // Every start runs `compose run --pull never` and `compose up --pull never`, so a missing image
    // is reported rather than fetched. Compose 2.26, what the DT Lab's Linux machine had on 29
    // October (desk #84), takes `--pull` on `up` but not on `run`, and the start stopped on its
    // "unknown flag: --pull", which names nothing to install.
    if lower.contains("unknown flag: --pull") {
        let update = if cfg!(target_os = "linux") {
            "Install Docker's own `docker-compose-plugin` package \
             (docs.docker.com/compose/install/linux), or put the latest `docker-compose` from \
             github.com/docker/compose/releases in ~/.docker/cli-plugins/."
        } else if cfg!(target_os = "windows") {
            "Update Docker Desktop, or put the latest `docker-compose` from \
             github.com/docker/compose/releases beside the engine on PATH."
        } else {
            "Update Docker Desktop, or run `brew upgrade docker-compose`."
        };
        return format!(
            "The Docker Compose on this computer is too old to start ArkAgent. {update} Then \
             press Start again."
        );
    }
    if lower.contains("port is already allocated") || lower.contains("address already in use") {
        return "Something else on this computer is using a port ArkAgent needs. Close it, or \
                restart the computer, and try again."
            .into();
    }
    if lower.contains("no space left") {
        return "This computer has run out of disk space, so ArkAgent could not finish. Free some \
                space and try again."
            .into();
    }
    // The engine's own image store is damaged: containerd could not prepare or find a layer it
    // unpacked before (DT Lab, #83, shown as "Something went wrong"). A restart of the engine is
    // what clears it; nothing the person chose is lost.
    if lower.contains("snapshot")
        && (lower.contains("containerd")
            || lower.contains("snapshotter")
            || lower.contains("failed to prepare")
            || lower.contains("failed to extract")
            || lower.contains("does not exist")
            || lower.contains("already exists"))
    {
        return "The container engine's image store is in a bad state (a containerd snapshot \
                error), so a part of ArkAgent could not be unpacked. Restart Docker or Podman, or \
                restart the computer, then press Try again. Nothing you chose is lost."
            .into();
    }
    if lower.contains("cannot connect")
        || lower.contains("is the docker daemon running")
        || lower.contains("connection refused")
    {
        return "ArkAgent cannot reach the container engine. Start Docker or Podman, wait for it to \
                finish starting, and try again."
            .into();
    }
    if lower.contains("timeout") || lower.contains("timed out") {
        return "That took too long and stopped. It is usually a slow or interrupted connection, \
                so trying again often works."
            .into();
    }
    if lower.contains("unauthorized") || lower.contains("permission denied") {
        return "ArkAgent was refused permission for something it needed. The details below say \
                what, and are worth sending to whoever set this up."
            .into();
    }

    "Something went wrong while setting ArkAgent up. The details below are worth sending to \
     whoever set this up."
        .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The failure this whole file exists for.
    #[test]
    fn a_refused_pull_reads_as_a_missing_release_not_a_login_problem() {
        let raw =
            "Error response from daemon: pull access denied for openbot-agent-langgraph-agui, \
                   repository does not exist or may require 'docker login'";
        let said = said_about(raw);
        assert!(said.contains("could not download"), "{said}");
        // The person is never told to run `docker login`, which is not a thing they have.
        assert!(!said.to_lowercase().contains("docker login"), "{said}");
        assert!(!said.contains("openbot-agent"), "{said}");
    }

    #[test]
    fn an_engine_that_cannot_limit_processes_says_what_to_change() {
        let said = said_about(
            "Error response from daemon: crun: controller `pids` is not available under \
             /sys/fs/cgroup/non-systemd/user.slice/user-1000.slice/user@1000.service/user.slice/\
             libpod-4bec.scope/container/cgroup.controllers: OCI runtime error",
        );
        assert!(said.contains("pids_limit = 0"), "{said}");
        assert!(!said.contains("libpod-4bec"), "{said}");
    }

    #[test]
    fn an_old_compose_says_what_to_update_rather_than_naming_a_flag() {
        // What Compose 2.26 printed at the migration step on the DT Lab's machine (desk #84).
        let said = said_about("unknown flag: --pull\nSee 'docker compose run --help'.");
        assert!(said.contains("too old"), "{said}");
        assert!(said.contains("Start again"), "{said}");
        assert!(!said.contains("--pull"), "{said}");
    }

    #[test]
    fn a_taken_port_says_so_in_words_somebody_can_act_on() {
        let said = said_about("Bind for 0.0.0.0:4202 failed: port is already allocated");
        assert!(said.contains("port ArkAgent needs"), "{said}");
    }

    #[test]
    fn an_engine_that_is_not_running_says_to_start_it() {
        let said =
            said_about("Cannot connect to the Docker daemon at unix:///var/run/docker.sock.");
        assert!(said.contains("Start Docker or Podman"), "{said}");
    }

    #[test]
    fn a_damaged_image_store_says_to_restart_the_engine() {
        let said = said_about(
            "failed to prepare extraction snapshot \"extract-3021-abc sha256:9f1c\": parent \
             snapshot sha256:77aa does not exist: not found",
        );
        assert!(said.contains("Restart Docker or Podman"), "{said}");
        assert!(!said.contains("sha256"), "{said}");
        let said = said_about(
            "Error response from daemon: failed to create task: containerd: snapshotter \
             overlayfs: failed to mount",
        );
        assert!(said.contains("snapshot"), "{said}");
    }

    /// Unrecognised output keeps a general sentence. Guessing at somebody's machine is worse than
    /// admitting the detail is where the answer is.
    #[test]
    fn something_unrecognised_stays_general_rather_than_guessing() {
        let said = said_about("frobnicator exploded (0x8007)");
        assert!(said.contains("Something went wrong"), "{said}");
    }

    /// Both halves, and the detail is never empty-but-present.
    #[test]
    fn a_problem_carries_both_registers() {
        let both = Problem::with("Plain thing.", "raw output");
        assert_eq!(both.said, "Plain thing.");
        assert_eq!(both.detail.as_deref(), Some("raw output"));

        let blank = Problem::with("Plain thing.", "   ");
        assert_eq!(blank.detail, None, "whitespace is not a detail");

        let refusal = Problem::plain("We will not do that.");
        assert_eq!(refusal.detail, None);
    }

    /// A bare string still converts, so paths without a sentence yet read as they always did.
    #[test]
    fn a_bare_string_becomes_a_plain_problem() {
        let problem: Problem = "bun was not found".to_string().into();
        assert_eq!(problem.said, "bun was not found");
        assert_eq!(problem.detail, None);
    }
}
