// NSH 0.8 accepts a Cargo executable, not extra Cargo arguments. Keep its cwd, argv and
// toolchain intact (including Windows paths); only this Web build receives the patch.
use std::{env, fs, io, path::Path, process::Command};

fn main() -> io::Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    // A CLI built inside the upstream checkout can report the same release, but generate
    // path dependencies that a crates.io patch cannot replace. Refuse that runtime.
    if args.first().is_some_and(|a| a == "build")
        && args
            .windows(2)
            .any(|a| a[0] == "--target" && a[1] == "wasm32-unknown-unknown")
    {
        let manifest = args
            .windows(2)
            .find(|a| a[0] == "--manifest-path")
            .ok_or_else(|| io::Error::other("missing NSH workspace manifest"))?;
        let web = Path::new(&manifest[1])
            .with_file_name("web")
            .join("Cargo.toml");
        let pin = concat!(
            "nsh-platform-web = { version = \"=",
            env!("ETA_WEB_SDK"),
            "\", default-features = false }"
        );
        if !fs::read_to_string(web)?.lines().any(|line| line == pin) {
            return Err(io::Error::other(
                "use the pinned NSH release; its Web SDK must come from the registry",
            ));
        }
    }
    let config = env::current_exe()?
        .with_file_name("config")
        .join("web.toml");
    let cargo = env::var_os("ETA_WEB_CARGO").expect("missing underlying Cargo executable");
    let mut cmd = Command::new(&cargo);
    // NSH passes its wasm rustflags as `build ... --config ...`. Cargo discards
    // pre-subcommand --config values when that happens. Keep both in the same
    // argument scope and never pass our option through to a program after `--`.
    let end = args
        .iter()
        .position(|arg| arg == "--")
        .unwrap_or(args.len());
    cmd.env("CARGO", &cargo)
        .args(&args[..end])
        .arg("--config")
        .arg(config)
        .args(&args[end..]);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        Err(cmd.exec())
    }
    #[cfg(not(unix))]
    std::process::exit(cmd.status()?.code().unwrap_or(1))
}
