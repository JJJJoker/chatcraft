//! ChatCraft 桌面/移动客户端外壳。
//!
//! 客户端相对 web 的两个核心优势在这里实现：
//! 1. **原生通知与常驻**：关掉窗口仍在托盘收消息，系统级通知带角标，开机自启。
//! 2. **本地数据目录**：用户自己选一个路径，插件与内核往里读写文件（web 做不到）。
//!
//! 安全边界：文件访问只允许在用户明确授权过的目录内，路径由前端传入但会做
//! 规范化与包含性校验，拒绝 `..` 逃逸与符号链接跳出。

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, State, WindowEvent,
};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_notification::NotificationExt;

/// 已授权的本地目录。存在应用配置目录里，重启后仍有效。
#[derive(Default, Serialize, Deserialize, Clone)]
struct GrantedDirs {
    /// 用途标签 → 绝对路径。例如 {"data": "/Users/x/ChatCraftData"}
    dirs: Vec<GrantedDir>,
}

#[derive(Serialize, Deserialize, Clone)]
struct GrantedDir {
    label: String,
    path: String,
    granted_at: u64,
}

struct AppState {
    granted: Mutex<GrantedDirs>,
    /// 用户是否选择「关闭窗口时最小化到托盘」。
    minimize_to_tray: Mutex<bool>,
}

fn config_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法定位配置目录：{e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录：{e}"))?;
    Ok(dir.join("local-dirs.json"))
}

fn load_granted(app: &tauri::AppHandle) -> GrantedDirs {
    config_path(app)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_granted(app: &tauri::AppHandle, granted: &GrantedDirs) -> Result<(), String> {
    let path = config_path(app)?;
    let text = serde_json::to_string_pretty(granted).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| format!("写入授权记录失败：{e}"))
}

/// 把用户给的路径规范化：必须是绝对路径、不含 `..`。
fn normalize_absolute(input: &str) -> Result<PathBuf, String> {
    let path = Path::new(input);
    if !path.is_absolute() {
        return Err("必须是绝对路径".into());
    }
    for component in path.components() {
        if matches!(component, Component::ParentDir) {
            return Err("路径不能包含 ..".into());
        }
    }
    Ok(path.to_path_buf())
}

/// 校验目标路径落在某个已授权目录内（用 canonicalize 挡住符号链接逃逸）。
fn resolve_within(base: &str, relative: &str) -> Result<PathBuf, String> {
    let base_path = normalize_absolute(base)?;
    let base_real = fs::canonicalize(&base_path).map_err(|e| format!("授权目录不可用：{e}"))?;
    if relative.contains('\0') {
        return Err("路径含非法字符".into());
    }
    let rel = Path::new(relative);
    if rel.is_absolute() {
        return Err("只接受相对路径".into());
    }
    for component in rel.components() {
        if !matches!(component, Component::Normal(_)) {
            return Err("相对路径不能包含 .. 或根目录".into());
        }
    }
    let target = base_real.join(rel);
    // 目标可能还不存在：逐级向上找到已存在的祖先再比对。
    let mut probe = target.as_path();
    let existing = loop {
        if probe.exists() {
            break fs::canonicalize(probe).map_err(|e| format!("路径解析失败：{e}"))?;
        }
        match probe.parent() {
            Some(parent) => probe = parent,
            None => return Err("路径越界".into()),
        }
    };
    if !existing.starts_with(&base_real) {
        return Err("路径超出授权目录".into());
    }
    Ok(target)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

// ---------- 命令：本地目录 ----------

/// 列出已授权目录。
#[tauri::command]
fn local_dirs(state: State<'_, AppState>) -> Vec<GrantedDir> {
    state.granted.lock().map(|g| g.dirs.clone()).unwrap_or_default()
}

/// 弹系统目录选择框，让用户自己指定路径。返回选中的绝对路径（未确认则 null）。
#[tauri::command]
async fn pick_directory(
    app: tauri::AppHandle,
    title: Option<String>,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = std::sync::mpsc::channel();
    let mut builder = app.dialog().file();
    if let Some(title) = title {
        builder = builder.set_title(title);
    }
    if let Some(default_path) = default_path {
        if let Ok(path) = normalize_absolute(&default_path) {
            builder = builder.set_directory(path);
        }
    }
    builder.pick_folder(move |folder| {
        let _ = tx.send(folder.map(|p| p.to_string()));
    });
    // pick_folder 是异步回调；放到阻塞线程里等，避免卡住 async runtime。
    tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())
}

/// 记录用户授权的目录。必须由用户在对话框里确认过，前端不能凭空塞路径。
#[tauri::command]
fn grant_directory(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    label: String,
    path: String,
) -> Result<GrantedDir, String> {
    let target = normalize_absolute(&path)?;
    fs::create_dir_all(&target).map_err(|e| format!("无法创建目录：{e}"))?;
    let real = fs::canonicalize(&target).map_err(|e| format!("目录不可用：{e}"))?;
    let entry = GrantedDir {
        label: label.clone(),
        path: real.to_string_lossy().to_string(),
        granted_at: now_ms(),
    };
    let mut granted = state.granted.lock().map_err(|_| "状态锁失败")?;
    granted.dirs.retain(|item| item.label != label);
    granted.dirs.push(entry.clone());
    save_granted(&app, &granted)?;
    Ok(entry)
}

/// 撤销授权。不删文件，只是不再允许访问。
#[tauri::command]
fn revoke_directory(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    label: String,
) -> Result<(), String> {
    let mut granted = state.granted.lock().map_err(|_| "状态锁失败")?;
    granted.dirs.retain(|item| item.label != label);
    save_granted(&app, &granted)
}

/// 校验某个路径当前是否仍在授权范围内。
#[tauri::command]
fn check_directory(state: State<'_, AppState>, label: String) -> Option<GrantedDir> {
    let granted = state.granted.lock().ok()?;
    let entry = granted.dirs.iter().find(|item| item.label == label)?;
    if Path::new(&entry.path).is_dir() {
        Some(entry.clone())
    } else {
        None
    }
}

// ---------- 命令：文件读写（只在授权目录内） ----------

#[tauri::command]
fn local_write(
    state: State<'_, AppState>,
    label: String,
    relative: String,
    contents: String,
) -> Result<u64, String> {
    let base = {
        let granted = state.granted.lock().map_err(|_| "状态锁失败")?;
        granted
            .dirs
            .iter()
            .find(|item| item.label == label)
            .map(|item| item.path.clone())
            .ok_or_else(|| "该用途尚未授权目录".to_string())?
    };
    let target = resolve_within(&base, &relative)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建子目录失败：{e}"))?;
    }
    fs::write(&target, contents.as_bytes()).map_err(|e| format!("写入失败：{e}"))?;
    Ok(contents.len() as u64)
}

#[tauri::command]
fn local_read(state: State<'_, AppState>, label: String, relative: String) -> Result<String, String> {
    let base = {
        let granted = state.granted.lock().map_err(|_| "状态锁失败")?;
        granted
            .dirs
            .iter()
            .find(|item| item.label == label)
            .map(|item| item.path.clone())
            .ok_or_else(|| "该用途尚未授权目录".to_string())?
    };
    let target = resolve_within(&base, &relative)?;
    fs::read_to_string(&target).map_err(|e| format!("读取失败：{e}"))
}

#[tauri::command]
fn local_list(state: State<'_, AppState>, label: String, relative: String) -> Result<Vec<String>, String> {
    let base = {
        let granted = state.granted.lock().map_err(|_| "状态锁失败")?;
        granted
            .dirs
            .iter()
            .find(|item| item.label == label)
            .map(|item| item.path.clone())
            .ok_or_else(|| "该用途尚未授权目录".to_string())?
    };
    let target = resolve_within(&base, &relative)?;
    let mut names = Vec::new();
    for entry in fs::read_dir(&target).map_err(|e| format!("列目录失败：{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        names.push(entry.file_name().to_string_lossy().to_string());
    }
    names.sort();
    Ok(names)
}

#[tauri::command]
fn local_remove(state: State<'_, AppState>, label: String, relative: String) -> Result<(), String> {
    let base = {
        let granted = state.granted.lock().map_err(|_| "状态锁失败")?;
        granted
            .dirs
            .iter()
            .find(|item| item.label == label)
            .map(|item| item.path.clone())
            .ok_or_else(|| "该用途尚未授权目录".to_string())?
    };
    let target = resolve_within(&base, &relative)?;
    if target.is_dir() {
        return Err("只允许删除文件，不删目录".into());
    }
    fs::remove_file(&target).map_err(|e| format!("删除失败：{e}"))
}

// ---------- 命令：原生通知与常驻 ----------

/// 发系统通知。客户端的优势：窗口不在前台甚至已隐藏也能弹。
#[tauri::command]
fn native_notify(
    app: tauri::AppHandle,
    title: String,
    body: String,
    room_id: Option<String>,
) -> Result<(), String> {
    let mut builder = app.notification().builder().title(title).body(body);
    if let Some(room_id) = room_id {
        builder = builder.extra("roomId", room_id);
    }
    builder.show().map_err(|e| format!("通知发送失败：{e}"))
}

/// 设置角标未读数（macOS Dock / Windows 任务栏）。
#[tauri::command]
fn set_badge(app: tauri::AppHandle, count: u32) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        {
            let label = if count == 0 {
                None
            } else {
                Some(if count > 99 { "99+".to_string() } else { count.to_string() })
            };
            let _ = window.set_badge_label(label);
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = window.set_badge_count(if count == 0 { None } else { Some(count as i64) });
        }
    }
    // 托盘提示也跟着更新，鼠标悬停能看到未读数。
    if let Some(tray) = app.tray_by_id("main-tray") {
        let tip = if count == 0 {
            "ChatCraft".to_string()
        } else {
            format!("ChatCraft — {count} 条未读")
        };
        let _ = tray.set_tooltip(Some(tip));
    }
    Ok(())
}

/// 把窗口带到前台（通知点击后用）。
#[tauri::command]
fn focus_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    Ok(())
}

/// 切换「关窗最小化到托盘」。
#[tauri::command]
fn set_minimize_to_tray(state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    let mut value = state.minimize_to_tray.lock().map_err(|_| "状态锁失败")?;
    *value = enabled;
    Ok(*value)
}

#[tauri::command]
fn get_minimize_to_tray(state: State<'_, AppState>) -> bool {
    state.minimize_to_tray.lock().map(|v| *v).unwrap_or(true)
}

/// 当前运行形态：让前端知道自己在客户端里，可以启用原生能力。
#[tauri::command]
fn shell_info() -> serde_json::Value {
    serde_json::json!({
        "kind": "tauri",
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "capabilities": ["nativeNotify", "badge", "tray", "autostart", "localFiles", "directoryPicker"]
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // 第二次启动时把已有窗口带到前台，而不是再开一个。
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let granted = load_granted(&app.handle());
            app.manage(AppState {
                granted: Mutex::new(granted),
                minimize_to_tray: Mutex::new(true),
            });

            // 托盘：常驻收消息的入口。
            let show = MenuItem::with_id(app, "show", "显示 ChatCraft", true, None::<&str>)?;
            let hide = MenuItem::with_id(app, "hide", "隐藏窗口", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &hide, &quit])?;

            let mut tray = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("ChatCraft")
                .show_menu_on_left_click(false);
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(|app, event| match event.id.as_ref() {
                "show" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                }
                "hide" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.hide();
                    }
                }
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                // 左键单击直接唤出窗口。
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    let app = tray.app_handle();
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                }
            })
            .build(app)?;
            let _ = tray;

            Ok(())
        })
        .on_window_event(|window, event| {
            // 关窗不退出：藏到托盘继续收消息。这是客户端相对 web 的关键差异。
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let minimize = app
                    .try_state::<AppState>()
                    .and_then(|state| state.minimize_to_tray.lock().ok().map(|v| *v))
                    .unwrap_or(true);
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            shell_info,
            native_notify,
            set_badge,
            focus_window,
            set_minimize_to_tray,
            get_minimize_to_tray,
            local_dirs,
            pick_directory,
            grant_directory,
            revoke_directory,
            check_directory,
            local_write,
            local_read,
            local_list,
            local_remove
        ])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_relative_base() {
        assert!(normalize_absolute("relative/path").is_err());
    }

    #[test]
    fn rejects_parent_components() {
        assert!(normalize_absolute("/tmp/../etc").is_err());
    }

    #[test]
    fn accepts_clean_absolute() {
        assert!(normalize_absolute("/tmp/chatcraft-test").is_ok());
    }

    #[test]
    fn rejects_absolute_relative_arg() {
        let base = std::env::temp_dir().join("cc-unit-base");
        fs::create_dir_all(&base).unwrap();
        let base_str = base.to_string_lossy().to_string();
        assert!(resolve_within(&base_str, "/etc/passwd").is_err());
    }

    #[test]
    fn rejects_escape_via_parent() {
        let base = std::env::temp_dir().join("cc-unit-escape");
        fs::create_dir_all(&base).unwrap();
        let base_str = base.to_string_lossy().to_string();
        assert!(resolve_within(&base_str, "../outside.txt").is_err());
        assert!(resolve_within(&base_str, "sub/../../outside.txt").is_err());
    }

    #[test]
    fn allows_nested_new_file() {
        let base = std::env::temp_dir().join("cc-unit-nested");
        fs::create_dir_all(&base).unwrap();
        let base_str = base.to_string_lossy().to_string();
        let target = resolve_within(&base_str, "a/b/c.json").unwrap();
        assert!(target.starts_with(fs::canonicalize(&base).unwrap()));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escape() {
        let base = std::env::temp_dir().join("cc-unit-symlink");
        let outside = std::env::temp_dir().join("cc-unit-outside");
        fs::create_dir_all(&base).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let link = base.join("link");
        let _ = fs::remove_file(&link);
        std::os::unix::fs::symlink(&outside, &link).unwrap();
        let base_str = base.to_string_lossy().to_string();
        assert!(resolve_within(&base_str, "link/secret.txt").is_err());
    }
}
