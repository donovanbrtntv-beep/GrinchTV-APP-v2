use std::env;
use std::io;

fn main() -> io::Result<()> {
    println!("cargo:rerun-if-changed=../electron/icon.ico");
    println!("cargo:rerun-if-changed=../electron/icon.png");
    println!("cargo:rerun-if-env-changed=GRINCHTV_VERSION");

    let version = env::var("GRINCHTV_VERSION")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "v1.0".to_string());
    println!("cargo:rustc-env=GRINCHTV_VERSION={}", version);

    if env::var_os("CARGO_CFG_WINDOWS").is_some() {
        let mut res = winres::WindowsResource::new();
        res.set_icon("../electron/icon.ico");
        res.compile()?;
    }

    Ok(())
}
