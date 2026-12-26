use crate::{
    core::{CoreManager, manager::RunningMode, service},
    process::AsyncHandler,
    utils::dirs,
};
use anyhow::{Result, anyhow};
use clash_verge_logging::{Type, logging};
use parking_lot::RwLock;
use std::{
    fs::File,
    io::Write as _,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager as _};
use tauri_plugin_clash_verge_sysinfo::Platform;
use zip::{ZipWriter, write::SimpleFileOptions};

/// Bundles the app, core and service logs into one archive in Downloads and reveals it,
/// so a tester can send a single file back.
pub async fn export_logs(app_handle: &AppHandle) -> Result<PathBuf> {
    let now = chrono::Local::now().format("%Y-%m-%d_%H-%M-%S");
    let dest_dir = ::dirs::download_dir()
        .or_else(::dirs::desktop_dir)
        .ok_or_else(|| anyhow!("no Downloads or Desktop folder"))?;
    let zip_path = dest_dir.join(format!("Openn-logs-{now}.zip"));
    let system_info = app_handle.state::<RwLock<Platform>>().read().to_string();
    let logs_dir = dirs::app_logs_dir()?;
    let service_logs_dir = dirs::service_logs_root_dir()?;
    // The service keeps the core log in a root-only folder, so it has to be asked for.
    let core_log = match *CoreManager::global().get_running_mode() {
        RunningMode::Service => Some(
            service::get_clash_log_snapshot_by_service()
                .await
                .unwrap_or_else(|err| {
                    logging!(warn, Type::Service, "failed to export the core log: {err:#}");
                    format!("Core log unavailable: {err:#}\n")
                }),
        ),
        RunningMode::Sidecar => None,
        RunningMode::NotRunning => Some("Core log unavailable: the core was not running during the export.\n".into()),
    };

    let path = zip_path.clone();
    AsyncHandler::spawn_blocking(move || -> Result<()> {
        let mut zip = ZipWriter::new(File::create(&path)?);
        let options = SimpleFileOptions::default();
        zip.start_file("system-info.txt", options)?;
        zip.write_all(system_info.as_bytes())?;
        if let Some(core_log) = core_log {
            zip.start_file("core.log", options)?;
            zip.write_all(core_log.as_bytes())?;
        }
        add_dir(&mut zip, &logs_dir, "logs", options)?;
        // Off macOS the service writes into the app logs folder.
        if service_logs_dir != logs_dir {
            add_dir(&mut zip, &service_logs_dir, "service-logs", options)?;
        }
        zip.finish()?;
        Ok(())
    })
    .await??;

    tauri_plugin_opener::reveal_item_in_dir(&zip_path)?;
    Ok(zip_path)
}

fn add_dir(zip: &mut ZipWriter<File>, dir: &Path, prefix: &str, options: SimpleFileOptions) -> Result<()> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Ok(());
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = format!("{prefix}/{}", entry.file_name().to_string_lossy());
        if path.is_dir() {
            add_dir(zip, &path, &name, options)?;
            continue;
        }
        // The privileged service may leave root-only files; one unreadable log should not sink the export.
        match std::fs::read(&path) {
            Ok(content) => {
                zip.start_file(name, options)?;
                zip.write_all(&content)?;
            }
            Err(err) => logging!(warn, Type::File, "Skipping unreadable log {}: {err}", path.display()),
        }
    }
    Ok(())
}
