//! The release's own code, and nothing else (Amgad, 8 Dec 2026: only BlackArk controls what runs).
//!
//! A release build of the desktop app carries one fingerprint: the SHA-256 of its own release's
//! `source.tar.gz`, built in by the release workflow (`ARK_SOURCE_SHA256`). With it:
//!
//! - the app downloads only its own version, from where it was built to download it, and keeps the
//!   archive only when its fingerprint matches (a copy beside the deployment, `.release/`);
//! - before every start, the kept archive is checked against the fingerprint again, and every file
//!   the deployment takes from it is compared with what is on disk. A file that differs is put back
//!   from the archive before anything runs.
//!
//! It carries a second fingerprint for the release's `container-images.json`, the list of container
//! images it runs (`ARK_IMAGES_SHA256`; v0.1.78): the list is kept and read only when it matches.
//!
//! A build without the fingerprint (a developer's machine, a branch build in CI) is not locked and
//! behaves as before.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

/// The fingerprint this build carries, when it is a release build.
pub fn built_in() -> Option<&'static str> {
    fingerprint_from(option_env!("ARK_SOURCE_SHA256"))
}

/// The fingerprint of the release's image list, when this is a release build.
pub fn images_built_in() -> Option<&'static str> {
    fingerprint_from(option_env!("ARK_IMAGES_SHA256"))
}

fn fingerprint_from(value: Option<&'static str>) -> Option<&'static str> {
    value
        .map(str::trim)
        .filter(|v| v.len() == 64 && v.chars().all(|c| c.is_ascii_hexdigit()))
}

/// Whether this build only runs its own release's code.
pub fn locked() -> bool {
    built_in().is_some()
}

/// This app's own release tag.
pub fn own_tag() -> String {
    format!(
        "v{}",
        crate::deployment_release::APP_VERSION.trim_start_matches('v')
    )
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Whether a downloaded archive is the one this build was made with.
pub fn matches(body: &[u8], expected: &str) -> bool {
    sha256_hex(body).eq_ignore_ascii_case(expected.trim())
}

/// Where the verified archive is kept, beside the deployment it was unpacked into.
pub fn kept_path(root: &Path) -> PathBuf {
    root.join(".release").join("source.tar.gz")
}

/// The files under `root` that differ from what the archive says they are, or are missing.
///
/// Only the entries the deployment takes from the archive (`deployment::destination_in`), and only
/// regular files: what the app writes beside them (settings, logs, installed packages, data) is not
/// part of the archive and is not looked at.
pub fn changed_files(root: &Path, archive: &[u8]) -> Result<Vec<PathBuf>, String> {
    let decoder = flate2::read::GzDecoder::new(archive);
    let mut tarball = tar::Archive::new(decoder);
    let entries = tarball
        .entries()
        .map_err(|error| format!("the kept release is not readable: {error}"))?;
    let mut changed = Vec::new();
    for entry in entries {
        let mut entry =
            entry.map_err(|error| format!("could not read the kept release: {error}"))?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let path = entry
            .path()
            .map_err(|error| format!("could not read a path in the kept release: {error}"))?
            .into_owned();
        let Some(destination) = crate::deployment::destination_in(root, &path)? else {
            continue;
        };
        let mut wanted = Vec::new();
        std::io::Read::read_to_end(&mut entry, &mut wanted)
            .map_err(|error| format!("could not read the kept release: {error}"))?;
        let same = std::fs::read(&destination)
            .map(|on_disk| on_disk == wanted)
            .unwrap_or(false);
        if !same {
            changed.push(destination);
        }
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::temp_root;

    fn archive(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut builder = tar::Builder::new(Vec::new());
        for (path, body) in files {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder
                .append_data(&mut header, format!("ark-v0.0.1/{path}"), *body)
                .unwrap();
        }
        let tar = builder.into_inner().unwrap();
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        std::io::Write::write_all(&mut encoder, &tar).unwrap();
        encoder.finish().unwrap()
    }

    #[test]
    fn only_a_sixty_four_character_hex_fingerprint_locks_a_build() {
        let real = "a".repeat(64);
        let leaked: &'static str = Box::leak(real.into_boxed_str());
        assert_eq!(fingerprint_from(Some(leaked)), Some(leaked));
        assert_eq!(fingerprint_from(Some("")), None);
        assert_eq!(fingerprint_from(Some("not-a-hash")), None);
        assert_eq!(fingerprint_from(None), None);
    }

    #[test]
    fn a_download_is_kept_only_when_its_fingerprint_matches() {
        let body = archive(&[("server/src/index.ts", b"one")]);
        assert!(matches(&body, &sha256_hex(&body)));
        assert!(matches(&body, &sha256_hex(&body).to_ascii_uppercase()));
        assert!(!matches(&body, &sha256_hex(b"something else")));
    }

    #[test]
    fn a_changed_or_missing_deployment_file_is_found_and_the_rest_is_left_alone() {
        let root = temp_root("source-lock-changed");
        std::fs::create_dir_all(root.join("server/src")).unwrap();
        std::fs::create_dir_all(root.join("docs/other")).unwrap();
        let body = archive(&[
            ("server/src/index.ts", b"one"),
            ("server/src/other.ts", b"two"),
            ("shared/plans.ts", b"three"),
            ("docs/other/x.md", b"not part of a deployment"),
        ]);
        crate::deployment::unpack(&root, &body).unwrap();
        assert!(changed_files(&root, &body).unwrap().is_empty());

        std::fs::write(root.join("server/src/index.ts"), b"edited").unwrap();
        std::fs::remove_file(root.join("shared/plans.ts")).unwrap();
        // Written by the app beside the deployment's files: not the archive's, not checked.
        std::fs::write(root.join(".env"), b"A=1").unwrap();
        std::fs::write(root.join("server/src/new.ts"), b"added").unwrap();
        let mut changed = changed_files(&root, &body).unwrap();
        changed.sort();
        assert_eq!(
            changed,
            [
                root.join("server/src/index.ts"),
                root.join("shared/plans.ts")
            ]
        );

        // Unpacking the kept archive again puts them back.
        crate::deployment::unpack(&root, &body).unwrap();
        assert!(changed_files(&root, &body).unwrap().is_empty());
        assert_eq!(
            std::fs::read(root.join("server/src/index.ts")).unwrap(),
            b"one"
        );
    }
}
