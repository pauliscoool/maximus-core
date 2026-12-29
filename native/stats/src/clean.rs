//! Finds and removes files that programs make again by themselves. Only the places listed in `places()` are ever touched:
//! links are never followed, other people's files and other disks are left alone, and what is in use stays.
use crate::text;
use std::collections::HashSet;
use std::fmt::Write as _;
use std::fs::{self, Metadata};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Where this person's files are. Tests use a folder of their own.
pub struct Home { pub home: PathBuf, pub local: PathBuf, pub roaming: PathBuf, pub temp: Vec<(PathBuf, u64)>, pub crash: Vec<PathBuf> }

impl Home {
    #[cfg(windows)]
    pub fn of_this_user() -> Option<Self> {
        let dir = |k: &str| std::env::var_os(k).map(PathBuf::from).filter(|p| p.is_absolute());
        let (home, local, roaming) = (dir("USERPROFILE")?, dir("LOCALAPPDATA")?, dir("APPDATA")?);
        // Not %TEMP%: someone may have pointed that at a folder with real files in it.
        Some(Self { temp: vec![(local.join("Temp"), 7)], crash: vec![], home, local, roaming })
    }
    #[cfg(not(windows))]
    pub fn of_this_user() -> Option<Self> {
        let home = std::env::var_os("HOME").map(PathBuf::from).filter(|p| p.is_absolute() && p.parent().is_some())?;
        // The ages systemd uses for these two folders.
        Some(Self { temp: vec![("/tmp".into(), 10), ("/var/tmp".into(), 30)], crash: vec!["/var/crash".into()], local: home.join(".cache"), roaming: home.join(".config"), home })
    }
}

/// One folder whose contents may go. `app`: leave it while that program is open. `days`: only what nobody used for that long.
struct Place { group: &'static str, dir: PathBuf, days: u64, app: Option<&'static str>, links: bool }

pub const GROUPS: [&str; 7] = ["browser", "temp", "thumbs", "apps", "dev", "crash", "trash"];

/// Name shown, its process names, and its folder below the cache folder (Windows: below AppData\Local).
#[cfg(windows)]
const BROWSERS: [(&str, &[&str], &str); 5] = [
    ("Chrome", &["chrome.exe"], "Google/Chrome/User Data"), ("Edge", &["msedge.exe"], "Microsoft/Edge/User Data"),
    ("Brave", &["brave.exe"], "BraveSoftware/Brave-Browser/User Data"), ("Vivaldi", &["vivaldi.exe"], "Vivaldi/User Data"),
    ("Chromium", &["chromium.exe"], "Chromium/User Data"),
];
#[cfg(not(windows))]
const BROWSERS: [(&str, &[&str], &str); 5] = [
    ("Chrome", &["chrome"], "google-chrome"), ("Edge", &["msedge"], "microsoft-edge"), ("Brave", &["brave"], "BraveSoftware/Brave-Browser"),
    ("Vivaldi", &["vivaldi-bin"], "vivaldi"), ("Chromium", &["chromium", "chromium-browse"], "chromium"),
];
#[cfg(windows)]
const FIREFOX: &[&str] = &["firefox.exe"];
#[cfg(not(windows))]
const FIREFOX: &[&str] = &["firefox", "firefox-bin", "firefox-esr"];
#[cfg(windows)]
const APPS: [(&str, &[&str], &str); 3] = [("Discord", &["discord.exe"], "discord"), ("Slack", &["slack.exe"], "Slack"), ("VS Code", &["code.exe"], "Code")];
#[cfg(not(windows))]
const APPS: [(&str, &[&str], &str); 3] = [("Discord", &["Discord"], "discord"), ("Slack", &["slack"], "Slack"), ("VS Code", &["code"], "Code")];

fn processes_of(app: &str) -> &'static [&'static str] {
    if app == "Firefox" { return FIREFOX; }
    BROWSERS.iter().chain(APPS.iter()).find(|b| b.0 == app).map_or(&[], |b| b.1)
}

/// The folders directly inside `dir`, for browsers that keep one per profile.
fn folders(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()).collect()
}

fn places(h: &Home) -> Vec<Place> {
    let mut all = vec![];
    let mut add = |group, dir: PathBuf, days, app| all.push(Place { group, dir, days, app, links: group == "trash" });
    let mut chrome = |root: PathBuf, app| for profile in folders(&root) {
        for part in ["Cache", "Code Cache", "GPUCache"] { add("browser", profile.join(part), 0, Some(app)); }
    };
    for (app, _, dir) in BROWSERS { chrome(h.local.join(dir), app); }
    if cfg!(not(windows)) { chrome(h.home.join(".var/app/com.google.Chrome/cache/google-chrome"), "Chrome"); }
    let firefox: &[PathBuf] = &if cfg!(windows) { vec![h.local.join("Mozilla/Firefox/Profiles")] } else {
        vec![h.local.join("mozilla/firefox"), h.home.join("snap/firefox/common/.cache/mozilla/firefox"), h.home.join(".var/app/org.mozilla.firefox/cache/mozilla/firefox")]
    };
    for root in firefox { for profile in folders(root) { add("browser", profile.join("cache2"), 0, Some("Firefox")); } }
    for (app, _, dir) in APPS { for part in ["Cache", "Code Cache", "GPUCache"] { add("apps", h.roaming.join(dir).join(part), 0, Some(app)); } }
    for (dir, days) in &h.temp { add("temp", dir.clone(), *days, None); }
    for dir in &h.crash { add("crash", dir.clone(), 7, None); }
    // A day, so an install that is running keeps its files.
    if cfg!(windows) {
        for dir in ["npm-cache/_cacache", "pip/Cache", "go-build", "NuGet/v3-cache"] { add("dev", h.local.join(dir), 1, None); }
        for dir in ["CrashDumps", "Microsoft/Windows/WER/ReportArchive", "Microsoft/Windows/WER/ReportQueue"] { add("crash", h.local.join(dir), 7, None); }
    } else {
        add("thumbs", h.local.join("thumbnails"), 0, None);
        for dir in [h.home.join(".npm/_cacache"), h.local.join("pip"), h.local.join("go-build")] { add("dev", dir, 1, None); }
        for dir in ["files", "info", "expunged"] { add("trash", h.home.join(".local/share/Trash").join(dir), 0, None); }
    }
    all
}

#[cfg(unix)]
mod sys {
    use super::*;
    use std::os::unix::fs::MetadataExt;
    pub fn device(m: &Metadata) -> u64 { m.dev() }
    pub fn mine(m: &Metadata) -> bool { m.uid() == unsafe { libc::geteuid() } }
    /// Space it gives back: a file with a second name gives nothing.
    pub fn bytes(m: &Metadata) -> u64 { if m.nlink() > 1 { 0 } else { m.blocks() * 512 } }
    pub fn changed(m: &Metadata) -> Option<SystemTime> { Some(SystemTime::UNIX_EPOCH + Duration::from_secs(m.ctime().max(0) as u64)) }
    pub fn id(m: &Metadata) -> (u64, u64) { (m.dev(), m.ino()) }
    /// Files that this person's programs have open right now.
    pub fn open_files() -> HashSet<(u64, u64)> {
        fs::read_dir("/proc").into_iter().flatten().flatten()
            .filter_map(|p| fs::read_dir(p.path().join("fd")).ok()).flatten().flatten()
            .filter_map(|f| fs::metadata(f.path()).ok()).filter(Metadata::is_file).map(|m| id(&m)).collect()
    }
    /// Folders a running program works in or was started from.
    pub fn busy_folders() -> HashSet<PathBuf> {
        fs::read_dir("/proc").into_iter().flatten().flatten()
            .flat_map(|p| [fs::read_link(p.path().join("cwd")).ok(), fs::read_link(p.path().join("exe")).ok().and_then(|e| Some(e.parent()?.to_path_buf()))]).flatten().collect()
    }
    pub fn running() -> HashSet<String> {
        fs::read_dir("/proc").into_iter().flatten().flatten().filter_map(|p| fs::read_to_string(p.path().join("comm")).ok()).map(|s| s.trim().to_string()).collect()
    }
}
#[cfg(not(unix))]
mod sys {
    use super::*;
    pub fn device(_: &Metadata) -> u64 { 0 } // mounted folders are links here, and links are never followed
    pub fn mine(_: &Metadata) -> bool { true } // these folders belong to one person
    pub fn bytes(m: &Metadata) -> u64 { m.len() }
    pub fn changed(m: &Metadata) -> Option<SystemTime> { m.created().ok() }
    pub fn id(_: &Metadata) -> (u64, u64) { (0, 0) }
    pub fn open_files() -> HashSet<(u64, u64)> { HashSet::new() } // Windows refuses to delete an open file
    pub fn busy_folders() -> HashSet<PathBuf> { HashSet::new() }
    pub fn running() -> HashSet<String> {
        let mut s = sysinfo::System::new();
        s.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        s.processes().values().map(|p| p.name().to_string_lossy().to_lowercase()).collect()
    }
}

#[derive(Default, Debug, PartialEq)]
pub struct Sum { pub size: u64, pub files: u64, pub freed: u64, pub gone: u64, pub failed: u64 }

/// What running programs are using.
struct Used { files: HashSet<(u64, u64)>, folders: HashSet<PathBuf> }
struct Walk<'a> { place: &'a Place, now: SystemTime, device: u64, used: &'a Used, delete: bool }
const DEEPEST: usize = 64;

impl Walk<'_> {
    fn unused(&self, m: &Metadata) -> bool {
        if self.place.days == 0 { return true; }
        let last = [m.modified().ok(), m.accessed().ok(), sys::changed(m)].into_iter().flatten().max();
        last.and_then(|t| self.now.duration_since(t).ok()).is_some_and(|age| age >= Duration::from_secs(self.place.days * 86400))
    }
    fn folder(&self, dir: &Path, depth: usize, sum: &mut Sum) {
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = e.path();
            let Ok(m) = fs::symlink_metadata(&path) else { continue };
            if !sys::mine(&m) { continue; }
            let kind = m.file_type();
            if kind.is_dir() {
                if depth >= DEEPEST || sys::device(&m) != self.device || self.used.folders.contains(&path) { continue; }
                let old = self.unused(&m); // before its files go, which makes it look new
                self.folder(&path, depth + 1, sum);
                if self.delete && old { let _ = fs::remove_dir(&path); } // only ever works on an empty folder
            } else if (kind.is_file() || (kind.is_symlink() && self.place.links)) && self.unused(&m) && !self.used.files.contains(&sys::id(&m)) {
                let size = sys::bytes(&m);
                if !self.delete { sum.size += size; sum.files += 1; continue; }
                if fs::remove_file(&path).is_ok() { sum.freed += size; sum.gone += 1; } else { sum.size += size; sum.files += 1; sum.failed += 1; }
            }
        }
    }
}

fn walk(place: &Place, now: SystemTime, used: &Used, delete: bool, sum: &mut Sum) {
    let Ok(m) = fs::symlink_metadata(&place.dir) else { return };
    if !m.is_dir() { return; } // a link to somewhere else is not the folder we mean
    Walk { place, now, device: sys::device(&m), used, delete }.folder(&place.dir, 0, sum);
}

pub struct Found { pub id: &'static str, pub sum: Sum, pub waiting: u64, pub apps: Vec<&'static str> }

/// Looks at every group, and empties the ones in `delete`. A place whose program is open only counts as waiting.
pub fn look(h: &Home, now: SystemTime, running: &HashSet<String>, delete: &[String]) -> Vec<Found> {
    let (all, used) = (places(h), Used { files: sys::open_files(), folders: sys::busy_folders() });
    GROUPS.iter().filter_map(|id| {
        let mut f = Found { id, sum: Sum::default(), waiting: 0, apps: vec![] };
        let mut any = false;
        for p in all.iter().filter(|p| p.group == *id) {
            any |= p.dir.is_dir();
            if let Some(app) = p.app.filter(|a| processes_of(a).iter().any(|n| running.contains(*n))) {
                let mut s = Sum::default();
                walk(p, now, &used, false, &mut s);
                if s.size > 0 { f.waiting += s.size; if !f.apps.contains(&app) { f.apps.push(app); } }
                continue;
            }
            walk(p, now, &used, delete.iter().any(|d| d == id), &mut f.sum);
        }
        #[cfg(windows)]
        if *id == "trash" { any = bin::look(delete.iter().any(|d| d == id), &mut f.sum); }
        any.then_some(f)
    }).collect()
}

/// The Windows Recycle Bin, through Windows itself.
#[cfg(windows)]
mod bin {
    use super::Sum;
    #[repr(C)]
    struct Info { bytes: u32, size: i64, items: i64 }
    #[link(name = "shell32")]
    extern "system" {
        fn SHQueryRecycleBinW(root: *const u16, info: *mut Info) -> i32;
        fn SHEmptyRecycleBinW(window: *mut core::ffi::c_void, root: *const u16, flags: u32) -> i32;
    }
    fn ask() -> Option<(u64, u64)> {
        let mut i = Info { bytes: size_of::<Info>() as u32, size: 0, items: 0 };
        (unsafe { SHQueryRecycleBinW(core::ptr::null(), &mut i) } == 0).then_some((i.size.max(0) as u64, i.items.max(0) as u64))
    }
    pub fn look(delete: bool, sum: &mut Sum) -> bool {
        let Some((size, items)) = ask() else { return false };
        if delete && items > 0 { unsafe { SHEmptyRecycleBinW(core::ptr::null_mut(), core::ptr::null(), 1 | 2 | 4); } } // no question, no window, no sound
        let (left, still) = if delete { ask().unwrap_or((size, items)) } else { (size, items) };
        *sum = Sum { size: left, files: still, freed: size.saturating_sub(left), gone: items.saturating_sub(still), failed: if delete { still } else { 0 } };
        true
    }
}

/// Big leftovers that belong to the system. Never cleaned from here: the owner runs the command with their password.
fn for_admin() -> Vec<(&'static str, u64)> {
    #[cfg(windows)]
    return vec![];
    #[cfg(not(windows))]
    {
        fn size(dir: &Path, depth: usize) -> u64 {
            fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|e| Some((e.path(), fs::symlink_metadata(e.path()).ok()?)))
                .map(|(p, m)| if m.is_dir() && depth < 6 { size(&p, depth + 1) } else if m.is_file() { sys::bytes(&m) } else { 0 }).sum()
        }
        [("apt", "/var/cache/apt/archives"), ("dnf", "/var/cache/libdnf5"), ("pacman", "/var/cache/pacman/pkg"), ("journal", "/var/log/journal")]
            .into_iter().map(|(id, dir)| (id, size(Path::new(dir), 0))).filter(|(_, s)| *s > 0).collect()
    }
}

pub fn json(delete: &[String]) -> String {
    let Some(home) = Home::of_this_user() else { return "{\"error\":\"no home folder\"}".into() };
    if let Some(bad) = delete.iter().find(|d| !GROUPS.contains(&d.as_str())) { return format!("{{\"error\":{}}}", text(&format!("unknown: {bad}"))); }
    let mut o = String::from("{\"groups\":[");
    for (i, f) in look(&home, SystemTime::now(), &sys::running(), delete).iter().enumerate() {
        let apps: Vec<String> = f.apps.iter().map(|a| text(a)).collect();
        let _ = write!(o, "{}{{\"id\":\"{}\",\"size\":{},\"files\":{},\"freed\":{},\"gone\":{},\"failed\":{},\"waiting\":{},\"apps\":[{}]}}", if i > 0 { "," } else { "" },
            f.id, f.sum.size, f.sum.files, f.sum.freed, f.sum.gone, f.sum.failed, f.waiting, apps.join(","));
    }
    o += "],\"admin\":[";
    if delete.is_empty() {
        for (i, (id, size)) in for_admin().iter().enumerate() { let _ = write!(o, "{}{{\"id\":\"{id}\",\"size\":{size}}}", if i > 0 { "," } else { "" }); }
    }
    o + "]}"
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    const DAY: Duration = Duration::from_secs(86400);
    fn put(p: PathBuf) -> PathBuf { fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(&p, [7u8; 9000]).unwrap(); p }
    fn home(name: &str) -> (Home, PathBuf) {
        let root = std::env::temp_dir().join(format!("clean-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let home = root.join("home");
        fs::create_dir_all(&home).unwrap();
        (Home { local: home.join(".cache"), roaming: home.join(".config"), temp: vec![(root.join("tmp"), 10)], crash: vec![], home }, root)
    }
    fn all() -> Vec<String> { GROUPS.iter().map(|g| g.to_string()).collect() }

    #[test]
    fn cleans_only_what_it_may() {
        let (h, root) = home("a");
        let gone = [put(h.local.join("google-chrome/Default/Cache/x/1")), put(h.local.join("thumbnails/normal/a.png")), put(h.home.join(".local/share/Trash/files/old/doc.txt")),
            put(root.join("tmp/left/over")), put(h.home.join(".npm/_cacache/content/a")), put(h.roaming.join("discord/Cache/f"))];
        let stay = [put(h.home.join("Documents/letter.txt")), put(h.roaming.join("google-chrome/Default/Cookies")), put(h.local.join("google-chrome/Default/History")),
            put(h.local.join("other-program/data")), put(h.home.join(".npm/config")), put(h.roaming.join("discord/settings.json"))];
        let (link, bait) = (root.join("tmp/link"), h.home.join(".local/share/Trash/files/link"));
        std::os::unix::fs::symlink(h.home.join("Documents"), &link).unwrap();
        std::os::unix::fs::symlink(h.home.join("Documents"), &bait).unwrap();
        let held = put(root.join("tmp/held"));
        let _open = fs::File::open(&held).unwrap();
        let working = put(root.join("tmp/project/part/file"));
        let mut program = std::process::Command::new("sleep").arg("60").current_dir(working.parent().unwrap()).spawn().unwrap();
        let later = SystemTime::now() + DAY * 11;

        let before = look(&h, later, &HashSet::new(), &[]);
        assert!(before.iter().map(|f| f.sum.files).sum::<u64>() == 7 && gone.iter().all(|p| p.exists()), "looking changes nothing");
        let after = look(&h, later, &HashSet::new(), &all());
        assert_eq!(after.iter().map(|f| f.sum.freed).sum::<u64>(), before.iter().map(|f| f.sum.size).sum::<u64>());
        for p in &gone { assert!(!p.exists(), "should be gone: {p:?}"); }
        for p in &stay { assert!(p.exists(), "must stay: {p:?}"); }
        let _ = program.kill();
        let _ = program.wait();
        assert!(held.exists() && working.exists(), "what a program uses stays");
        assert!(link.is_symlink() && !bait.is_symlink(), "links go only with the trash");
        assert!(!root.join("tmp/left").exists() && root.join("tmp").exists(), "empty folders go, the place itself stays");
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn new_files_open_programs_and_swapped_folders_stay() {
        let (h, root) = home("b");
        let new = put(root.join("tmp/new"));
        let cache = put(h.local.join("google-chrome/Default/Cache/1"));
        let secret = put(h.home.join("Pictures/me.jpg"));
        std::os::unix::fs::symlink(h.home.join("Pictures"), h.local.join("thumbnails")).unwrap();
        let found = look(&h, SystemTime::now() + DAY * 9, &HashSet::from(["chrome".to_string()]), &all());
        assert!(new.exists() && cache.exists() && secret.exists());
        let b = found.iter().find(|f| f.id == "browser").unwrap();
        assert!(b.apps == ["Chrome"] && b.waiting >= 9000 && b.sum == Sum::default());
        // Only what was asked for.
        look(&h, SystemTime::now() + DAY * 30, &HashSet::new(), &["temp".into()]);
        assert!(!new.exists() && cache.exists());
        fs::remove_dir_all(root).unwrap();
    }
}
