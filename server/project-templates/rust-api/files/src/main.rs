use axum::{Json, Router, extract::Query, response::Html, routing::get};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct Roll {
    sides: Option<u32>,
}

#[derive(Serialize)]
struct Rolled {
    sides: u32,
    result: u32,
}

// Change this first: add your own routes next to this one.
async fn roll(Query(query): Query<Roll>) -> Json<Rolled> {
    let sides = query.sides.unwrap_or(6).clamp(2, 1000);
    // The clock is random enough for a toy die. Use the `rand` crate for real games.
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |time| time.subsec_nanos());
    let result = (nanos / 1000) % sides + 1;
    Json(Rolled { sides, result })
}

#[tokio::main]
async fn main() {
    let port = std::env::var("PORT").unwrap_or_else(|_| "3000".into());

    let app = Router::new()
        // include_str! builds index.html into the program.
        .route("/", get(|| async { Html(include_str!("../index.html")) }))
        .route("/api/roll", get(roll));

    let listener = tokio::net::TcpListener::bind(format!("127.0.0.1:{port}"))
        .await
        .expect("the port is already in use");
    println!("Listening on http://localhost:{port}");
    axum::serve(listener, app).await.expect("server stopped");
}
