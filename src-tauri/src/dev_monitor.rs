//! One startup path for tauri dev, bare debug binaries and all test launchers.
use windows_sys::Win32::{
    Foundation::{CloseHandle, HWND, LPARAM},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONULL},
    System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    },
    UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
    UI::WindowsAndMessaging::{
        EnumWindows, GetWindow, GetWindowThreadProcessId, IsWindowVisible, GW_OWNER,
    },
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Area(i32, i32, i32, i32);

fn parse(raw: &str) -> Option<Area> {
    let mut fields = raw.split(',').map(|s| s.trim().parse::<i32>().ok());
    let area = Area(
        fields.next()??,
        fields.next()??,
        fields.next()??,
        fields.next()??,
    );
    (fields.next().is_none()
        && area.2 > 0
        && area.3 > 0
        && area.0.checked_add(area.2).is_some()
        && area.1.checked_add(area.3).is_some())
    .then_some(area)
}

// EnumWindows runs synchronously, in desktop Z order. Ignore owned dialogs and
// hidden helper windows. A disappearing window or inaccessible process is fine.
unsafe extern "system" fn find(hwnd: HWND, data: LPARAM) -> i32 {
    if IsWindowVisible(hwnd) == 0 || !GetWindow(hwnd, GW_OWNER).is_null() {
        return 1;
    }
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if process.is_null() {
        return 1;
    }
    let mut path = [0u16; 1024];
    let mut len = path.len() as u32;
    let ok = QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut len);
    CloseHandle(process);
    if ok == 0
        || !String::from_utf16_lossy(&path[..len as usize])
            .to_ascii_lowercase()
            .ends_with(r"\combwork.exe")
    {
        return 1;
    }
    let mut info = MONITORINFO::default();
    info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    if GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL), &mut info) == 0 {
        return 1;
    }
    let r = info.rcWork;
    *(data as *mut Option<Area>) = Some(Area(r.left, r.top, r.right - r.left, r.bottom - r.top));
    0
}

pub(crate) fn work_area() -> Option<Area> {
    if let Some(area) = std::env::var("NOTIBLE_DEV_MONITOR")
        .ok()
        .and_then(|raw| parse(&raw))
    {
        return Some(area);
    }
    let mut result: Option<Area> = None;
    unsafe {
        // Before Tauri starts its event loop, Windows can still virtualize
        // rcWork at 96 DPI. Query in the same pixels as PhysicalPosition.
        let previous = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        EnumWindows(Some(find), &mut result as *mut _ as LPARAM);
        if !previous.is_null() {
            SetThreadDpiAwarenessContext(previous);
        }
    }
    result
}

impl Area {
    fn fit(self, width: u32, height: u32) -> Area {
        let w = width.min(self.2 as u32) as i32;
        let h = height.min(self.3 as u32) as i32;
        Area(self.0 + (self.2 - w) / 2, self.1 + (self.3 - h) / 2, w, h)
    }

    fn place(self, window: &tauri::Window) -> tauri::Result<()> {
        // Cross the DPI boundary before sizing and measuring the frame.
        window.set_position(tauri::PhysicalPosition::new(self.0, self.1))?;
        if window.label() == "main" {
            if let Some((w, h)) = crate::sandbox::window_size() {
                window.set_size(tauri::LogicalSize::new(w, h))?;
            }
        }
        let outer = window.outer_size()?;
        let Area(x, y, w, h) = self.fit(outer.width, outer.height);
        if outer.width > w as u32 || outer.height > h as u32 {
            let inner = window.inner_size()?;
            window.set_min_size(None::<tauri::PhysicalSize<u32>>)?;
            window.set_size(tauri::PhysicalSize::new(
                inner.width.saturating_sub(outer.width - w as u32).max(1),
                inner.height.saturating_sub(outer.height - h as u32).max(1),
            ))?;
        }
        window.set_position(tauri::PhysicalPosition::new(x, y))
    }
}

pub(crate) fn install(
    builder: tauri::Builder<tauri::Wry>,
    mut context: tauri::Context<tauri::Wry>,
    area: Option<Area>,
) -> (tauri::Builder<tauri::Wry>, tauri::Context<tauri::Wry>) {
    let Some(area) = area else {
        return (builder, context);
    };
    // Avoid showing the configured main window on the default display first.
    let mut show_main = false;
    for config in &mut context.config_mut().app.windows {
        if config.label == "main" {
            show_main = config.visible;
            config.visible = false;
        }
    }
    let plugin = tauri::plugin::Builder::<tauri::Wry>::new("dev-monitor")
        .on_window_ready(move |window| {
            let _ = area.place(&window);
            if show_main && window.label() == "main" {
                let _ = window.show();
            }
        })
        .build();
    (builder.plugin(plugin), context)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn centers_and_clamps_each_axis_in_physical_pixels() {
        let area = parse("-1920,40,1920,1040").unwrap();
        assert_eq!(area.fit(1440, 900), Area(-1680, 110, 1440, 900));
        assert_eq!(area.fit(2200, 800), Area(-1920, 160, 1920, 800));
        assert_eq!(
            Area(200, -900, 1200, 900).fit(800, 1200),
            Area(400, -900, 800, 900)
        );
    }
    #[test]
    fn rejects_invalid_overrides() {
        for s in [
            "",
            "0,0,1",
            "0,0,-1,2",
            "0,0,1,0",
            "0,0,1,2,3",
            "2147483647,0,1,2",
        ] {
            assert_eq!(parse(s), None);
        }
    }
}
