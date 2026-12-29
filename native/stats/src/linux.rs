//! Linux: straight from /proc and /sys, plus one kernel socket for traffic per program.
use crate::{Drive, Now, Proc};
use std::collections::{HashMap, HashSet};
use std::ffi::CString;
use std::fs;
use std::io::Read;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::time::Instant;

type Bytes = (u64, u64);
struct Ident { comm: String, name: String, hint: String, user: String, io: bool }
struct Before { ticks: u64, io: Bytes }

pub struct System {
    ticks: f64,
    page: u64,
    users: HashMap<u32, String>,
    cpu: Vec<(u64, u64)>, // (busy, total): the whole computer first, then each core
    totals: Option<(Instant, Bytes, Bytes)>, // network, disk
    idents: HashMap<(u32, u64), Ident>,
    before: HashMap<(u32, u64), Before>,
    scanned: Option<Instant>,
    sockets: HashMap<u32, Bytes>,
    owners: HashMap<u32, Option<u32>>,
    net_scanned: Option<Instant>,
}

fn read(p: impl AsRef<Path>) -> String { fs::read(p).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default() }
/// The small /proc files fit in one read: no size check and no second read to find the end, for hundreds of programs.
fn quick(p: &str) -> String {
    let mut buf = [0u8; 2048];
    match fs::File::open(p).and_then(|mut f| f.read(&mut buf)) { Ok(n) => String::from_utf8_lossy(&buf[..n]).into_owned(), Err(_) => String::new() }
}
fn since(now: Bytes, before: Bytes, secs: f64) -> (f64, f64) {
    (now.0.saturating_sub(before.0) as f64 / secs, now.1.saturating_sub(before.1) as f64 / secs)
}

fn cpu_times(stat: &str) -> Vec<(u64, u64)> {
    stat.lines().take_while(|l| l.starts_with("cpu")).map(|l| {
        // user nice system idle iowait irq softirq steal
        let n: Vec<u64> = l.split_whitespace().skip(1).take(8).map(|v| v.parse().unwrap_or(0)).collect();
        let total: u64 = n.iter().sum();
        (total - n.get(3).unwrap_or(&0) - n.get(4).unwrap_or(&0), total)
    }).collect()
}

const VIRTUAL: [&str; 12] = ["lo", "docker", "br-", "veth", "virbr", "tailscale", "tun", "tap", "wg", "zt", "cni", "flannel"];
/// Bytes in and out over real network cards. Docker and VPN interfaces would count the same traffic twice.
fn network() -> (Bytes, u64) {
    let rows: Vec<(String, u64, u64)> = read("/proc/net/dev").lines().filter_map(|l| {
        let (name, rest) = l.split_once(':')?;
        let n: Vec<u64> = rest.split_whitespace().map(|v| v.parse().unwrap_or(0)).collect();
        Some((name.trim().to_string(), *n.first()?, *n.get(8)?))
    }).collect();
    let real: HashSet<&str> = rows.iter().map(|r| r.0.as_str()).filter(|n| Path::new("/sys/class/net").join(n).join("device").exists()).collect();
    let used = |n: &str| if real.is_empty() { !VIRTUAL.iter().any(|v| n.starts_with(v)) } else { real.contains(n) };
    let (mut rx, mut tx, mut link) = (0, 0, 0);
    for (n, r, t) in &rows {
        if !used(n) { continue; }
        rx += r;
        tx += t;
        // Wi-Fi and unplugged cards give nothing or -1 here.
        link = link.max(read(format!("/sys/class/net/{n}/speed")).trim().parse::<i64>().unwrap_or(0).max(0) as u64 * 125_000);
    }
    ((rx, tx), link)
}

/// Bytes read and written on whole physical disks (partitions and loop devices would count twice).
fn disk_io() -> Bytes {
    let (mut r, mut w) = (0, 0);
    for l in read("/proc/diskstats").lines() {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.len() < 10 || !Path::new("/sys/block").join(f[2]).join("device").exists() { continue; }
        r += f[5].parse::<u64>().unwrap_or(0) * 512;
        w += f[9].parse::<u64>().unwrap_or(0) * 512;
    }
    (r, w)
}

fn space(mount: &str) -> Option<Drive> {
    let c = CString::new(mount).ok()?;
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 || s.f_blocks == 0 { return None; }
    let b = s.f_frsize as u64;
    Some(Drive { mount: mount.into(), size: s.f_blocks as u64 * b, used: (s.f_blocks - s.f_bfree) as u64 * b, avail: s.f_bavail as u64 * b })
}
fn drives() -> Vec<Drive> {
    let mounts = read("/proc/self/mounts");
    let mut rows: Vec<(&str, String)> = mounts.lines().filter_map(|l| {
        let mut f = l.split(' ');
        let (dev, mount, kind) = (f.next()?, f.next()?.replace("\\040", " "), f.next()?);
        let real = dev.starts_with("/dev/") && !matches!(kind, "squashfs" | "iso9660" | "vfat") && !dev.starts_with("/dev/loop");
        (real && !mount.starts_with("/boot") && !mount.starts_with("/etc/")).then_some((dev, mount))
    }).collect();
    rows.sort_by_key(|r| r.1.len()); // the same disk can be mounted twice: keep the shortest place
    let mut seen = HashSet::new();
    let mut out: Vec<Drive> = space("/").into_iter().collect();
    for (dev, mount) in rows {
        if mount == "/" { seen.insert(dev); continue; }
        if seen.insert(dev) { out.extend(space(&mount)); }
    }
    out
}

fn base(p: &str) -> &str { p.rsplit('/').next().unwrap_or(p) }
/// The last three parts of a path are enough to tell two scripts apart.
fn short(p: &str) -> String {
    let home = std::env::var("HOME").unwrap_or_default();
    let p = p.strip_prefix(&home).filter(|r| home.len() > 1 && r.starts_with('/')).unwrap_or(p);
    let parts: Vec<&str> = p.split('/').filter(|s| !s.is_empty() && *s != ".").collect();
    parts[parts.len().saturating_sub(3)..].join("/")
}
/// A program's own name, and for node, python, java and shells which script it runs.
/// Only a file name is ever taken from the command line: the rest of it can hold passwords.
fn describe(comm: &str, cmdline: &str, cwd: &str) -> (String, String) {
    let args: Vec<&str> = cmdline.split('\0').filter(|a| !a.is_empty()).collect();
    let Some(first) = args.first() else { return (comm.into(), String::new()) };
    // Programs that rename themselves: "nginx: worker process", "/opt/chrome/chrome --type=renderer"
    let first = first.split(": ").next().unwrap_or(first).split(" -").next().unwrap_or(first).trim_start_matches('-');
    let mut name = base(first.trim_end_matches(':')).trim().to_string();
    // "redis-server *:6379": the real name is the part before the extra text
    if name.is_empty() || name.len() > 60 || (name.contains(' ') && name.starts_with(comm)) { name = comm.into(); }
    let kind = name.trim_end_matches(|c: char| c.is_ascii_digit() || c == '.');
    if !matches!(kind, "node" | "nodejs" | "python" | "java" | "bash" | "sh" | "zsh" | "fish" | "dash" | "ruby" | "perl" | "php" | "deno" | "bun") { return (name, String::new()); }
    let file = |a: &str| {
        if a.len() > 300 || a.contains(|c: char| c.is_whitespace() || "=;|&$'\"".contains(c)) { return String::new(); }
        short(&if a.starts_with('/') || cwd.is_empty() { a.to_string() } else { format!("{cwd}/{a}") })
    };
    let mut rest = args[1..].iter();
    while let Some(a) = rest.next() {
        match *a {
            "-jar" => return (name, rest.next().map(|j| file(j)).unwrap_or_default()),
            "-m" if kind == "python" => return (name, rest.next().map(|m| m.chars().take(60).collect()).unwrap_or_default()),
            "-c" | "-e" | "-p" | "--eval" | "--print" | "-lc" | "-ic" => return (name, String::new()),
            "-r" | "--require" | "--import" | "--loader" | "-cp" | "-classpath" | "--class-path" => { rest.next(); }
            a if a.starts_with('-') || a.starts_with('@') => {}
            a if kind == "java" => return (name, a.rsplit('.').next().unwrap_or(a).chars().take(60).collect()),
            a => return (name, file(a)),
        }
    }
    (name, String::new())
}

/// The numbers after the program name in /proc/PID/stat: (name, state, parent, cpu ticks, start time).
fn parse_stat(s: &str) -> Option<(&str, char, u32, u64, u64)> {
    let (open, close) = (s.find('(')?, s.rfind(')')?);
    let f: Vec<&str> = s.get(close + 2..)?.split(' ').collect();
    Some((&s[open + 1..close], f.first()?.chars().next()?, f.get(1)?.parse().ok()?, f.get(11)?.parse::<u64>().ok()? + f.get(12)?.parse::<u64>().ok()?, f.get(19)?.parse().ok()?))
}

impl System {
    pub fn new() -> Self {
        let users = read("/etc/passwd").lines().filter_map(|l| { let f: Vec<&str> = l.split(':').collect(); Some((f.get(2)?.parse().ok()?, f[0].to_string())) }).collect();
        let mut s = System {
            ticks: unsafe { libc::sysconf(libc::_SC_CLK_TCK) }.max(1) as f64,
            page: unsafe { libc::sysconf(libc::_SC_PAGESIZE) }.max(1) as u64,
            users, cpu: cpu_times(&read("/proc/stat")), totals: None, idents: HashMap::new(), before: HashMap::new(), scanned: None,
            sockets: HashMap::new(), owners: HashMap::new(), net_scanned: None,
        };
        s.totals = Some((Instant::now(), network().0, disk_io()));
        s
    }

    pub fn now(&mut self) -> Now {
        let mut n = Now::default();
        let times = cpu_times(&read("/proc/stat"));
        let share: Vec<f64> = times.iter().zip(&self.cpu).map(|(a, b)| {
            let total = a.1.saturating_sub(b.1);
            if total == 0 { f64::NAN } else { a.0.saturating_sub(b.0) as f64 * 100.0 / total as f64 }
        }).collect();
        if let Some(all) = share.first().filter(|v| v.is_finite()) { n.cpu = Some(all.min(100.0)); n.cores = share[1..].to_vec(); }
        self.cpu = times;

        let mem: HashMap<String, u64> = read("/proc/meminfo").lines().filter_map(|l| {
            let (k, v) = l.split_once(':')?;
            Some((k.to_string(), v.split_whitespace().next()?.parse::<u64>().ok()? * 1024))
        }).collect();
        let m = |k: &str| *mem.get(k).unwrap_or(&0);
        n.mem_total = m("MemTotal");
        n.mem_used = n.mem_total.saturating_sub(m("MemAvailable"));
        n.mem_cached = m("Cached") + m("SReclaimable");
        n.swap_total = m("SwapTotal");
        n.swap_used = n.swap_total.saturating_sub(m("SwapFree"));
        let l: Vec<f64> = read("/proc/loadavg").split(' ').take(3).filter_map(|v| v.parse().ok()).collect();
        if l.len() == 3 { n.load = Some([l[0], l[1], l[2]]); }

        let ((net, link), io, t) = (network(), disk_io(), Instant::now());
        if let Some((before, net0, io0)) = self.totals {
            let secs = t.duration_since(before).as_secs_f64().max(0.001);
            (n.rx, n.tx) = since(net, net0, secs);
            (n.read, n.write) = since(io, io0, secs);
        }
        n.link = link;
        self.totals = Some((t, net, io));
        n.drives = drives();
        n
    }

    pub fn apps(&mut self, with_net: bool) -> (Vec<Proc>, f64) {
        let t = Instant::now();
        let secs = self.scanned.map_or(0.0, |b| t.duration_since(b).as_secs_f64());
        let cores = self.cpu.len().saturating_sub(1).max(1) as f64;
        let mut after = HashMap::with_capacity(self.before.len() + 16);
        let mut idents = HashMap::with_capacity(self.idents.len() + 16);
        let mut out = Vec::with_capacity(self.before.len() + 16);
        for e in fs::read_dir("/proc").into_iter().flatten().flatten() {
            let Some(pid) = e.file_name().to_str().and_then(|s| s.parse::<u32>().ok()) else { continue };
            let dir = format!("/proc/{pid}");
            let stat = quick(&format!("{dir}/stat"));
            let Some((comm, state, parent, ticks, start)) = parse_stat(&stat) else { continue };
            let kernel = pid == 2 || parent == 2;
            let key = (pid, start);
            let id = match self.idents.remove(&key) {
                Some(i) if i.comm == comm => i,
                _ => {
                    let uid = fs::metadata(&dir).map(|m| m.uid()).unwrap_or(0);
                    let docker = !kernel && ["docker", "containerd", "libpod", "kubepods"].iter().any(|v| quick(&format!("{dir}/cgroup")).contains(v)) && comm != "dockerd" && comm != "containerd";
                    let user = if docker { "Docker".into() } else { self.users.get(&uid).cloned().unwrap_or_default() };
                    let (name, hint) = if kernel { ("Linux kernel".into(), String::new()) } else {
                        let cwd = fs::read_link(format!("{dir}/cwd")).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
                        describe(comm, &read(format!("{dir}/cmdline")), &cwd)
                    };
                    Ident { comm: comm.into(), name, hint, user, io: !kernel && !quick(&format!("{dir}/io")).is_empty() }
                }
            };
            // Memory only this program holds. Shared memory would be counted once for every program using it.
            let mem = if kernel { 0 } else {
                let s = quick(&format!("{dir}/statm"));
                let mut f = s.split(' ').skip(1).map(|v| v.parse::<u64>().unwrap_or(0));
                let (resident, shared) = (f.next().unwrap_or(0), f.next().unwrap_or(0));
                resident.saturating_sub(shared) * self.page
            };
            // Only readable for programs of the same user.
            let mut io = (0, 0);
            for l in (if id.io { quick(&format!("{dir}/io")) } else { String::new() }).lines() {
                if let Some(v) = l.strip_prefix("read_bytes: ") { io.0 = v.parse().unwrap_or(0); }
                if let Some(v) = l.strip_prefix("write_bytes: ") { io.1 = v.parse().unwrap_or(0); }
            }
            let mut p = Proc { pid, name: id.name.clone(), hint: id.hint.clone(), user: id.user.clone(), mem, ..Default::default() };
            if secs > 0.0 {
                // Not in the last look: it started since, so all of its time counts.
                let b = self.before.get(&key).map_or((0, (0, 0)), |b| (b.ticks, b.io));
                p.cpu = (ticks.saturating_sub(b.0) as f64 / self.ticks / secs / cores * 100.0).min(100.0);
                (p.read, p.write) = since(io, b.1, secs);
            }
            p.load = p.cpu / 100.0 * cores + if state == 'D' { 1.0 } else { 0.0 };
            after.insert(key, Before { ticks, io });
            idents.insert(key, id);
            out.push(p);
        }
        self.before = after;
        self.idents = idents;
        self.scanned = Some(t);
        if with_net { self.traffic(&mut out); }
        (out, secs)
    }

    fn traffic(&mut self, procs: &mut [Proc]) {
        let t = Instant::now();
        let now = tcp_sockets();
        if now.keys().any(|i| !self.owners.contains_key(i)) {
            let mut owners: HashMap<u32, Option<u32>> = now.keys().map(|i| (*i, None)).collect();
            for p in procs.iter() {
                for fd in fs::read_dir(format!("/proc/{}/fd", p.pid)).into_iter().flatten().flatten() {
                    let Ok(link) = fs::read_link(fd.path()) else { continue };
                    let inode = link.to_str().and_then(|l| l.strip_prefix("socket:[")).and_then(|l| l.strip_suffix(']')).and_then(|i| i.parse::<u32>().ok());
                    if let Some(o) = inode.and_then(|i| owners.get_mut(&i)) { *o = Some(p.pid); }
                }
            }
            self.owners = owners;
        }
        if let Some(before) = self.net_scanned {
            let secs = t.duration_since(before).as_secs_f64().max(0.001);
            let at: HashMap<u32, usize> = procs.iter().enumerate().map(|(i, p)| (p.pid, i)).collect();
            for (inode, bytes) in &now {
                let Some(i) = self.owners.get(inode).copied().flatten().and_then(|pid| at.get(&pid)) else { continue };
                let (rx, tx) = since(*bytes, *self.sockets.get(inode).unwrap_or(&(0, 0)), secs);
                procs[*i].rx += rx;
                procs[*i].tx += tx;
            }
        }
        self.sockets = now;
        self.net_scanned = Some(t);
    }
}

/// Addresses of Docker-like bridges: traffic to them never leaves this computer.
fn bridge_nets() -> Vec<(u32, u32)> {
    let mut out = vec![];
    unsafe {
        let mut list: *mut libc::ifaddrs = std::ptr::null_mut();
        if libc::getifaddrs(&mut list) != 0 { return out; }
        let mut p = list;
        while !p.is_null() {
            let i = &*p;
            let name = std::ffi::CStr::from_ptr(i.ifa_name).to_string_lossy();
            if !i.ifa_addr.is_null() && !i.ifa_netmask.is_null() && (*i.ifa_addr).sa_family as i32 == libc::AF_INET && ["docker", "br-", "veth", "virbr"].iter().any(|v| name.starts_with(v)) {
                let ip = |a: *const libc::sockaddr| u32::from_be((*(a as *const libc::sockaddr_in)).sin_addr.s_addr);
                let mask = ip(i.ifa_netmask);
                out.push((ip(i.ifa_addr) & mask, mask));
            }
            p = i.ifa_next;
        }
        libc::freeifaddrs(list);
    }
    out
}
fn leaves_computer(src: &[u8], dst: &[u8], bridges: &[(u32, u32)]) -> bool {
    if src == dst { return false; }
    let v4 = if dst.len() == 4 { Some(dst) } else if dst[..10].iter().all(|b| *b == 0) && dst[10..12] == [255, 255] { Some(&dst[12..]) } else { None };
    match v4 {
        Some(d) => { let ip = u32::from_be_bytes([d[0], d[1], d[2], d[3]]); ip >> 24 != 127 && !bridges.iter().any(|(net, mask)| ip & mask == *net) }
        None => !(dst[..15].iter().all(|b| *b == 0) && dst[15] <= 1),
    }
}

/// Every open TCP connection to another computer, straight from the kernel (what `ss -ti` uses): inode -> bytes in, out.
fn tcp_sockets() -> HashMap<u32, Bytes> {
    let mut out = HashMap::new();
    let bridges = bridge_nets();
    let fd = unsafe { libc::socket(libc::AF_NETLINK, libc::SOCK_RAW | libc::SOCK_CLOEXEC, 4) }; // NETLINK_SOCK_DIAG
    if fd < 0 { return out; }
    let wait = libc::timeval { tv_sec: 1, tv_usec: 0 };
    unsafe { libc::setsockopt(fd, libc::SOL_SOCKET, libc::SO_RCVTIMEO, &wait as *const _ as *const _, std::mem::size_of_val(&wait) as u32) };
    let mut buf = vec![0u8; 256 * 1024];
    for family in [libc::AF_INET, libc::AF_INET6] {
        let mut q = [0u8; 72]; // nlmsghdr (16) + inet_diag_req_v2 (56)
        q[0..4].copy_from_slice(&72u32.to_ne_bytes());
        q[4..6].copy_from_slice(&20u16.to_ne_bytes()); // SOCK_DIAG_BY_FAMILY
        q[6..8].copy_from_slice(&0x301u16.to_ne_bytes()); // request, dump
        q[16] = family as u8;
        q[17] = libc::IPPROTO_TCP as u8;
        q[18] = 1 << 1; // INET_DIAG_INFO
        q[20..24].copy_from_slice(&(0xfffu32 & !(1 << 3 | 1 << 6 | 1 << 10)).to_ne_bytes()); // not half-open, finished or listening
        if unsafe { libc::send(fd, q.as_ptr() as *const _, q.len(), 0) } < 0 { continue; }
        'answers: loop {
            let got = unsafe { libc::recv(fd, buf.as_mut_ptr() as *mut _, buf.len(), 0) };
            if got <= 0 { break; }
            let mut b = &buf[..got as usize];
            while b.len() >= 16 {
                let len = u32::from_ne_bytes(b[0..4].try_into().unwrap()) as usize;
                let kind = u16::from_ne_bytes(b[4..6].try_into().unwrap());
                if kind == 2 || kind == 3 || len < 16 || len > b.len() { break 'answers; } // error, done
                if let Some((inode, bytes)) = parse_socket(&b[16..len], &bridges) { out.insert(inode, bytes); }
                b = &b[((len + 3) & !3).min(b.len())..];
            }
        }
    }
    unsafe { libc::close(fd) };
    out
}
/// One inet_diag_msg (72 bytes) and its attributes; tcp_info holds bytes_acked at 120 and bytes_received at 128.
fn parse_socket(m: &[u8], bridges: &[(u32, u32)]) -> Option<(u32, Bytes)> {
    if m.len() < 72 { return None; }
    let n = if m[0] as i32 == libc::AF_INET { 4 } else { 16 };
    if !leaves_computer(&m[8..8 + n], &m[24..24 + n], bridges) { return None; }
    let inode = u32::from_ne_bytes(m[68..72].try_into().ok()?);
    let mut a = &m[72..];
    while a.len() >= 4 {
        let len = u16::from_ne_bytes([a[0], a[1]]) as usize;
        if len < 4 || len > a.len() { break; }
        if u16::from_ne_bytes([a[2], a[3]]) == 2 && len >= 4 + 136 {
            let at = |i: usize| u64::from_ne_bytes(a[4 + i..12 + i].try_into().unwrap());
            return Some((inode, (at(128), at(120))));
        }
        a = &a[((len + 3) & !3).min(a.len())..];
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names() {
        let d = |comm: &str, args: &[&str], cwd: &str| describe(comm, &args.join("\0"), cwd);
        assert_eq!(d("MainThread", &["/opt/n/bin/node", "server/index.js"], "/srv/dash"), ("node".into(), "dash/server/index.js".into()));
        assert_eq!(d("node", &["node", "--import", "x.js", "/a/b/c/d.js"], ""), ("node".into(), "b/c/d.js".into()));
        assert_eq!(d("java", &["java", "-Xmx4G", "-jar", "paper.jar", "nogui"], "/srv/games/one"), ("java".into(), "games/one/paper.jar".into()));
        assert_eq!(d("python3", &["python3.12", "-m", "http.server"], "/x"), ("python3.12".into(), "http.server".into()));
        assert_eq!(d("nginx", &["nginx: worker process"], ""), ("nginx".into(), "".into()));
        assert_eq!(d("chrome", &["/opt/google/chrome/chrome --type=renderer --lang=en"], ""), ("chrome".into(), "".into()));
        assert_eq!(d("redis-server", &["redis-server *:6379"], "").0, "redis-server");
        assert_eq!(d("bash", &["-bash"], "/"), ("bash".into(), "".into()));
        assert_eq!(d("kworker", &[], ""), ("kworker".into(), "".into()));
    }
    #[test]
    fn command_lines_never_leak() {
        for args in [&["bash", "-c", "curl -H token:SECRET"][..], &["python3", "-c", "SECRET"], &["node", "-e", "SECRET"], &["sh", "TOKEN=SECRET"], &["mysql", "-pSECRET"], &["node", "--key=SECRET"]] {
            let (n, h) = describe("x", &args.join("\0"), "/srv");
            assert!(!format!("{n}{h}").contains("SECRET"), "{n} {h}");
        }
    }
    #[test]
    fn stat_with_odd_names() {
        let s = "42 (a) b (c)) S 7 1 1 0 -1 4 0 0 0 0 30 12 0 0 20 0 1 0 999 0 0";
        assert_eq!(parse_stat(s), Some(("a) b (c)", 'S', 7, 42, 999)));
    }
    #[test]
    fn only_outside_traffic() {
        let docker = [(u32::from_be_bytes([172, 17, 0, 0]), 0xffff0000)];
        assert!(!leaves_computer(&[127, 0, 0, 1], &[127, 0, 0, 2], &docker));
        assert!(!leaves_computer(&[172, 17, 0, 1], &[172, 17, 0, 9], &docker));
        assert!(leaves_computer(&[10, 0, 0, 2], &[8, 8, 8, 8], &docker));
        let mut mapped = [0u8; 16]; mapped[10] = 255; mapped[11] = 255; mapped[12] = 127; mapped[15] = 1;
        assert!(!leaves_computer(&[1; 16], &mapped, &docker));
        let mut local = [0u8; 16]; local[15] = 1;
        assert!(!leaves_computer(&[1; 16], &local, &docker));
    }
    #[test]
    fn reads_this_computer() {
        let mut s = System::new();
        s.apps(true);
        let t = Instant::now();
        let mut x = 1u64;
        while t.elapsed().as_millis() < 400 { x = std::hint::black_box(x.wrapping_mul(3)); }
        let n = s.now();
        assert!(n.cpu.unwrap() > 0.0 && n.mem_used > 0 && n.mem_used < n.mem_total && !n.drives.is_empty());
        let (apps, secs) = s.apps(true);
        let me = apps.iter().find(|p| p.pid == std::process::id()).unwrap();
        assert!(secs > 0.3 && me.cpu > 0.0 && me.mem > 0);
    }
}
