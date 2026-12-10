use super::CmdResult;
use crate::{cmd::StringifyErr as _, core::SilentUpdater, feat, utils::dirs};
use smartstring::alias::String;
use tauri::AppHandle;

#[tauri::command]
pub async fn open_app_dir() -> CmdResult<()> {
    let app_dir = dirs::app_home_dir().stringify_err()?;
    open::that(app_dir).stringify_err()
}

#[tauri::command]
pub async fn open_core_dir() -> CmdResult<()> {
    let core_dir = tauri::utils::platform::current_exe().stringify_err()?;
    let core_dir = core_dir.parent().ok_or("failed to get core dir")?;
    open::that(core_dir).stringify_err()
}

#[tauri::command]
pub async fn open_logs_dir() -> CmdResult<()> {
    let log_dir = dirs::app_logs_dir().stringify_err()?;
    open::that(log_dir).stringify_err()
}

#[tauri::command]
pub async fn export_logs(app_handle: AppHandle) -> CmdResult<()> {
    feat::export_logs(&app_handle).await.map(|_| ()).stringify_err()
}

#[tauri::command]
pub async fn exit_app() {
    feat::quit().await;
}

#[tauri::command]
pub async fn restart_app() -> CmdResult<()> {
    feat::restart_app().await;
    Ok(())
}

/// Returns the version that is downloaded and ready to install, if any.
#[tauri::command]
pub async fn check_app_update(app_handle: AppHandle) -> CmdResult<Option<std::string::String>> {
    SilentUpdater::global().check_now(&app_handle).await.stringify_err()
}

#[derive(serde::Serialize)]
pub struct UpdateStatus {
    /// Downloaded and ready to install.
    ready: Option<std::string::String>,
    /// Newer but not downloaded, because auto-update is off.
    available: Option<std::string::String>,
    up_to_date: bool,
}

#[tauri::command]
pub fn get_update_status() -> UpdateStatus {
    let updater = SilentUpdater::global();
    UpdateStatus {
        ready: updater.pending_version(),
        available: updater.available_version(),
        up_to_date: updater.is_up_to_date(),
    }
}

#[tauri::command]
pub async fn install_app_update() -> CmdResult<()> {
    SilentUpdater::global().install_pending().await.stringify_err()?;
    feat::restart_app().await;
    Ok(())
}

#[tauri::command]
pub fn open_feedback_issue() -> CmdResult<()> {
    let os = std::process::Command::new("sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .and_then(|out| std::string::String::from_utf8(out.stdout).ok())
        .map(|v| format!("macOS {}", v.trim()))
        .unwrap_or_else(|| std::env::consts::OS.to_owned());
    let body = format!(
        "<!-- 请描述遇到的问题，有截图更好 / Describe the problem; screenshots help -->\n\n\n---\nOpenn {} · {os} ({})",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::ARCH,
    );
    let url = tauri::Url::parse_with_params("https://github.com/maxiida/openn/issues/new", [("body", body)])
        .stringify_err()?;
    open::that(url.as_str()).stringify_err()
}

#[tauri::command]
pub fn open_repo_page() -> CmdResult<()> {
    open::that("https://github.com/maxiida/openn").stringify_err()
}

#[tauri::command]
pub fn get_app_dir() -> CmdResult<String> {
    let app_home_dir = dirs::app_home_dir().stringify_err()?.to_string_lossy().into();
    Ok(app_home_dir)
}

#[tauri::command]
pub async fn download_icon_cache(url: String, name: String) -> CmdResult<String> {
    feat::download_icon_cache(url, name).await
}

#[tauri::command]
pub async fn copy_icon_file(path: String, icon_info: feat::IconInfo) -> CmdResult<String> {
    feat::copy_icon_file(path, icon_info).await
}
