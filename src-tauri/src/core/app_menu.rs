use crate::{core::handle, feat, process::AsyncHandler, utils::window_manager::WindowManager};
use clash_verge_i18n::t;
use clash_verge_logging::{Type, logging};
use objc2_foundation::{NSArray, NSString, NSUserDefaults};
use tauri::{
    AppHandle, Manager as _, WebviewUrl, WebviewWindowBuilder, Wry,
    menu::{Menu, MenuBuilder, MenuEvent, MenuItem, SubmenuBuilder},
};
use tauri_plugin_dialog::{DialogExt as _, MessageDialogKind};

const ABOUT: &str = "app_menu_about";
const ABOUT_WINDOW: &str = "about";
const FEEDBACK_URL: &str = "https://github.com/maxiida/openn/issues/new";
const SETTINGS: &str = "app_menu_settings";
const CHECK_UPDATE: &str = "app_menu_check_update";
const FEEDBACK: &str = "app_menu_feedback";
const EXPORT_LOGS: &str = "app_menu_export_logs";
const REPAIR: &str = "app_menu_repair";
const UNINSTALL: &str = "app_menu_uninstall";

// Replaces Tauri's default File/View/Window/Help menus. The Edit menu stays because
// WKWebView only receives ⌘C/⌘V/⌘Z through menu key equivalents.
pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let settings = MenuItem::with_id(app, SETTINGS, t!("menu.settings"), true, Some("Cmd+,"))?;
    let app_menu = SubmenuBuilder::new(app, "Openn")
        .text(ABOUT, t!("menu.about"))
        .text(CHECK_UPDATE, t!("menu.checkUpdate"))
        .separator()
        .item(&settings)
        .separator()
        .hide_with_text(t!("menu.hide"))
        .hide_others_with_text(t!("menu.hideOthers"))
        .show_all_with_text(t!("menu.showAll"))
        .separator()
        .quit_with_text(t!("menu.quit"))
        .build()?;
    let edit_menu = SubmenuBuilder::new(app, t!("menu.edit"))
        .undo_with_text(t!("menu.undo"))
        .redo_with_text(t!("menu.redo"))
        .separator()
        .cut_with_text(t!("menu.cut"))
        .copy_with_text(t!("menu.copy"))
        .paste_with_text(t!("menu.paste"))
        .select_all_with_text(t!("menu.selectAll"))
        .build()?;
    let help_menu = SubmenuBuilder::new(app, t!("menu.help"))
        .text(FEEDBACK, t!("menu.feedback"))
        .text(REPAIR, t!("menu.repair"))
        .text(EXPORT_LOGS, t!("menu.exportLogs"))
        .separator()
        .text(UNINSTALL, t!("menu.uninstall"))
        .build()?;
    MenuBuilder::new(app)
        .items(&[&app_menu, &edit_menu, &help_menu])
        .build()
}

// AppKit's own About panel cannot be styled, so About is a small window of its own.
fn open_about(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(ABOUT_WINDOW) {
        let _ = window.set_focus();
        return;
    }
    let app = app.clone();
    AsyncHandler::spawn(move || async move {
        let language = crate::config::Config::verge().await.latest_arc().language.clone();
        let commit = env!("OPENN_BUILD_COMMIT");
        let version = if commit.is_empty() {
            env!("CARGO_PKG_VERSION").to_owned()
        } else {
            format!("{} ({commit})", env!("CARGO_PKG_VERSION"))
        };
        let info = serde_json::json!({
            "language": clash_verge_i18n::current_language(language.as_deref()),
            "version": t!("menu.aboutVersion", version = version),
            "date": env!("OPENN_BUILD_DATE"),
            "support": t!("menu.support"),
        });
        let built = WebviewWindowBuilder::new(&app, ABOUT_WINDOW, WebviewUrl::App("about.html".into()))
            .title("")
            .inner_size(300.0, 380.0)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .center()
            .initialization_script(format!("window.__OPENN_ABOUT__ = {info};"))
            // The page's buttons are plain links; they open in the browser, never in this window.
            .on_navigation(|url| {
                if !matches!(url.scheme(), "http" | "https") || url.host_str() == Some("localhost") {
                    return true;
                }
                let opened = if url.as_str() == FEEDBACK_URL {
                    crate::cmd::open_feedback_issue().map_err(|err| format!("{err:?}"))
                } else {
                    open::that(url.as_str()).map_err(|err| err.to_string())
                };
                if let Err(err) = opened {
                    logging!(warn, Type::System, "Failed to open {url}: {err}");
                }
                false
            })
            .build();
        if let Err(err) = built {
            logging!(warn, Type::Window, "Failed to open the About window: {err}");
        }
    });
}

/// AppKit localizes the items it adds to the menus (Start Dictation, Emoji & Symbols) from this
/// key, read once at launch, so a changed language reaches them on the next start. It also feeds
/// the system language lookup, so it has to be written before the locale is resolved.
pub fn sync_appkit_language(language: Option<&str>) {
    let key = NSString::from_str("AppleLanguages");
    let defaults = NSUserDefaults::standardUserDefaults();
    match language.filter(|language| !language.is_empty()) {
        Some(language) => {
            let code = if clash_verge_i18n::current_language(Some(language)) == "zh" {
                "zh-Hans"
            } else {
                "en"
            };
            let languages = NSArray::from_retained_slice(&[NSString::from_str(code)]);
            unsafe { defaults.setObject_forKey(Some(&languages), &key) };
        }
        None => defaults.removeObjectForKey(&key),
    }
}

/// Rebuilds the menu after the UI language changes; the first build runs before settings load.
pub fn refresh() {
    let app = handle::Handle::app_handle();
    if let Err(err) = build(app).and_then(|menu| app.set_menu(menu)) {
        logging!(warn, Type::Setup, "Failed to rebuild the app menu: {err}");
    }
}

fn open_settings(path: &'static str) {
    AsyncHandler::spawn(move || async move {
        let _ = WindowManager::show_main_window().await;
        handle::Handle::navigate(path);
    });
}

// Also receives tray menu events, which the tray handles itself.
pub fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id.as_ref() {
        ABOUT => open_about(app),
        SETTINGS => open_settings("/settings"),
        // The settings page owns the confirmation dialogs for these.
        CHECK_UPDATE => open_settings("/settings?help=update"),
        FEEDBACK => {
            if let Err(err) = crate::cmd::open_feedback_issue() {
                logging!(warn, Type::System, "Failed to open the feedback page: {err:?}");
            }
        }
        REPAIR => open_settings("/settings?help=repair"),
        UNINSTALL => open_settings("/settings?help=uninstall"),
        EXPORT_LOGS => {
            let app = app.clone();
            AsyncHandler::spawn(move || async move {
                if let Err(err) = feat::export_logs(&app).await {
                    logging!(error, Type::File, "Failed to export logs: {err:#}");
                    app.dialog()
                        .message(t!("menu.exportLogsFailed"))
                        .kind(MessageDialogKind::Error)
                        .show(|_| {});
                }
            });
        }
        _ => {}
    }
}
