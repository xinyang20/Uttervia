fn main() {
    #[cfg(target_os = "macos")]
    {
        println!("cargo:rustc-link-lib=framework=Speech");
        println!("cargo:rerun-if-changed=src/capsule_panel.m");
        cc::Build::new()
            .file("src/capsule_panel.m")
            .flag("-fobjc-arc")
            .compile("uttervia_capsule_panel");
        println!("cargo:rerun-if-changed=src/output/selection_paste.m");
        cc::Build::new()
            .file("src/output/selection_paste.m")
            .flag("-fobjc-arc")
            .compile("uttervia_selection_paste");
    }

    #[cfg(target_os = "windows")]
    println!(
        "cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
    );

    tauri_build::build()
}
