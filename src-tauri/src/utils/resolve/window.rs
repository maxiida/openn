use dark_light::{Mode as SystemTheme, detect as detect_system_theme};
use tauri::utils::config::Color;
use tauri::webview::PageLoadEvent;
use tauri::{Theme, WebviewWindow};

use crate::{config::Config, core::handle, utils::resolve::window_script::build_window_initial_script};
#[cfg(target_os = "macos")]
use clash_verge_logging::logging;
use clash_verge_logging::{Type, logging_error};

const DARK_BACKGROUND_COLOR: Color = Color(31, 30, 29, 255); // #1F1E1D
const LIGHT_BACKGROUND_COLOR: Color = Color(255, 255, 255, 255); // #FFFFFF
const DARK_BACKGROUND_HEX: &str = "#1F1E1D";
const LIGHT_BACKGROUND_HEX: &str = "#FFFFFF";

const DEFAULT_WIDTH: f64 = 1016.0;
const DEFAULT_HEIGHT: f64 = 736.0;

// The toolbar and node cards lose their layout below this.
const MINIMAL_WIDTH: f64 = 860.0;
const MINIMAL_HEIGHT: f64 = 620.0;

#[cfg(target_os = "linux")]
const DEFAULT_DECORATIONS: bool = false;
#[cfg(not(target_os = "linux"))]
const DEFAULT_DECORATIONS: bool = true;

const fn restored_window_size_is_too_small(width: u32, height: u32) -> bool {
    width < MINIMAL_WIDTH as u32 || height < MINIMAL_HEIGHT as u32
}

fn restore_default_size_if_needed(window: &WebviewWindow) {
    let Ok(size) = window.outer_size() else {
        return;
    };

    if !restored_window_size_is_too_small(size.width, size.height) {
        return;
    }

    logging_error!(
        Type::Window,
        window.set_size(tauri::LogicalSize::new(DEFAULT_WIDTH, DEFAULT_HEIGHT))
    );
    logging_error!(Type::Window, window.center());
}

const TRANSPARENT_COLOR: Color = Color(0, 0, 0, 0);

/// Frosted glass relies on macOS vibrancy; elsewhere the window stays solid.
pub fn is_glass(enable_glass: Option<bool>) -> bool {
    cfg!(target_os = "macos") && enable_glass == Some(true)
}

fn window_background_color(theme_mode: Option<&str>, glass: bool) -> Color {
    if glass {
        return TRANSPARENT_COLOR;
    }
    let prefers_dark = match theme_mode {
        Some("dark") => true,
        Some("light") => false,
        _ => !matches!(detect_system_theme().ok(), Some(SystemTheme::Light)),
    };
    if prefers_dark {
        DARK_BACKGROUND_COLOR
    } else {
        LIGHT_BACKGROUND_COLOR
    }
}

/// Switches the window between solid and vibrancy-backed backgrounds.
pub fn apply_glass(window: &WebviewWindow, glass: bool, theme_mode: Option<&str>) {
    #[cfg(target_os = "macos")]
    {
        use tauri::utils::config::WindowEffectsConfig;
        use tauri::window::{Effect, EffectState};

        let effects = glass.then(|| WindowEffectsConfig {
            effects: vec![Effect::UnderWindowBackground],
            state: Some(EffectState::Active),
            radius: None,
            color: None,
        });
        logging_error!(Type::Window, window.set_effects(effects));
    }
    logging_error!(
        Type::Window,
        window.set_background_color(Some(window_background_color(theme_mode, glass)))
    );
}

/// Page the next created main window opens on, overriding the configured start page once.
static NEXT_START_PAGE: std::sync::Mutex<Option<&'static str>> = std::sync::Mutex::new(None);

pub fn open_next_window_at(path: &'static str) {
    if let Ok(mut next) = NEXT_START_PAGE.lock() {
        *next = Some(path);
    }
}

pub async fn build_new_window() -> Result<WebviewWindow, String> {
    let app_handle = handle::Handle::app_handle();

    let config = Config::verge().await;
    let latest = config.latest_arc();
    let next_page = NEXT_START_PAGE.lock().ok().and_then(|mut next| next.take());
    let start_page = next_page.unwrap_or_else(|| latest.start_page.as_deref().unwrap_or("/"));
    let glass = is_glass(latest.enable_glass);
    let initial_theme_mode = match latest.theme_mode.as_deref() {
        Some("dark") => "dark",
        Some("light") => "light",
        _ => "system",
    };

    let resolved_theme = match initial_theme_mode {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None,
    };

    let background_color = window_background_color(latest.theme_mode.as_deref(), glass);

    // An opaque loading overlay would hide the glass and then flash as it fades out.
    let (dark_background, light_background) = if glass {
        ("transparent", "transparent")
    } else {
        (DARK_BACKGROUND_HEX, LIGHT_BACKGROUND_HEX)
    };
    let initial_script = build_window_initial_script(initial_theme_mode, dark_background, light_background);

    let mut builder = tauri::WebviewWindowBuilder::new(
        app_handle,
        "main", /* the unique window label */
        tauri::WebviewUrl::App(start_page.into()),
    )
    .title("Openn")
    .center()
    .decorations(DEFAULT_DECORATIONS)
    .fullscreen(false)
    .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
    .min_inner_size(MINIMAL_WIDTH, MINIMAL_HEIGHT)
    .visible(false) // 等待主题色准备好后再展示，避免启动色差
    .initialization_script(&initial_script)
    .general_autofill_enabled(false) // 禁用自动填充
    .on_page_load(move |window, payload| {
        if payload.event() != PageLoadEvent::Finished {
            return;
        }

        logging_error!(Type::Window, window.show());
        logging_error!(Type::Window, window.set_focus());
    });

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            // Built transparent so the glass appearance can be switched on and off at runtime.
            .transparent(true);
    }

    if let Some(theme) = resolved_theme {
        builder = builder.theme(Some(theme));
    }

    builder = builder.background_color(background_color);

    match builder.build() {
        Ok(window) => {
            logging_error!(Type::Window, window.set_background_color(Some(background_color)));
            if glass {
                apply_glass(&window, true, latest.theme_mode.as_deref());
            }
            restore_default_size_if_needed(&window);
            #[cfg(target_os = "macos")]
            zoom_instead_of_fullscreen(&window);
            // A new page supersedes any reload marker left by the old window.
            #[cfg(target_os = "macos")]
            take_webview_needs_reload();
            Ok(window)
        }
        Err(e) => Err(e.to_string()),
    }
}

/// The transparent glass window does not fill a full-screen Space, so the green button zooms instead.
#[cfg(target_os = "macos")]
fn zoom_instead_of_fullscreen(window: &WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};

    let target = window.clone();
    logging_error!(
        Type::Window,
        window.run_on_main_thread(move || {
            let Ok(ns_window) = target.ns_window() else {
                return;
            };
            // SAFETY: Tauri hands out the live NSWindow pointer, used here on the main thread.
            let ns_window = unsafe { &*ns_window.cast::<NSWindow>() };
            let behavior = ns_window.collectionBehavior();
            ns_window.setCollectionBehavior(
                (behavior - NSWindowCollectionBehavior::FullScreenPrimary) | NSWindowCollectionBehavior::FullScreenNone,
            );
        })
    );
}

/// Defers recovery of a terminated hidden main webview until its next activation.
#[cfg(target_os = "macos")]
static WEBVIEW_NEEDS_RELOAD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(target_os = "macos")]
pub fn take_webview_needs_reload() -> bool {
    WEBVIEW_NEEDS_RELOAD.swap(false, std::sync::atomic::Ordering::SeqCst)
}

///
/// macOS may kill hidden WebContent under memory pressure. Clean orphaned Mihomo subscriptions,
/// reload visible webviews immediately, and defer a hidden main-window reload until activation.
/// Registering this callback replaces Tauri's default automatic reload.
#[cfg(target_os = "macos")]
pub fn on_web_content_process_terminated(webview: &tauri::Webview) {
    if handle::Handle::global().is_exiting() {
        return;
    }

    logging!(
        warn,
        Type::Window,
        "WebView 渲染进程已被系统终止（label={}），开始恢复",
        webview.label()
    );

    let window = webview.window();
    let is_user_visible = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false);

    // Only the main window has a path that consumes the deferred marker.
    let is_main_window = webview.label() == "main";
    let reload_now = is_user_visible || !is_main_window;

    if !reload_now {
        WEBVIEW_NEEDS_RELOAD.store(true, std::sync::atomic::Ordering::SeqCst);
        logging!(info, Type::Window, "窗口不可见，页面将在下次打开窗口时重载");
    }

    // Clean before reload so cleanup cannot remove subscriptions created by the new page.
    let webview = webview.clone();
    crate::process::AsyncHandler::spawn(move || async move {
        if let Err(err) = handle::Handle::mihomo().clear_all_ws_connections() {
            logging!(warn, Type::Window, "清理 Mihomo WebSocket 连接失败: {err}");
        } else {
            logging!(info, Type::Window, "已清理全部 Mihomo WebSocket 连接");
        }
        if reload_now {
            logging_error!(Type::Window, webview.reload());
        }
    });
}

/// Consumes the shared marker for native unminimize paths that bypass `activate_window`.
#[cfg(target_os = "macos")]
pub fn reload_main_window_if_needed() {
    if !take_webview_needs_reload() {
        return;
    }
    let Some(window) = crate::utils::window_manager::WindowManager::get_main_window() else {
        return;
    };
    logging!(info, Type::Window, "渲染进程曾被系统终止，窗口聚焦后重载页面");
    if let Err(e) = window.reload() {
        logging!(warn, Type::Window, "重载页面失败: {e}");
    }
}
