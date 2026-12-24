fn main() {
    // Without this, a new logo stays out of the app until something else is rebuilt.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
