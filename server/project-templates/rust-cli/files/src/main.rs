use std::collections::BTreeMap;

fn main() {
    // Words typed after `cargo run --` replace the example sentence.
    let mut text = std::env::args().skip(1).collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        // Change this first.
        text = "the quick fox jumps over the lazy dog while the dog naps".to_string();
    }

    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for word in text.split_whitespace() {
        *counts.entry(word.to_lowercase()).or_insert(0) += 1;
    }

    let mut sorted: Vec<_> = counts.into_iter().collect();
    sorted.sort_by(|a, b| b.1.cmp(&a.1)); // most common first

    println!("Word counts:");
    for (word, count) in sorted {
        println!("{word:<12} {}", "*".repeat(count));
    }
}
