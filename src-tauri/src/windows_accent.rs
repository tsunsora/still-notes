//! The Windows accent color and its live changes, via WinRT `UISettings`.

use windows::Foundation::TypedEventHandler;
use windows::UI::ViewManagement::{UIColorType, UISettings};

fn hex(settings: &UISettings) -> Option<String> {
    let color = settings.GetColorValue(UIColorType::Accent).ok()?;
    Some(format!("#{:02x}{:02x}{:02x}", color.R, color.G, color.B))
}

pub fn accent() -> Option<String> {
    hex(&UISettings::new().ok()?)
}

/// Apps in dark mode get a light foreground color.
pub fn system_dark() -> bool {
    UISettings::new()
        .and_then(|s| s.GetColorValue(UIColorType::Foreground))
        .map(|c| (c.R as u32 + c.G as u32 + c.B as u32) > 382)
        .unwrap_or(true)
}

pub fn watch(on_change: impl Fn(String) + Send + Sync + 'static) {
    let Ok(settings) = UISettings::new() else { return };
    let last = std::sync::Mutex::new(hex(&settings).unwrap_or_default());
    let handler = TypedEventHandler::new(move |sender: windows::core::Ref<UISettings>, _| {
        if let Some(settings) = sender.as_ref() {
            if let Some(color) = hex(settings) {
                let mut last = last.lock().unwrap();
                if *last != color {
                    *last = color.clone();
                    on_change(color);
                }
            }
        }
        Ok(())
    });
    if settings.ColorValuesChanged(&handler).is_ok() {
        // The subscription lives as long as the app.
        std::mem::forget(settings);
    }
}
