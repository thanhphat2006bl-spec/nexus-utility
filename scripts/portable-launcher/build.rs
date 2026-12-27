use std::{env, path::PathBuf, process::Command};

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let rc_path = manifest_dir.join("app.rc");
    let ico_path = manifest_dir.join("../../src/renderer/assets/app.ico");
    println!("cargo:rerun-if-changed={}", rc_path.display());
    println!("cargo:rerun-if-changed={}", ico_path.display());

    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let obj_path = out_dir.join("orb_app_res.o");

    let status = Command::new("windres")
        .arg("-I")
        .arg(&manifest_dir)
        .arg("-i")
        .arg(&rc_path)
        .arg("-O")
        .arg("coff")
        .arg("-o")
        .arg(&obj_path)
        .status()
        .expect("windres failed to start; ensure windres.exe is on PATH");

    if !status.success() {
        panic!("windres exited with status: {status}");
    }

    println!("cargo:rustc-link-arg-bins={}", obj_path.display());
}
