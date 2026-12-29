//! Graphics card numbers. NVIDIA through its own nvidia-smi, AMD on Linux from /sys.
use crate::Proc;
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Clone, Default)]
pub struct Gpu { pub name: String, pub util: Option<f64>, pub temp: Option<f64>, pub mem_used: u64, pub mem_total: u64 }

/// Runs a small command, and gives up on it if it hangs (a broken driver does that).
fn run(cmd: &str, args: &[&str], limit: Duration) -> Option<String> {
    let mut c = Command::new(cmd);
    c.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // no console window
    }
    let mut child = c.spawn().ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let out = child.wait_with_output().ok()?;
                return status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned());
            }
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(4)),
            _ => { let _ = child.kill(); let _ = child.wait(); return None; }
        }
    }
}

pub fn parse_smi(line: &str) -> Option<Gpu> {
    let f: Vec<&str> = line.split(',').map(str::trim).collect();
    if f.len() < 5 { return None; }
    let mb = 1024 * 1024;
    Some(Gpu {
        name: f[..f.len() - 4].join(", "),
        temp: f[f.len() - 4].parse().ok(),
        util: f[f.len() - 3].parse().ok(),
        mem_used: f[f.len() - 2].parse::<u64>().unwrap_or(0) * mb,
        mem_total: f[f.len() - 1].parse::<u64>().unwrap_or(0) * mb,
    })
}

/// Older NVIDIA cards keep their usage from nvidia-smi but still tell nvidia-settings: "graphics=25, memory=7, ...".
#[cfg(target_os = "linux")]
fn old_card_util() -> Option<f64> {
    if std::env::var_os("DISPLAY").is_none() { std::env::set_var("DISPLAY", ":0"); }
    let out = run("nvidia-settings", &["-q", "[gpu:0]/GPUUtilization", "-t"], Duration::from_secs(3))?;
    parse_graphics(&out)
}
#[cfg(not(target_os = "linux"))]
fn old_card_util() -> Option<f64> { None }
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn parse_graphics(out: &str) -> Option<f64> {
    out.split("graphics=").nth(1)?.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}

#[cfg(target_os = "linux")]
fn amd() -> Option<Gpu> {
    let read = |p: &std::path::Path| std::fs::read_to_string(p).ok().map(|s| s.trim().to_string());
    for card in std::fs::read_dir("/sys/class/drm").ok()?.flatten() {
        let dev = card.path().join("device");
        let Some(busy) = read(&dev.join("gpu_busy_percent")) else { continue };
        let n = |f: &str| read(&dev.join(f)).and_then(|s| s.parse().ok()).unwrap_or(0);
        let temp = std::fs::read_dir(dev.join("hwmon")).ok().and_then(|d| d.flatten().next())
            .and_then(|h| read(&h.path().join("temp1_input"))).and_then(|s| s.parse::<f64>().ok()).map(|t| t / 1000.0);
        let name = read(&dev.join("product_name")).filter(|s| !s.is_empty()).unwrap_or_else(|| "AMD graphics".into());
        return Some(Gpu { name, util: busy.parse().ok(), temp, mem_used: n("mem_info_vram_used"), mem_total: n("mem_info_vram_total") });
    }
    None
}
#[cfg(not(target_os = "linux"))]
fn amd() -> Option<Gpu> { None }

/// Reads the card in the background, so a slow driver never holds up the other numbers.
pub struct Watcher { ask: mpsc::SyncSender<()>, last: Arc<Mutex<Option<(Instant, Gpu)>>> }
const OLD_CARD_EVERY: Duration = Duration::from_secs(10); // nvidia-settings is ten times slower than nvidia-smi
const TOO_OLD: Duration = Duration::from_secs(60);

impl Watcher {
    pub fn start() -> Self {
        let last = Arc::new(Mutex::new(None));
        let (ask, asked) = mpsc::sync_channel::<()>(1);
        let store = last.clone();
        std::thread::spawn(move || {
            let mut old_util: (Option<Instant>, Option<f64>) = (None, None);
            let mut missing = 0;
            while asked.recv().is_ok() {
                if missing > 3 { continue; } // no card we can read: stop looking
                let found = run("nvidia-smi", &["--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"], Duration::from_secs(4))
                    .and_then(|out| parse_smi(out.lines().next()?)).or_else(amd);
                let Some(mut g) = found else { missing += 1; continue };
                missing = 0;
                if g.util.is_none() {
                    if old_util.0.map_or(true, |t| t.elapsed() >= OLD_CARD_EVERY) { old_util = (Some(Instant::now()), old_card_util()); }
                    g.util = old_util.1;
                }
                *store.lock().unwrap() = Some((Instant::now(), g));
            }
        });
        let w = Watcher { ask, last };
        let _ = w.ask.try_send(());
        w
    }
    pub fn latest(&self) -> Option<Gpu> {
        let _ = self.ask.try_send(());
        self.last.lock().unwrap().as_ref().filter(|(t, _)| t.elapsed() < TOO_OLD).map(|(_, g)| g.clone())
    }
}

/// Rows of `nvidia-smi pmon`: pid -> (usage %, memory in bytes). Its columns differ per driver, so they are found by name.
pub fn parse_pmon(out: &str) -> Vec<(u32, f64, u64)> {
    let mut lines = out.lines();
    let Some(head) = lines.next() else { return vec![] };
    let cols: Vec<&str> = head.trim_start_matches('#').split_whitespace().collect();
    let at = |n: &str| cols.iter().position(|c| *c == n);
    let (Some(pid), Some(sm)) = (at("pid"), at("sm")) else { return vec![] };
    let fb = at("fb");
    lines.filter(|l| !l.starts_with('#')).filter_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        let mb = fb.and_then(|i| f.get(i)).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
        Some((f.get(pid)?.parse().ok()?, f.get(sm).and_then(|v| v.parse().ok()).unwrap_or(0.0), mb * 1024 * 1024))
    }).collect()
}
pub fn per_program(procs: &mut [Proc]) {
    let Some(out) = run("nvidia-smi", &["pmon", "-c", "1", "-s", "um"], Duration::from_secs(5)) else { return };
    for (pid, util, mem) in parse_pmon(&out) {
        if let Some(p) = procs.iter_mut().find(|p| p.pid == pid) { p.gpu += util; p.vram += mem; }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nvidia_text() {
        let g = parse_smi("NVIDIA GeForce GT 730, 34, [N/A], 101, 1998").unwrap();
        assert_eq!((g.name.as_str(), g.temp, g.util, g.mem_used), ("NVIDIA GeForce GT 730", Some(34.0), None, 101 << 20));
        assert_eq!(parse_smi("NVIDIA RTX, 50, 77, 1, 2").unwrap().util, Some(77.0));
        assert!(parse_smi("No devices were found").is_none());
        assert_eq!(parse_graphics("graphics=25, memory=23, video=0, PCIe=0"), Some(25.0));
        assert_eq!(parse_graphics("ERROR"), None);
    }
    #[test]
    fn pmon_text() {
        let t = "# gpu         pid   type     sm    mem    enc    dec     fb   command\n# Idx           #    C/G      %      %      %      %     MB   name\n    0       1234     G     12      3      -      -    256   Xorg\n    0          -     -      -      -      -      -      -   -\n";
        assert_eq!(parse_pmon(t), vec![(1234, 12.0, 256 << 20)]);
        assert!(parse_pmon("Not supported on the device(s)\n").is_empty());
    }
}
