//! Per-notebook session state (expanded folders, selection, reading position)
//! and window bounds, in the same JSON shapes the Electron version saved.

use crate::paths::{remap, within_prefix};
use serde_json::{json, Value};
use std::collections::HashSet;

fn number(value: &Value) -> i64 {
    match value.as_f64() {
        Some(n) if n.is_finite() => n.round().max(0.0) as i64,
        _ => 0,
    }
}

fn string(value: &Value) -> String {
    value.as_str().unwrap_or("").to_string()
}

/// The Home view's marker in `view`. A colon can't appear in a Windows file name,
/// so it never collides with a note path. An empty view means a session saved
/// before tabs existed.
pub const HOME: &str = ":home";
const MAX_TABS: usize = 12;

fn unique_paths(value: Option<&Value>, limit: usize) -> Vec<String> {
    let mut seen = HashSet::new();
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|p| !p.is_empty() && seen.insert(*p))
        .take(limit)
        .map(String::from)
        .collect()
}

fn view_state(note: &Value) -> Value {
    let direction = note["selectionDirection"].as_str().filter(|s| matches!(*s, "forward" | "backward")).unwrap_or("none");
    json!({
        "path": string(&note["path"]),
        "scroll": number(&note["scroll"]),
        "selectionStart": number(&note["selectionStart"]),
        "selectionEnd": number(&note["selectionEnd"]),
        "selectionDirection": direction,
    })
}

pub fn normalize_workspace_state(value: &Value) -> Option<Value> {
    let object = value.as_object()?;
    let empty = json!({});
    let note = object.get("note").filter(|n| n.is_object()).unwrap_or(&empty);
    let expanded = unique_paths(object.get("expanded"), usize::MAX);
    let tabs = unique_paths(object.get("tabs"), MAX_TABS);
    let view = string(object.get("view").unwrap_or(&Value::Null));
    let view = if view == HOME || tabs.contains(&view) { view } else if view.is_empty() && tabs.is_empty() { String::new() } else { HOME.to_string() };
    // Reading positions of the open tabs. "note" stays the one on screen, which
    // earlier versions also read.
    let views: Vec<Value> = object
        .get("views")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(view_state)
        .filter(|v| tabs.iter().any(|t| v["path"] == json!(t)))
        .take(MAX_TABS)
        .collect();
    Some(json!({
        "expanded": expanded,
        "selectedFolder": string(object.get("selectedFolder").unwrap_or(&Value::Null)),
        "treeScroll": number(object.get("treeScroll").unwrap_or(&Value::Null)),
        "tabs": tabs,
        "view": view,
        "views": views,
        "note": view_state(note),
    }))
}

fn empty_note() -> Value {
    normalize_workspace_state(&json!({})).unwrap()["note"].clone()
}

pub fn remap_workspace_state(value: &Value, old: &str, next: &str) -> Option<Value> {
    let mut state = normalize_workspace_state(value)?;
    let mapped: Vec<Value> = state["expanded"].as_array().unwrap().iter().map(|p| Value::from(remap(p.as_str().unwrap(), old, next))).collect();
    state["expanded"] = Value::from(mapped);
    state["selectedFolder"] = Value::from(remap(state["selectedFolder"].as_str().unwrap(), old, next));
    state["note"]["path"] = Value::from(remap(state["note"]["path"].as_str().unwrap(), old, next));
    let tabs: Vec<Value> = state["tabs"].as_array().unwrap().iter().map(|p| Value::from(remap(p.as_str().unwrap(), old, next))).collect();
    state["tabs"] = Value::from(tabs);
    for view in state["views"].as_array_mut().unwrap() {
        view["path"] = Value::from(remap(view["path"].as_str().unwrap(), old, next));
    }
    let view = state["view"].as_str().unwrap().to_string();
    if view != HOME {
        state["view"] = Value::from(remap(&view, old, next));
    }
    Some(state)
}

pub fn remove_workspace_paths(value: &Value, removed: &str) -> Option<Value> {
    let mut state = normalize_workspace_state(value)?;
    let keep = |p: &str| !within_prefix(p, removed);
    let kept: Vec<Value> = state["expanded"].as_array().unwrap().iter().filter(|p| keep(p.as_str().unwrap())).cloned().collect();
    state["expanded"] = Value::from(kept);
    if !keep(state["selectedFolder"].as_str().unwrap()) {
        state["selectedFolder"] = Value::from("");
    }
    if !keep(state["note"]["path"].as_str().unwrap()) {
        state["note"] = empty_note();
    }
    let tabs: Vec<Value> = state["tabs"].as_array().unwrap().iter().filter(|p| keep(p.as_str().unwrap())).cloned().collect();
    state["tabs"] = Value::from(tabs);
    state["views"].as_array_mut().unwrap().retain(|v| keep(v["path"].as_str().unwrap()));
    let view = state["view"].as_str().unwrap().to_string();
    if !view.is_empty() && view != HOME && !keep(&view) {
        state["view"] = Value::from(HOME);
    }
    Some(state)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Bounds are device-independent pixels, as Electron stored them. Clamps the saved
/// bounds to the connected monitor they overlap most, or centers on the primary one.
/// Returns the bounds and the index of the chosen work area.
pub fn restore_window_state(value: &Value, areas: &[Rect], primary: usize) -> (Rect, bool, usize) {
    let saved = &value["bounds"];
    let field = |key: &str| saved[key].as_f64().filter(|n| n.is_finite());
    let bounds = match (field("x"), field("y"), field("width"), field("height")) {
        (Some(x), Some(y), Some(width), Some(height)) if width > 0.0 && height > 0.0 => Some(Rect { x, y, width, height }),
        _ => None,
    };
    let mut chosen = primary;
    let mut best = 0.0;
    if let Some(b) = bounds {
        for (index, work) in areas.iter().enumerate() {
            let overlap = (f64::min(b.x + b.width, work.x + work.width) - f64::max(b.x, work.x)).max(0.0)
                * (f64::min(b.y + b.height, work.y + work.height) - f64::max(b.y, work.y)).max(0.0);
            if overlap > best {
                best = overlap;
                chosen = index;
            }
        }
    }
    let area = areas[chosen];
    let width = area.width.min(bounds.map_or(1220.0, |b| b.width.round()).max(680.0));
    let height = area.height.min(bounds.map_or(820.0, |b| b.height.round()).max(480.0));
    let (x, y) = match bounds {
        Some(b) if best > 0.0 => (b.x.round(), b.y.round()),
        _ => (area.x + ((area.width - width) / 2.0).floor(), area.y + ((area.height - height) / 2.0).floor()),
    };
    let rect = Rect {
        x: x.min(area.x + area.width - width).max(area.x),
        y: y.min(area.y + area.height - height).max(area.y),
        width,
        height,
    };
    (rect, value["maximized"] == json!(true), chosen)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRIMARY: Rect = Rect { x: 0.0, y: 0.0, width: 1920.0, height: 1040.0 };
    const SECONDARY: Rect = Rect { x: -1440.0, y: 0.0, width: 1440.0, height: 900.0 };

    #[test]
    fn restores_bounds_and_maximized_state_on_the_correct_monitor() {
        let (rect, maximized, index) = restore_window_state(&json!({"bounds":{"x":-1300,"y":80,"width":1000,"height":700},"maximized":true}), &[PRIMARY, SECONDARY], 0);
        assert_eq!(rect, Rect { x: -1300.0, y: 80.0, width: 1000.0, height: 700.0 });
        assert!(maximized);
        assert_eq!(index, 1);
    }

    #[test]
    fn removed_monitors_and_oversized_bounds_fall_back_inside_the_work_area() {
        let (rect, maximized, _) = restore_window_state(&json!({"bounds":{"x":6000,"y":-3000,"width":5000,"height":4000},"maximized":true}), &[PRIMARY], 0);
        assert_eq!(rect, PRIMARY);
        assert!(maximized);
        let (partial, _, _) = restore_window_state(&json!({"bounds":{"x":-1600,"y":700,"width":900,"height":600}}), &[PRIMARY, SECONDARY], 0);
        assert_eq!(partial, Rect { x: -1440.0, y: 300.0, width: 900.0, height: 600.0 });
    }

    #[test]
    fn invalid_bounds_use_centered_defaults_and_small_displays_stay_reachable() {
        let (rect, maximized, _) = restore_window_state(&json!({"bounds":{"x":null,"y":20,"width":"900","height":-1}}), &[PRIMARY], 0);
        assert_eq!(rect, Rect { x: 350.0, y: 110.0, width: 1220.0, height: 820.0 });
        assert!(!maximized);
        let small = Rect { x: 10.0, y: 20.0, width: 600.0, height: 400.0 };
        assert_eq!(restore_window_state(&Value::Null, &[small], 0).0, small);
    }

    #[test]
    fn sanitizes_session_values() {
        assert_eq!(normalize_workspace_state(&Value::Null), None);
        let result = normalize_workspace_state(&json!({"expanded":["A","A",null,""],"selectedFolder":42,"treeScroll":"Infinity","note":{"path":"Note.md","scroll":12.6,"selectionStart":-10,"selectionEnd":23,"selectionDirection":"backward"}})).unwrap();
        assert_eq!(result, json!({"expanded":["A"],"selectedFolder":"","treeScroll":0,"tabs":[],"view":"","views":[],"note":{"path":"Note.md","scroll":13,"selectionStart":0,"selectionEnd":23,"selectionDirection":"backward"}}));
        assert_eq!(normalize_workspace_state(&json!({"expanded":[]})).unwrap()["expanded"], json!([]));
    }

    #[test]
    fn renames_and_removals_keep_the_session_consistent() {
        let original = json!({"expanded":["Folder","Folder\\Nested","Folder2"],"selectedFolder":"Folder\\Nested","treeScroll":80,"note":{"path":"Folder\\Nested\\Note.md","scroll":450,"selectionStart":10,"selectionEnd":20}});
        let moved = remap_workspace_state(&original, "Folder", "Renamed").unwrap();
        assert_eq!(moved["expanded"], json!(["Renamed", "Renamed\\Nested", "Folder2"]));
        assert_eq!(moved["selectedFolder"], "Renamed\\Nested");
        assert_eq!(moved["note"]["path"], "Renamed\\Nested\\Note.md");
        assert_eq!(moved["note"]["scroll"], 450);
        let removed = remove_workspace_paths(&original, "Folder").unwrap();
        assert_eq!(removed["expanded"], json!(["Folder2"]));
        assert_eq!(removed["selectedFolder"], "");
        assert_eq!(removed["note"]["path"], "");
    }

    #[test]
    fn tabs_follow_renames_and_removals() {
        let original = json!({"tabs":["Folder\\A.md","B.md","B.md",""],"view":"Folder\\A.md","views":[{"path":"Folder\\A.md","scroll":40},{"path":"B.md","scroll":7},{"path":"Closed.md","scroll":9}]});
        let state = normalize_workspace_state(&original).unwrap();
        assert_eq!(state["tabs"], json!(["Folder\\A.md", "B.md"]));
        let moved = remap_workspace_state(&original, "Folder", "Renamed").unwrap();
        assert_eq!(moved["tabs"], json!(["Renamed\\A.md", "B.md"]));
        assert_eq!(moved["view"], "Renamed\\A.md");
        assert_eq!(moved["views"][0]["path"], "Renamed\\A.md");
        assert_eq!(moved["views"][0]["scroll"], 40);
        assert_eq!(moved["views"].as_array().unwrap().len(), 2, "closed tabs are not kept");
        let removed = remove_workspace_paths(&original, "Folder").unwrap();
        assert_eq!(removed["tabs"], json!(["B.md"]));
        assert_eq!(removed["view"], HOME);
        assert_eq!(removed["views"].as_array().unwrap().len(), 1);
        assert_eq!(normalize_workspace_state(&json!({"tabs":["B.md"],"view":"Missing.md"})).unwrap()["view"], HOME);
        assert_eq!(normalize_workspace_state(&json!({"view":HOME})).unwrap()["view"], HOME);
    }
}
