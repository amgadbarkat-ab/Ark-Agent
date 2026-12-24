//! Clearing away an engine machine that was never finished, on Windows.
//!
//! `podman machine init` writes the machine's own record last. Cut off before that (the computer
//! switched off, the app ended), it leaves the WSL distribution it had already made and nothing that
//! names it: `machine list` does not show it, `machine init` refuses because the name is taken, and
//! `machine rm` cannot find it. Nothing but unregistering the distribution gets past it.
//!
//! NEVER BY ITSELF. The same state is what a machine full of somebody's work looks like when only its
//! record was lost. So it is offered, the person decides, a copy is kept first, and without a copy it
//! asks again.
//!
//! ONLY OURS. One distribution, by its exact name, in the account of whoever is signed in. Not the
//! engine's own helper distribution, not another machine, and never a command that acts on all of WSL.

use std::path::{Path, PathBuf};

use crate::problem::{LeftoverMachine, Problem};

/// What Podman calls the distribution behind the machine named [`crate::acquire::MACHINE`].
pub const DISTRIBUTION: &str = "podman-openbot";

/// The commands a repair needs, so its rules can be tested where there is no Windows.
pub trait Tools {
    fn podman(&mut self, args: &[&str]) -> Result<String, String>;
    fn wsl(&mut self, args: &[&str]) -> Result<String, String>;
    /// Free bytes on the disk that holds this folder, when it can be read.
    fn free_space(&mut self, folder: &Path) -> Option<u64>;
    /// How large the distribution's disk is, when it can be read.
    fn disk_size(&mut self) -> Option<u64>;
}

const CONNECTIONS: [&str; 2] = ["openbot", "openbot-root"];

/// A machine that was only just made is a few gigabytes, for when its disk cannot be measured.
const ASSUMED_SIZE: u64 = 10_000_000_000;
/// Left free beside the copy, so keeping one does not fill the disk Windows runs on.
const SPARE: u64 = 2_000_000_000;

/// Whether creating the machine failed because one of ours was left half made: Podman's own sentence,
/// about our own name, on Windows. Anything else is some other failure.
pub fn left_behind(error: &str, target_is_windows: bool) -> bool {
    let refusal = format!("{} already exists on hypervisor", crate::acquire::MACHINE);
    target_is_windows
        && error.match_indices(&refusal).any(|(at, _)| {
            // The end of a longer name is not our name.
            error[..at]
                .chars()
                .next_back()
                .map_or(true, char::is_whitespace)
        })
}

fn untouched(said: &str, detail: String) -> Problem {
    Problem::with(format!("{said} Nothing was deleted."), detail)
}

/// The engine lists no such machine, and WSL holds the distribution: the only state this repairs.
fn still_left_behind(tools: &mut dyn Tools) -> Result<(), Problem> {
    let known = crate::acquire::machine_listed(
        &tools
            .podman(&["machine", "list", "--format", "json"])
            .map_err(|error| {
                untouched(
                    "ArkAgent could not check the engine's machines, so it left everything as it is.",
                    error,
                )
            })?,
    )
    .map_err(|error| {
        untouched(
            "ArkAgent could not read the engine's machines, so it left everything as it is.",
            error,
        )
    })?;
    if known {
        return Err(untouched(
            "The engine knows this machine after all, so there is nothing to clear. Try again.",
            String::new(),
        ));
    }
    if !registered(tools).map_err(|error| {
        untouched(
            "ArkAgent could not look at Windows Subsystem for Linux, so it left everything as it is.",
            error,
        )
    })? {
        return Err(untouched(
            "The unfinished part is not there any more. Try again.",
            String::new(),
        ));
    }
    Ok(())
}

fn registered(tools: &mut dyn Tools) -> Result<bool, String> {
    Ok(tools
        .wsl(&["--list", "--quiet"])?
        .lines()
        .any(|line| line.trim() == DISTRIBUTION))
}

fn no_copy(said: impl Into<String>, detail: impl Into<String>) -> Problem {
    let mut problem = Problem::with(said, detail);
    problem.leftover_machine = Some(LeftoverMachine::CopyFailed);
    problem
}

fn keep_a_copy(tools: &mut dyn Tools, copies: &Path, name: &str) -> Result<PathBuf, Problem> {
    let needed = tools.disk_size().unwrap_or(ASSUMED_SIZE) + SPARE;
    std::fs::create_dir_all(copies).map_err(|error| {
        no_copy(
            "ArkAgent could not keep a copy. Nothing was deleted.",
            format!("{}: {error}", copies.display()),
        )
    })?;
    clear_unfinished(copies);
    let free = tools.free_space(copies);
    if !free.is_some_and(|free| free >= needed) {
        return Err(no_copy(
            "There is not enough free disk space to keep a copy. Nothing was deleted.",
            format!(
                "{}: {needed} bytes needed, {} free",
                copies.display(),
                free.map_or("an unknown number of bytes".into(), |free| free.to_string())
            ),
        ));
    }
    let copy = copies.join(name);
    // Under another name until it is whole: a computer that goes off half way must not leave something
    // that looks like a copy.
    let part = copies.join(format!("{name}{PART}"));
    let file = part.to_string_lossy().into_owned();
    // It cannot be copied while it runs. Only this one is stopped, and one that is not running is fine.
    let _ = tools.wsl(&["--terminate", DISTRIBUTION]);
    let exported = tools.wsl(&["--export", DISTRIBUTION, &file]);
    let kept = std::fs::metadata(&part).is_ok_and(|meta| meta.len() > 0);
    let named = match exported {
        Ok(_) if kept => std::fs::rename(&part, &copy).map_err(|error| error.to_string()),
        Ok(_) => Err("the copy is empty".into()),
        Err(error) => Err(error),
    };
    named.map(|()| copy).map_err(|error| {
        let _ = std::fs::remove_file(&part);
        no_copy(
            "ArkAgent could not keep a copy. Nothing was deleted.",
            error,
        )
    })
}

/// What a copy is called while it is being written.
const PART: &str = ".part";

/// Copies that were cut off half way. They are of no use, and they take the room the next one needs.
fn clear_unfinished(copies: &Path) {
    for entry in std::fs::read_dir(copies).into_iter().flatten().flatten() {
        let path = entry.path();
        let ours = path
            .to_str()
            .and_then(|path| path.strip_suffix(PART))
            .is_some_and(|copy| made_at(Path::new(copy)).is_some());
        if ours && is_file(&path) {
            let _ = std::fs::remove_file(&path);
        }
    }
}

/// The engine's connections to the machine, where they were written before it was cut off. Podman refuses
/// to make the machine again while they are there.
fn remove_connections(tools: &mut dyn Tools) -> Result<(), String> {
    #[derive(serde::Deserialize)]
    struct Connection {
        #[serde(rename = "Name")]
        name: String,
        #[serde(rename = "IsMachine", default)]
        is_machine: bool,
    }
    let listing = tools.podman(&["system", "connection", "list", "--format", "json"])?;
    let known: Vec<Connection> = serde_json::from_str(&listing)
        .map_err(|error| format!("could not read the connections: {error}; stdout: {listing}"))?;
    for name in CONNECTIONS {
        if known
            .iter()
            .any(|found| found.name == name && found.is_machine)
        {
            tools.podman(&["system", "connection", "rm", name])?;
        }
    }
    Ok(())
}

/// Clear the leftover, once the person has said so. Answers where the copy is, when one was kept.
///
/// The distribution goes last: cut off anywhere before that, the next start finds the same leftover and
/// offers the same repair.
pub fn repair_with(
    tools: &mut dyn Tools,
    copies: &Path,
    name: &str,
    without_copy: bool,
    announce: &mut dyn FnMut(&str),
) -> Result<Option<PathBuf>, Problem> {
    announce("Checking what the unfinished set-up left.");
    still_left_behind(tools)?;
    let copy = if without_copy {
        None
    } else {
        announce("Keeping a copy first. This can take several minutes.");
        let copy = keep_a_copy(tools, copies, name)?;
        // Copying takes minutes. What was true before them is asked again before anything is deleted.
        still_left_behind(tools)?;
        Some(copy)
    };
    announce("Clearing the unfinished part.");
    remove_connections(tools).map_err(|error| {
        untouched(
            "ArkAgent could not clear the unfinished part's connections.",
            error,
        )
    })?;
    let gone = tools
        .wsl(&["--unregister", DISTRIBUTION])
        .and_then(|_| registered(tools))
        .and_then(|still| match still {
            false => Ok(()),
            true => Err(format!("{DISTRIBUTION} is still registered")),
        });
    gone.map_err(|error| {
        Problem::with(
            "Windows did not let ArkAgent clear the unfinished part. Restart the computer and try again.",
            error,
        )
    })?;
    Ok(copy)
}

/// The commands, for real.
struct ThisComputer;

impl Tools for ThisComputer {
    fn podman(&mut self, args: &[&str]) -> Result<String, String> {
        crate::acquire::podman(args)
    }

    fn wsl(&mut self, args: &[&str]) -> Result<String, String> {
        ran("wsl.exe", args)
    }

    fn free_space(&mut self, folder: &Path) -> Option<u64> {
        let drive = drive_of(&folder.to_string_lossy())?;
        ran(
            "powershell.exe",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                &format!("([System.IO.DriveInfo]::new('{drive}')).AvailableFreeSpace"),
            ],
        )
        .ok()?
        .trim()
        .parse()
        .ok()
    }

    fn disk_size(&mut self) -> Option<u64> {
        // Where Podman puts it (`env.GetDataDir`): the data home, which is not a Windows folder.
        let data = std::env::var_os("XDG_DATA_HOME")
            .filter(|set| !set.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("USERPROFILE")
                    .map(|home| PathBuf::from(home).join(".local").join("share"))
            })?;
        let disk = ["containers", "podman", "machine", "wsl", "wsldist"]
            .iter()
            .fold(data, |path, part| path.join(part))
            .join(crate::acquire::MACHINE)
            .join("ext4.vhdx");
        std::fs::metadata(disk).ok().map(|meta| meta.len())
    }
}

/// The letter a Windows path starts with. Nothing else of the path reaches a command line.
fn drive_of(path: &str) -> Option<char> {
    // `\\?\C:\…` is what canonicalising one answers.
    let mut start = path.trim_start_matches(r"\\?\").chars();
    let letter = start.next().filter(char::is_ascii_alphabetic)?;
    (start.next() == Some(':')).then_some(letter)
}

fn ran(program: &str, args: &[&str]) -> Result<String, String> {
    let output = crate::quiet::command(program)
        .args(args)
        .output()
        .map_err(|error| format!("could not run {program}: {error}"))?;
    // wsl.exe answers in UTF-16 on some builds and in UTF-8 on others.
    let read = |bytes: &[u8]| {
        crate::windows::decode_probe_text(bytes)
            .unwrap_or_else(|_| String::from_utf8_lossy(bytes).into_owned())
    };
    if output.status.success() {
        return Ok(read(&output.stdout));
    }
    Err(format!(
        "{program} {} ended with {}; stdout: {}; stderr: {}",
        args.join(" "),
        output.status,
        read(&output.stdout).trim(),
        read(&output.stderr).trim()
    ))
}

/// Where the copies are: beside ArkAgent's own folder, so a person can find them and removing ArkAgent
/// does not take them along.
fn copies_folder() -> PathBuf {
    crate::stack::default_root().with_file_name("ArkAgent-copies")
}

/// The name this gives a copy, and so the only one it will delete.
fn made_at(copy: &Path) -> Option<u64> {
    let digits = copy
        .file_name()?
        .to_str()?
        .strip_prefix(DISTRIBUTION)?
        .strip_prefix('-')?
        .strip_suffix(".tar")?;
    digits
        .bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| digits.parse().ok())?
}

/// A file of its own, not something that points elsewhere.
fn is_file(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file())
}

fn kept_in(copies: &Path) -> Option<PathBuf> {
    std::fs::read_dir(copies)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| is_file(path))
        .filter_map(|path| Some((made_at(&path)?, path)))
        .max()
        .map(|(_, path)| path)
}

fn delete_in(copies: &Path, copy: &Path) -> Result<(), Problem> {
    let refused = |detail: String| {
        Problem::with(
            "ArkAgent could not delete the copy. Delete it yourself in the folder shown.",
            detail,
        )
    };
    if copy.parent() != Some(copies) || made_at(copy).is_none() {
        return Err(refused(format!("{} is not a copy", copy.display())));
    }
    match std::fs::symlink_metadata(copies) {
        Ok(meta) if meta.is_dir() => (),
        Ok(_) => return Err(refused(format!("{} is not a folder", copies.display()))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(refused(error.to_string())),
    }
    match std::fs::symlink_metadata(copy) {
        Ok(meta) if meta.is_file() => {
            std::fs::remove_file(copy).map_err(|error| refused(error.to_string()))
        }
        Ok(_) => Err(refused(format!("{} is not a file", copy.display()))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(refused(error.to_string())),
    }
}

/// The newest copy that is still on this computer.
pub fn kept_copy() -> Option<PathBuf> {
    kept_in(&copies_folder())
}

/// Delete one copy, once the person has said so.
pub fn delete_copy(copy: &Path) -> Result<(), Problem> {
    delete_in(&copies_folder(), copy)
}

/// [`repair_with`] on this computer, with the copy beside ArkAgent's own folder, where a person can
/// find it and delete it.
pub fn repair(
    without_copy: bool,
    announce: &mut dyn FnMut(&str),
) -> Result<Option<PathBuf>, Problem> {
    let copies = copies_folder();
    let when = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    let name = format!("{DISTRIBUTION}-{when}.tar");
    repair_with(&mut ThisComputer, &copies, &name, without_copy, announce)
}

#[cfg(test)]
mod tests {
    use super::*;

    const REFUSED: &str = "podman machine init openbot --cpus 4 --memory 6144 --disk-size 60 \
        --user-mode-networking=true exited with status 125; stderr: Error: openbot already exists on hypervisor";

    #[test]
    fn exactly_podmans_refusal_about_our_own_name_on_windows_is_recognised() {
        assert!(left_behind(REFUSED, true));
        assert!(!left_behind(REFUSED, false));
        for other in [
            "stderr: Error: my-openbot already exists on hypervisor",
            "stderr: Error: openbot-old already exists on hypervisor",
            "stderr: Error: podman-machine-default already exists on hypervisor",
            // Listed, so Podman still has its record.
            "stderr: Error: openbot: VM already exists",
            "stderr: Error: system connection \"openbot\" already exists",
            "",
        ] {
            assert!(!left_behind(other, true), "{other}");
        }
    }

    /// A computer with other people's machines on it, that records what it is asked to do.
    struct Computer {
        listed: Result<String, String>,
        distributions: Vec<String>,
        connections: String,
        free: Option<u64>,
        size: Option<u64>,
        export: Result<u64, String>,
        unregister: Result<(), String>,
        did: Vec<String>,
    }

    impl Computer {
        fn with_a_leftover() -> Self {
            Self {
                listed: Ok(r#"[{"Name":"podman-machine-default"}]"#.into()),
                distributions: ["Ubuntu", "podman-net-usermode", DISTRIBUTION, "podman-openbot2"]
                    .map(String::from)
                    .into(),
                connections: r#"[
                    {"Name":"openbot","URI":"ssh://user@127.0.0.1:5/x","IsMachine":true,"ReadWrite":true},
                    {"Name":"openbot-root","URI":"ssh://root@127.0.0.1:5/x","IsMachine":true,"ReadWrite":true},
                    {"Name":"podman-machine-default","URI":"ssh://user@127.0.0.1:6/x","IsMachine":true,"ReadWrite":true}
                ]"#
                .into(),
                free: Some(500_000_000_000),
                size: Some(6_000_000_000),
                export: Ok(1_000),
                unregister: Ok(()),
                did: Vec::new(),
            }
        }

        /// What changed something, as opposed to what only looked.
        fn changes(&self) -> Vec<&str> {
            self.did
                .iter()
                .map(String::as_str)
                .filter(|done| !done.contains("list"))
                .collect()
        }
    }

    impl Tools for Computer {
        fn podman(&mut self, args: &[&str]) -> Result<String, String> {
            self.did.push(format!("podman {}", args.join(" ")));
            match args {
                ["machine", "list", "--format", "json"] => self.listed.clone(),
                ["system", "connection", "list", "--format", "json"] => {
                    Ok(self.connections.clone())
                }
                ["system", "connection", "rm", _] => Ok(String::new()),
                other => panic!("podman was asked for {other:?}"),
            }
        }

        fn wsl(&mut self, args: &[&str]) -> Result<String, String> {
            self.did.push(format!("wsl {}", args.join(" ")));
            match args {
                ["--list", "--quiet"] => Ok(self.distributions.join("\r\n")),
                ["--terminate", DISTRIBUTION] => Ok(String::new()),
                ["--export", DISTRIBUTION, file] => match &self.export {
                    Ok(bytes) => {
                        std::fs::write(file, vec![1u8; *bytes as usize]).unwrap();
                        Ok(String::new())
                    }
                    Err(error) => {
                        std::fs::write(file, b"half").unwrap();
                        Err(error.clone())
                    }
                },
                ["--unregister", DISTRIBUTION] => {
                    self.unregister.clone()?;
                    self.distributions.retain(|name| name != DISTRIBUTION);
                    Ok(String::new())
                }
                other => panic!("wsl was asked for {other:?}"),
            }
        }

        fn free_space(&mut self, _folder: &Path) -> Option<u64> {
            self.free
        }

        fn disk_size(&mut self) -> Option<u64> {
            self.size
        }
    }

    fn repair(
        computer: &mut Computer,
        folder: &Path,
        without_copy: bool,
    ) -> Result<Option<PathBuf>, Problem> {
        repair_with(computer, folder, "copy.tar", without_copy, &mut |_| {})
    }

    fn folder(name: &str) -> PathBuf {
        let folder = crate::test_support::temp_root(&format!("machine-repair-{name}"));
        let _ = std::fs::remove_dir_all(&folder);
        folder
    }

    #[test]
    fn a_copy_can_be_found_again_and_only_a_copy_can_be_deleted() {
        let base = folder("delete");
        let copies = base.join("ArkAgent-copies");
        std::fs::create_dir_all(copies.join("podman-openbot-3.tar")).unwrap();
        for name in [
            "podman-openbot-9.tar",
            "podman-openbot-10.tar",
            "podman-openbot-11.tar.txt",
            "podman-openbot-.tar",
            "podman-openbot-1a.tar",
            "holiday.tar",
            "../podman-openbot-12.tar",
        ] {
            std::fs::write(copies.join(name), "x").unwrap();
        }
        let newest = copies.join("podman-openbot-10.tar");
        assert_eq!(kept_in(&copies), Some(newest.clone()));
        for other in [
            copies.join("holiday.tar"),
            copies.join("podman-openbot-1a.tar"),
            copies.join("podman-openbot-.tar"),
            copies.join("podman-openbot-3.tar"),
            copies.join("../podman-openbot-12.tar"),
            base.join("podman-openbot-12.tar"),
            PathBuf::from("podman-openbot-10.tar"),
            copies.clone(),
        ] {
            let there = other.exists();
            assert!(delete_in(&copies, &other).is_err(), "{}", other.display());
            assert_eq!(other.exists(), there, "{}", other.display());
        }
        delete_in(&copies, &newest).unwrap();
        assert!(!newest.exists());
        assert_eq!(kept_in(&copies), Some(copies.join("podman-openbot-9.tar")));
        // One that is gone already is what was asked for.
        delete_in(&copies, &newest).unwrap();
        delete_in(&copies, &copies.join("podman-openbot-9.tar")).unwrap();
        assert_eq!(kept_in(&copies), None);
        assert!(copies.join("holiday.tar").exists());
        assert_eq!(kept_in(&base.join("nowhere")), None);
        let _ = std::fs::remove_dir_all(base);
    }

    /// Something that only stands where a copy would is not one: what it points at is somebody else's.
    #[cfg(unix)]
    #[test]
    fn a_link_in_place_of_a_copy_or_of_the_folder_is_left_alone() {
        let base = folder("delete-link");
        let real = base.join("elsewhere");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("podman-openbot-1.tar"), "x").unwrap();
        let copies = base.join("ArkAgent-copies");
        std::os::unix::fs::symlink(&real, &copies).unwrap();
        assert!(delete_in(&copies, &copies.join("podman-openbot-1.tar")).is_err());
        assert!(real.join("podman-openbot-1.tar").exists());
        std::os::unix::fs::symlink(
            real.join("podman-openbot-1.tar"),
            real.join("podman-openbot-2.tar"),
        )
        .unwrap();
        assert!(delete_in(&real, &real.join("podman-openbot-2.tar")).is_err());
        assert!(real.join("podman-openbot-2.tar").exists());
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn a_leftover_is_copied_and_then_only_it_and_its_connections_are_removed() {
        let mut computer = Computer::with_a_leftover();
        let copies = folder("whole");
        let copy = repair(&mut computer, &copies, false).unwrap().unwrap();
        assert_eq!(copy, copies.join("copy.tar"));
        assert_eq!(std::fs::metadata(&copy).unwrap().len(), 1_000);
        assert_eq!(
            computer.changes(),
            vec![
                "wsl --terminate podman-openbot".to_string(),
                format!("wsl --export podman-openbot {}.part", copy.display()),
                "podman system connection rm openbot".into(),
                "podman system connection rm openbot-root".into(),
                "wsl --unregister podman-openbot".into(),
            ]
        );
        assert_eq!(
            computer.distributions,
            ["Ubuntu", "podman-net-usermode", "podman-openbot2"]
        );
        let _ = std::fs::remove_dir_all(copies);
    }

    /// The computer went off while the copy was being written: what is there is not a copy.
    #[test]
    fn a_copy_cut_off_half_way_is_not_shown_as_one_and_makes_way_for_the_next() {
        let copies = folder("cut-off");
        std::fs::create_dir_all(&copies).unwrap();
        let half = copies.join("podman-openbot-7.tar.part");
        std::fs::write(&half, b"half").unwrap();
        let theirs = copies.join("notes.part");
        std::fs::write(&theirs, b"theirs").unwrap();
        assert_eq!(kept_in(&copies), None);
        let copy = repair(&mut Computer::with_a_leftover(), &copies, false)
            .unwrap()
            .unwrap();
        assert!(copy.exists() && theirs.exists());
        assert!(!half.exists());
        assert!(!copies.join("copy.tar.part").exists());
        let _ = std::fs::remove_dir_all(copies);
    }

    /// Podman knows it after all, cannot say, or there is nothing of ours: then nothing is touched.
    #[test]
    fn nothing_is_changed_unless_the_engine_lists_no_such_machine_and_wsl_does() {
        type Change = fn(&mut Computer);
        let cases: [(&str, Change); 4] = [
            ("listed", |computer| {
                computer.listed = Ok(r#"[{"Name":"openbot"}]"#.into())
            }),
            ("silent", |computer| computer.listed = Err("denied".into())),
            ("unreadable", |computer| {
                computer.listed = Ok("openbot*".into())
            }),
            ("gone", |computer| {
                computer.distributions.retain(|name| name != DISTRIBUTION)
            }),
        ];
        for (name, change) in cases {
            for without_copy in [false, true] {
                let mut computer = Computer::with_a_leftover();
                change(&mut computer);
                let copies = folder(name);
                let problem = repair(&mut computer, &copies, without_copy).unwrap_err();
                assert_eq!(computer.changes(), Vec::<&str>::new(), "{name}");
                assert!(problem.said.contains("Nothing was deleted"), "{problem:?}");
                assert_eq!(problem.leftover_machine, None, "{name}");
            }
        }
    }

    #[test]
    fn without_room_for_a_copy_or_when_it_fails_it_asks_again_and_deletes_nothing() {
        type Change = fn(&mut Computer);
        let cases: [(&str, Change); 4] = [
            ("full", |computer| computer.free = Some(6_500_000_000)),
            ("unknown", |computer| computer.free = None),
            ("failed", |computer| {
                computer.export = Err("export failed".into())
            }),
            ("empty", |computer| computer.export = Ok(0)),
        ];
        for (name, change) in cases {
            let mut computer = Computer::with_a_leftover();
            change(&mut computer);
            let copies = folder(name);
            let problem = repair(&mut computer, &copies, false).unwrap_err();
            assert_eq!(
                problem.leftover_machine,
                Some(LeftoverMachine::CopyFailed),
                "{name}"
            );
            assert!(problem.said.contains("Nothing was deleted"), "{problem:?}");
            assert!(
                !computer
                    .did
                    .iter()
                    .any(|done| done.contains("unregister") || done.contains(" rm ")),
                "{name}: {:?}",
                computer.did
            );
            // Half a copy would be taken for one.
            assert!(!copies.join("copy.tar").exists(), "{name}");
            // Said yes to again, it goes on without one.
            assert_eq!(repair(&mut computer, &copies, true).unwrap(), None);
            assert!(!computer
                .distributions
                .iter()
                .any(|name| name == DISTRIBUTION));
            let _ = std::fs::remove_dir_all(copies);
        }
    }

    /// A connection somebody made themselves under the same name is not a machine's, and not ours.
    #[test]
    fn a_connection_that_is_not_a_machines_is_left_alone() {
        let mut computer = Computer::with_a_leftover();
        computer.connections = r#"[
            {"Name":"openbot","URI":"ssh://me@server.example/x","IsMachine":false,"ReadWrite":true},
            {"Name":"openbot-root","URI":"ssh://root@127.0.0.1:5/x","IsMachine":true,"ReadWrite":true}
        ]"#
        .into();
        repair(&mut computer, &folder("connection"), true).unwrap();
        assert_eq!(
            computer.changes(),
            vec![
                "podman system connection rm openbot-root",
                "wsl --unregister podman-openbot"
            ]
        );
    }

    #[test]
    fn the_drive_is_read_from_a_windows_path_and_from_nothing_else() {
        assert_eq!(drive_of(r"C:\Users\Maria\ArkAgent-copies"), Some('C'));
        assert_eq!(drive_of(r"\\?\D:\ArkAgent-copies"), Some('D'));
        for other in ["/home/maria", r"\\server\share", "", "';x"] {
            assert_eq!(drive_of(other), None, "{other}");
        }
    }

    #[test]
    fn a_leftover_that_would_not_go_is_not_called_gone() {
        let mut computer = Computer::with_a_leftover();
        computer.unregister = Err("in use".into());
        let problem = repair(&mut computer, &folder("stuck"), true).unwrap_err();
        assert!(problem.detail.unwrap().contains("in use"));
    }
}
