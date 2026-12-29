//! A short speed test: the processor, the memory and the disk that `dir` is on. A few seconds in all.
use std::hint::black_box;
use std::io::Write;
use std::path::Path;
use std::time::{Duration, Instant};

/// Millions of small calculations per second on one core.
fn core(time: Duration) -> f64 {
    let (start, mut n, mut x, mut f) = (Instant::now(), 0u64, 0x9E37_79B9_7F4A_7C15u64, 1.0f64);
    while start.elapsed() < time {
        for _ in 0..10_000 {
            x ^= x << 13; x ^= x >> 7; x ^= x << 17;
            f = (f + (x & 1023) as f64).sqrt() + 1.0;
        }
        n += 10_000;
    }
    black_box((x, f));
    n as f64 / start.elapsed().as_secs_f64() / 1e6
}

/// Gigabytes copied per second.
fn memory(time: Duration) -> f64 {
    const SIZE: usize = 48 << 20; // more than the processor keeps close by
    let (from, mut to) = (vec![1u8; SIZE], vec![2u8; SIZE]);
    let (start, mut n) = (Instant::now(), 0u64);
    while start.elapsed() < time { to.copy_from_slice(black_box(&from)); black_box(&mut to); n += SIZE as u64; }
    n as f64 / start.elapsed().as_secs_f64() / 1e9
}

/// Megabytes per second, until they are really on the disk.
fn disk(dir: &Path) -> Option<f64> {
    const PARTS: usize = 96;
    let path = dir.join(".maximus-speed-test");
    let _ = std::fs::remove_file(&path); // one that was left when the power went
    let mut x = 88172645463325252u64;
    let part: Vec<u8> = (0..1 << 17).flat_map(|_| { x ^= x << 13; x ^= x >> 7; x ^= x << 17; x.to_le_bytes() }).collect(); // disks that compress can't cheat
    let write = || -> std::io::Result<f64> {
        let mut f = std::fs::File::options().write(true).create_new(true).open(&path)?;
        let start = Instant::now();
        for _ in 0..PARTS { f.write_all(&part)?; }
        f.sync_all()?;
        Ok((PARTS * part.len()) as f64 / start.elapsed().as_secs_f64() / 1e6)
    };
    let speed = write().ok();
    let _ = std::fs::remove_file(&path);
    speed
}

pub fn json(dir: &Path) -> String {
    let time = Duration::from_millis(700);
    let one = core(time);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    let all: f64 = std::thread::scope(|s| (0..threads).map(|_| s.spawn(|| core(time))).collect::<Vec<_>>().into_iter().map(|t| t.join().unwrap_or(0.0)).sum());
    let mem = memory(time);
    format!("{{\"one\":{one:.0},\"all\":{all:.0},\"memory\":{mem:.1},\"disk\":{}}}", disk(dir).map_or("null".into(), |d| format!("{d:.0}")))
}
