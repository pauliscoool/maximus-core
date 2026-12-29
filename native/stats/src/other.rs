//! Windows (and any other system) through the sysinfo library.
use crate::{Drive, Now, Proc};
use std::time::Instant;
use sysinfo::{Disks, Networks, ProcessRefreshKind, ProcessesToUpdate, UpdateKind, Users};

pub struct System { sys: sysinfo::System, nets: Networks, disks: Disks, users: Users, net_at: Instant, scanned: Option<Instant> }

impl System {
    pub fn new() -> Self {
        let mut sys = sysinfo::System::new();
        sys.refresh_cpu_usage();
        System { sys, nets: Networks::new_with_refreshed_list(), disks: Disks::new_with_refreshed_list(), users: Users::new_with_refreshed_list(), net_at: Instant::now(), scanned: None }
    }
    pub fn now(&mut self) -> Now {
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();
        self.nets.refresh(true);
        self.disks.refresh(true);
        let secs = self.net_at.elapsed().as_secs_f64().max(0.001);
        self.net_at = Instant::now();
        let mut n = Now {
            cpu: Some(self.sys.global_cpu_usage() as f64).filter(|v| v.is_finite()),
            cores: self.sys.cpus().iter().map(|c| c.cpu_usage() as f64).collect(),
            mem_total: self.sys.total_memory(),
            mem_used: self.sys.total_memory().saturating_sub(self.sys.available_memory()),
            swap_total: self.sys.total_swap(),
            swap_used: self.sys.used_swap(),
            ..Default::default()
        };
        if !cfg!(windows) { let l = sysinfo::System::load_average(); n.load = Some([l.one, l.five, l.fifteen]); }
        // Filters and virtual switches repeat a real card's traffic under the same address: each address counts once.
        let mut by_address: std::collections::HashMap<String, (u64, u64)> = Default::default();
        for (name, d) in &self.nets {
            let low = name.to_lowercase();
            if low.contains("loopback") || low == "lo" || low == "lo0" || low.contains("tailscale") || low.starts_with("utun") { continue; }
            let e = by_address.entry(d.mac_address().to_string()).or_default();
            *e = (e.0.max(d.received()), e.1.max(d.transmitted()));
        }
        for (rx, tx) in by_address.values() { n.rx += *rx as f64 / secs; n.tx += *tx as f64 / secs; }
        for d in &self.disks {
            let u = d.usage();
            n.read += u.read_bytes as f64 / secs;
            n.write += u.written_bytes as f64 / secs;
            if d.total_space() == 0 || d.is_removable() { continue; }
            n.drives.push(Drive { mount: d.mount_point().to_string_lossy().into_owned(), size: d.total_space(), used: d.total_space().saturating_sub(d.available_space()), avail: d.available_space() });
        }
        // The system drive first: it is the one on the card.
        let home = std::env::var("SystemDrive").unwrap_or_else(|_| "/".into());
        n.drives.sort_by_key(|d| !d.mount.starts_with(&home) || (home == "/" && d.mount != "/"));
        n
    }
    pub fn apps(&mut self, _with_net: bool) -> (Vec<Proc>, f64) {
        self.sys.refresh_processes_specifics(ProcessesToUpdate::All, true,
            ProcessRefreshKind::nothing().with_cpu().with_memory().with_disk_usage().with_user(UpdateKind::OnlyIfNotSet));
        let secs = self.scanned.map_or(0.0, |t| t.elapsed().as_secs_f64());
        self.scanned = Some(Instant::now());
        let cores = std::thread::available_parallelism().map_or(1, |n| n.get()) as f64;
        let out = self.sys.processes().values().filter(|p| p.pid().as_u32() != 0).map(|p| {
            let io = p.disk_usage();
            let cpu = if secs > 0.0 { (p.cpu_usage() as f64 / cores).min(100.0) } else { 0.0 };
            let rate = |b: u64| if secs > 0.0 { b as f64 / secs } else { 0.0 };
            let name = p.name().to_string_lossy();
            Proc {
                pid: p.pid().as_u32(),
                name: name.strip_suffix(".exe").unwrap_or(&name).to_string(),
                user: p.user_id().and_then(|u| self.users.get_user_by_id(u)).map(|u| u.name().to_string()).unwrap_or_default(),
                cpu, mem: p.memory(), load: cpu / 100.0 * cores, read: rate(io.read_bytes), write: rate(io.written_bytes),
                ..Default::default()
            }
        }).collect();
        (out, secs)
    }
}
