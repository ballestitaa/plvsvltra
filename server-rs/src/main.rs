//! Servidor independiente (desarrollo y pruebas). La app de escritorio lo enlaza como librería.
use plvsvltra_server::{app, db::Store};
use std::{env, path::PathBuf, sync::Arc};

fn var<T: std::str::FromStr>(name: &str, default: T) -> T {
    env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

#[tokio::main]
async fn main() {
    let data_dir = PathBuf::from(env::var("PLVSVLTRA_DATA_DIR").unwrap_or_else(|_| "data".into()));
    let port: u16 = var("PLVSVLTRA_PORT", 4317);
    let store = Store::open(&data_dir.join("plvsvltra.db")).expect("no se pudo abrir la base de datos");
    if let Ok(n) = store.recover_stale() {
        if n > 0 {
            eprintln!("{n} mensaje(s) quedaron en curso por un cierre previo y se marcaron como error.");
        }
    }
    let opts = app::Options {
        port,
        web_port: var("PLVSVLTRA_WEB_PORT", 5173),
        data_dir,
        web_dist: env::var("PLVSVLTRA_WEB_DIST").ok().filter(|s| !s.is_empty()).map(PathBuf::from),
        api_token: env::var("PLVSVLTRA_API_TOKEN").ok().filter(|s| !s.is_empty()),
        resolve_binary: None,
        kill_grace_ms: None,
    };
    let built = app::build(Arc::new(store), opts);
    let turns = built.turns.clone();
    // Ctrl+C: cancela el turno activo y espera a que el proceso termine antes de salir.
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        turns.shutdown().await;
        std::process::exit(0);
    });
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await.expect("puerto ocupado");
    println!("PlvsVltra API en http://127.0.0.1:{port}");
    axum::serve(listener, built.router).await.expect("servidor");
}
