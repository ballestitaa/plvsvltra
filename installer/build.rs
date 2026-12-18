// Empaqueta plvsvltra.exe + web/ (de src-tauri/target/release) en un unico blob gzip
// que el instalador lleva embebido. Formato: [u32 n] n x ([u16 len][ruta][u64 len][bytes]).
use flate2::{write::GzEncoder, Compression};
use std::{fs, io::Write, path::Path};

fn walk(base: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) {
    for e in fs::read_dir(dir).expect("leer web/") {
        let p = e.unwrap().path();
        if p.is_dir() {
            walk(base, &p, out);
        } else {
            let rel = p.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
            out.push((rel, fs::read(&p).unwrap()));
        }
    }
}

fn main() {
    let rel = Path::new("../src-tauri/target/release");
    let exe = rel.join("plvsvltra.exe");
    assert!(exe.exists(), "falta {} (ejecuta `npm run desktop:exe` antes)", exe.display());
    println!("cargo:rerun-if-changed={}", exe.display());
    println!("cargo:rerun-if-changed={}", rel.join("web").display());

    let mut files = vec![("plvsvltra.exe".to_string(), fs::read(&exe).unwrap())];
    walk(rel, &rel.join("web"), &mut files);

    let mut raw = Vec::new();
    raw.extend((files.len() as u32).to_le_bytes());
    for (name, data) in &files {
        raw.extend((name.len() as u16).to_le_bytes());
        raw.extend(name.as_bytes());
        raw.extend((data.len() as u64).to_le_bytes());
        raw.extend(data);
    }
    let mut gz = GzEncoder::new(Vec::new(), Compression::best());
    gz.write_all(&raw).unwrap();
    let out = Path::new(&std::env::var("OUT_DIR").unwrap()).join("payload.gz");
    fs::write(out, gz.finish().unwrap()).unwrap();

    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("../src-tauri/icons/icon.ico")
            .set("ProductName", "PlvsVltra")
            .set("FileDescription", "Instalador de PlvsVltra")
            .set("CompanyName", "ballestitaa")
            .set("LegalCopyright", "Copyright © 2026 ballestitaa");
        res.compile().expect("recursos de Windows");
    }
}
