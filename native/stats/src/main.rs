//! maximus-stats: reads how busy this computer is, for the dashboard.
//! One question per line on stdin, one line of JSON back:
//!   now        the whole computer
//!   apps       every program, grouped
//!   apps net   the same with internet traffic per program (Linux)
//!   apps gpu   the same with graphics card use per program (NVIDIA)
//! It does nothing between questions, and ends when stdin closes so it never outlives the dashboard.
//! Slow work is a run of its own, so the live numbers never wait for it:
//!   maximus-stats clean [group…]         what could be cleaned; with groups, cleans those
//!   maximus-stats startup [on|off id]    programs that start with the computer
//!   maximus-stats speed <folder>         a short speed test
#[cfg(target_os = "linux")]
#[path = "linux.rs"]
mod system;
#[cfg(not(target_os = "linux"))]
#[path = "other.rs"]
mod system;
mod clean;
mod gpu;
mod speed;
mod startup;

use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::{BufRead, Write as _};

#[derive(Default, Clone)]
pub struct Now {
    pub cpu: Option<f64>,
    pub cores: Vec<f64>,
    pub mem_total: u64,
    pub mem_used: u64,
    pub mem_cached: u64,
    pub swap_total: u64,
    pub swap_used: u64,
    pub load: Option<[f64; 3]>,
    pub rx: f64,
    pub tx: f64,
    pub link: u64,
    pub read: f64,
    pub write: f64,
    pub drives: Vec<Drive>,
}
#[derive(Clone)]
pub struct Drive { pub mount: String, pub size: u64, pub used: u64, pub avail: u64 }

/// One running program. Rates are per second, cpu is a share of the whole computer.
#[derive(Default, Clone)]
pub struct Proc {
    pub pid: u32,
    pub name: String,
    pub hint: String,
    pub user: String,
    pub cpu: f64,
    pub mem: u64,
    pub load: f64,
    pub read: f64,
    pub write: f64,
    pub rx: f64,
    pub tx: f64,
    pub gpu: f64,
    pub vram: u64,
}

pub fn text(s: &str) -> String {
    let mut o = String::with_capacity(s.len() + 2);
    o.push('"');
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 || c == '\u{7f}' => o.push(' '),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}
/// JSON has no NaN or infinity.
fn num(v: f64, digits: usize) -> String {
    if v.is_finite() { format!("{:.*}", digits, v) } else { "0".into() }
}

fn now_json(n: &Now, gpu: Option<gpu::Gpu>) -> String {
    let mut o = String::from("{\"cpu\":");
    o += &n.cpu.map_or("null".into(), |c| num(c, 1));
    let cores: Vec<String> = n.cores.iter().map(|c| num(*c, 0)).collect();
    let _ = write!(o, ",\"cores\":[{}],\"mem\":{{\"total\":{},\"used\":{},\"cached\":{}}},\"swap\":{{\"total\":{},\"used\":{}}}",
        cores.join(","), n.mem_total, n.mem_used, n.mem_cached, n.swap_total, n.swap_used);
    match n.load {
        Some(l) => { let _ = write!(o, ",\"load\":[{},{},{}]", num(l[0], 2), num(l[1], 2), num(l[2], 2)); }
        None => o += ",\"load\":null",
    }
    let _ = write!(o, ",\"net\":{{\"rx\":{},\"tx\":{},\"link\":{}}},\"io\":{{\"read\":{},\"write\":{}}},\"drives\":[",
        num(n.rx, 0), num(n.tx, 0), n.link, num(n.read, 0), num(n.write, 0));
    for (i, d) in n.drives.iter().enumerate() {
        let _ = write!(o, "{}{{\"mount\":{},\"size\":{},\"used\":{},\"avail\":{}}}", if i > 0 { "," } else { "" }, text(&d.mount), d.size, d.used, d.avail);
    }
    o += "],\"gpu\":";
    match gpu {
        Some(g) => {
            let _ = write!(o, "{{\"name\":{},\"util\":{},\"temp\":{},\"memUsed\":{},\"memTotal\":{}}}", text(&g.name),
                g.util.map_or("null".into(), |v| num(v, 0)), g.temp.map_or("null".into(), |v| num(v, 0)), g.mem_used, g.mem_total);
        }
        None => o += "null",
    }
    o.push('}');
    o
}

const PIDS_SHOWN: usize = 40;
fn apps_json(procs: Vec<Proc>, seconds: f64) -> String {
    let mut groups: HashMap<(String, String), Vec<Proc>> = HashMap::new();
    for p in procs { groups.entry((p.name.clone(), p.hint.clone())).or_default().push(p); }
    let mut o = format!("{{\"seconds\":{},\"apps\":[", num(seconds, 2));
    let mut first = true;
    for ((name, hint), mut ps) in groups {
        let sum = |f: fn(&Proc) -> f64| ps.iter().map(f).sum::<f64>();
        let user = if ps.iter().all(|p| p.user == ps[0].user) { ps[0].user.clone() } else { String::new() };
        if !first { o.push(','); }
        first = false;
        let _ = write!(o, "{{\"n\":{},\"h\":{},\"u\":{},\"c\":{},\"cpu\":{},\"mem\":{},\"load\":{},\"r\":{},\"w\":{},\"rx\":{},\"tx\":{},\"g\":{},\"v\":{},\"p\":[",
            text(&name), text(&hint), text(&user), ps.len(), num(sum(|p| p.cpu), 2), ps.iter().map(|p| p.mem).sum::<u64>(), num(sum(|p| p.load), 2),
            num(sum(|p| p.read), 0), num(sum(|p| p.write), 0), num(sum(|p| p.rx), 0), num(sum(|p| p.tx), 0), num(sum(|p| p.gpu), 0), ps.iter().map(|p| p.vram).sum::<u64>());
        ps.sort_by(|a, b| (b.cpu, b.mem).partial_cmp(&(a.cpu, a.mem)).unwrap_or(std::cmp::Ordering::Equal));
        for (i, p) in ps.iter().take(PIDS_SHOWN).enumerate() {
            let _ = write!(o, "{}[{},{},{},{},{},{},{},{},{},{}]", if i > 0 { "," } else { "" }, p.pid, num(p.cpu, 2), p.mem, num(p.load, 2),
                num(p.read, 0), num(p.write, 0), num(p.rx, 0), num(p.tx, 0), num(p.gpu, 0), p.vram);
        }
        o += "]}";
    }
    o += "]}";
    o
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => answer_questions(),
        ["clean", ..] => println!("{}", clean::json(&args[1..])),
        ["startup"] => println!("{}", startup::json()),
        ["startup", way @ ("on" | "off"), id] => println!("{}", startup::switch(id, way == "on")),
        ["speed", dir] => println!("{}", speed::json(std::path::Path::new(dir))),
        _ => println!("{{\"error\":\"unknown question\"}}"),
    }
}

fn answer_questions() {
    let mut sys = system::System::new();
    let card = gpu::Watcher::start();
    let mut out = std::io::stdout();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let answer = match line.trim() {
            "now" => now_json(&sys.now(), card.latest()),
            q @ ("apps" | "apps net" | "apps gpu") => {
                let (mut procs, seconds) = sys.apps(q == "apps net");
                if q == "apps gpu" { gpu::per_program(&mut procs); }
                apps_json(procs, seconds)
            }
            _ => "{\"error\":\"unknown question\"}".into(),
        };
        if writeln!(out, "{answer}").and_then(|_| out.flush()).is_err() { break }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn json_is_safe() {
        assert_eq!(text("a\"b\\c\nd"), "\"a\\\"b\\\\c d\"");
        assert_eq!(num(f64::NAN, 1), "0");
        assert_eq!(num(12.345, 1), "12.3");
    }
    #[test]
    fn programs_are_grouped() {
        let p = |pid, name: &str, cpu| Proc { pid, name: name.into(), user: "me".into(), cpu, mem: 10, ..Default::default() };
        let j = apps_json(vec![p(1, "web", 1.0), p(2, "web", 2.5), p(3, "other", 0.0)], 2.0);
        assert!(j.contains("\"n\":\"web\",\"h\":\"\",\"u\":\"me\",\"c\":2,\"cpu\":3.50,\"mem\":20"), "{j}");
        assert!(j.contains("\"p\":[[2,2.50,10,"), "busiest first: {j}");
    }
}
