use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=UOFFICE_TARGET_WIN7");
    println!("cargo:rerun-if-env-changed=UOFFICE_WIN7_THUNK_OBJ");
    println!("cargo:rerun-if-env-changed=UOFFICE_DIST_DIR");
    println!("cargo:rerun-if-changed=../universal-office/dist");

    // Resolve frontend dist directory for rust-embed so clean checkouts without dist/ never fail to compile.
    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
    let custom_dist = std::env::var("UOFFICE_DIST_DIR")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);

    let default_dist = manifest_dir.join("..").join("universal-office").join("dist");
    let chosen_dist = match custom_dist {
        Some(dir) if dir.is_dir() => dir,
        _ if default_dist.is_dir() => default_dist,
        _ => {
            let fallback = PathBuf::from(std::env::var("OUT_DIR").unwrap_or_else(|_| ".".into()))
                .join("empty-dist");
            let _ = std::fs::create_dir_all(&fallback);
            fallback
        }
    };
    let canonical_dist = std::fs::canonicalize(&chosen_dist).unwrap_or(chosen_dist);
    println!(
        "cargo:rustc-env=UOFFICE_DIST_DIR={}",
        canonical_dist.display()
    );

    #[cfg(target_os = "windows")]
    configure_windows_win7_thunk();
}

#[cfg(target_os = "windows")]
fn configure_windows_win7_thunk() {
    // Option 1: Explicit local YY_Thunks_for_Win7.obj supplied via env var (offline-friendly & deterministic).
    if let Ok(obj_path) = std::env::var("UOFFICE_WIN7_THUNK_OBJ") {
        let trimmed = obj_path.trim();
        if !trimmed.is_empty() {
            let path = PathBuf::from(trimmed);
            if path.is_file() {
                println!("cargo:rerun-if-changed={}", path.display());
                println!("cargo:rustc-link-arg={}", path.display());
                let is_release = std::env::var("PROFILE").as_deref() == Ok("release");
                if is_release {
                    println!("cargo:rustc-link-arg=/SUBSYSTEM:WINDOWS,6.01");
                } else {
                    println!("cargo:rustc-link-arg=/SUBSYSTEM:CONSOLE,6.01");
                }
                return;
            } else {
                println!(
                    "cargo:warning=UOFFICE_WIN7_THUNK_OBJ points to a missing file: {}",
                    path.display()
                );
            }
        }
    }

    // Option 2: Automated thunk-rs integration when built with `--features win7-thunk` and `UOFFICE_TARGET_WIN7=1`.
    #[cfg(feature = "win7-thunk")]
    {
        if std::env::var("UOFFICE_TARGET_WIN7").as_deref() == Ok("1") {
            thunk::thunk();
            let is_release = std::env::var("PROFILE").as_deref() == Ok("release");
            if is_release {
                println!("cargo:rustc-link-arg=/SUBSYSTEM:WINDOWS,6.01");
            } else {
                println!("cargo:rustc-link-arg=/SUBSYSTEM:CONSOLE,6.01");
            }
        }
    }
}
