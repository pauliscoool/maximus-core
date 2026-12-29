//! Programs that start with the computer, and switching them off and on the way the system's own settings do.
use crate::text;

pub struct Entry { pub id: String, pub name: String, pub cmd: String, pub on: bool, pub can: bool }

#[cfg(not(windows))]
mod sys {
    use super::Entry;
    use std::{collections::BTreeMap, fs, path::PathBuf};

    fn own() -> Option<PathBuf> {
        let dir = |k: &str| std::env::var_os(k).map(PathBuf::from).filter(|p| p.is_absolute());
        Some(dir("XDG_CONFIG_HOME").or_else(|| Some(dir("HOME")?.join(".config")))?.join("autostart"))
    }
    const EVERYONE: &str = "/etc/xdg/autostart";
    /// A line of the [Desktop Entry] part.
    pub fn value<'a>(file: &'a str, key: &str) -> Option<&'a str> {
        file.lines().map(str::trim).skip_while(|l| *l != "[Desktop Entry]").skip(1).take_while(|l| !l.starts_with('['))
            .find_map(|l| l.split_once('=').filter(|(k, _)| k.trim() == key).map(|(_, v)| v.trim()))
    }
    pub fn is_on(file: &str) -> bool { value(file, "Hidden") != Some("true") && value(file, "X-GNOME-Autostart-enabled") != Some("false") }
    /// The same file with the program switched on or off.
    pub fn switched(file: &str, on: bool) -> String {
        let mut out = String::new();
        let mut inside = false;
        for l in file.lines() {
            let key = l.split('=').next().unwrap_or("").trim();
            if l.trim().starts_with('[') { inside = l.trim() == "[Desktop Entry]"; }
            if inside && (key == "Hidden" || key == "X-GNOME-Autostart-enabled") { continue; }
            out += l;
            out.push('\n');
            if l.trim() == "[Desktop Entry]" { out += if on { "Hidden=false\n" } else { "Hidden=true\n" }; }
        }
        out
    }
    pub fn list() -> Vec<Entry> {
        let mut files: BTreeMap<String, (String, bool)> = BTreeMap::new();
        for (dir, system) in [(Some(PathBuf::from(EVERYONE)), true), (own(), false)] {
            for e in dir.and_then(|d| fs::read_dir(d).ok()).into_iter().flatten().flatten() {
                let id = e.file_name().to_string_lossy().into_owned();
                let Some(file) = id.ends_with(".desktop").then(|| fs::read_to_string(e.path()).ok()).flatten() else { continue };
                // Parts of the desktop itself (keyring, sound, screen lock) are marked hidden or for one desktop: not offered.
                let part = system && (value(&file, "NoDisplay") == Some("true") || value(&file, "OnlyShowIn").is_some());
                let part = part || (!system && files.get(&id).is_some_and(|f| f.1));
                files.insert(id, (file, part));
            }
        }
        files.into_iter().filter(|(_, (_, part))| !part).map(|(id, (file, _))| Entry {
            name: value(&file, "Name").filter(|n| !n.is_empty()).unwrap_or(id.trim_end_matches(".desktop")).into(),
            cmd: value(&file, "Exec").unwrap_or("").into(), on: is_on(&file), can: true, id,
        }).collect()
    }
    pub fn switch(id: &str, on: bool) -> Result<(), String> {
        let dir = own().ok_or("no home folder")?;
        let (mine, system) = (dir.join(id), PathBuf::from(EVERYONE).join(id));
        let file = fs::read_to_string(&mine).or_else(|_| fs::read_to_string(system)).map_err(|e| e.to_string())?;
        fs::create_dir_all(&dir).and_then(|_| fs::write(mine, switched(&file, on))).map_err(|e| e.to_string())
    }
}

#[cfg(windows)]
mod sys {
    use super::Entry;
    use std::{fs, path::PathBuf};
    use winreg::{enums::*, RegKey, RegValue};

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved";
    /// Windows keeps the choice apart from the program: an odd first byte is off, anything else (or nothing) is on.
    fn is_on(root: &RegKey, kind: &str, name: &str) -> bool {
        root.open_subkey(format!(r"{APPROVED}\{kind}")).and_then(|k| k.get_raw_value(name)).map_or(true, |v| v.bytes.first().map_or(true, |b| b % 2 == 0))
    }
    fn folder() -> Option<PathBuf> { Some(PathBuf::from(std::env::var_os("APPDATA")?).join(r"Microsoft\Windows\Start Menu\Programs\Startup")) }
    pub fn list() -> Vec<Entry> {
        let mut all = vec![];
        for (root, kind, can) in [(RegKey::predef(HKEY_CURRENT_USER), "run", true), (RegKey::predef(HKEY_LOCAL_MACHINE), "all", false)] {
            let Ok(key) = root.open_subkey(RUN) else { continue };
            for (name, _) in key.enum_values().flatten().filter(|(n, _)| !n.is_empty()) {
                let cmd: String = key.get_value(&name).unwrap_or_default();
                all.push(Entry { id: format!("{kind}:{name}"), on: is_on(&root, "Run", &name), cmd, can, name });
            }
        }
        for e in folder().and_then(|d| fs::read_dir(d).ok()).into_iter().flatten().flatten() {
            let file = e.file_name().to_string_lossy().into_owned();
            if file.eq_ignore_ascii_case("desktop.ini") { continue; }
            all.push(Entry { id: format!("folder:{file}"), name: file.trim_end_matches(".lnk").into(), cmd: e.path().to_string_lossy().into_owned(), on: is_on(&RegKey::predef(HKEY_CURRENT_USER), "StartupFolder", &file), can: true });
        }
        all
    }
    pub fn switch(id: &str, on: bool) -> Result<(), String> {
        let (kind, name) = id.split_once(':').ok_or("unknown program")?;
        let kind = match kind { "run" => "Run", "folder" => "StartupFolder", _ => return Err("only Windows Settings can switch this one".into()) };
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(format!(r"{APPROVED}\{kind}")).map_err(|e| e.to_string())?;
        let mut bytes = key.get_raw_value(name).map(|v| v.bytes).unwrap_or_default();
        bytes.resize(bytes.len().max(12), 0);
        bytes[0] = if on { 2 } else { 3 };
        key.set_raw_value(name, &RegValue { bytes, vtype: REG_BINARY }).map_err(|e| e.to_string())
    }
}

pub fn json() -> String {
    let rows: Vec<String> = sys::list().iter().map(|e| format!("{{\"id\":{},\"name\":{},\"cmd\":{},\"on\":{},\"can\":{}}}", text(&e.id), text(&e.name), text(&e.cmd), e.on, e.can)).collect();
    format!("{{\"startup\":[{}]}}", rows.join(","))
}

/// Only a program from the list: the id is never used as a path by itself.
pub fn switch(id: &str, on: bool) -> String {
    let done = if sys::list().iter().any(|e| e.id == id && e.can) { sys::switch(id, on) } else { Err("unknown program".into()) };
    match done { Ok(()) => json(), Err(e) => format!("{{\"error\":{}}}", text(&e)) }
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::sys::*;
    #[test]
    fn switching_changes_one_line() {
        let f = "[Desktop Entry]\nName=Music\nX-GNOME-Autostart-enabled=true\nExec=music --quiet\n[Desktop Action x]\nHidden=keep\n";
        assert!(is_on(f));
        let off = switched(f, false);
        assert!(!is_on(&off) && off.contains("Exec=music --quiet\n") && off.contains("Hidden=keep"), "{off}");
        let on = switched(&off, true);
        assert!(is_on(&on) && value(&on, "Name") == Some("Music") && on.matches("Hidden=false").count() == 1, "{on}");
        assert_eq!(value(f, "Hidden"), None);
    }
}
