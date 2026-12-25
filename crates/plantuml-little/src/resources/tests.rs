use crate::{convert, convert_restricted, Error};

fn denied(body: &str) {
    let source = format!("@startuml\n{body}\nAlice -> Bob: done\n@enduml");
    assert!(
        matches!(convert_restricted(&source), Err(Error::ResourceDenied)),
        "{body}"
    );
}

#[test]
fn self_contained() {
    // cjk-allow: Issue #320 Unicode sequence diagram.
    let source = "@startuml\ntitle Demo\nalt ok\nBob -> Alice : 同步消息\nBob --> Alice : 虚线（返回）\nelse other\nBob ->> Alice : 细箭头\nend\nnote right: hello\n@enduml";
    let svg = convert_restricted(source).unwrap();
    // cjk-allow: Verify all three labels survive SVG encoding.
    for label in ["Demo", "同步消息", "虚线（返回）", "细箭头", "hello"] {
        let encoded: String = label
            .chars()
            .map(|c| {
                if c.is_ascii() {
                    c.to_string()
                } else {
                    format!("&#{};", c as u32)
                }
            })
            .collect();
        assert!(svg.contains(&encoded), "{label}");
    }
    assert_eq!(svg, convert(source).unwrap());
}

#[test]
fn resource_operations() {
    for body in [
        "!include missing",
        "!includedef missing",
        "!include <missing>",
        "!import missing.zip",
        "!theme plain",
        "!theme plain from missing",
        "!include https://example.invalid/test",
        "title %getenv(\"HOME\")",
        "title %file_exists(\"missing\")",
        "title %get_all_theme()",
        "title %get_all_stdlib()",
        "title %load_json(\"missing\")",
        "!$secret = %getenv(\"HOME\")\ntitle $secret",
        "A -> B: hello\nnote right: <img:missing.png>",
        "A -> B: hello\nnote right: <img:https://example.invalid/image.png>",
    ] {
        denied(body);
    }
}

struct Fixture(std::path::PathBuf);

impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("plantuml-restricted-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn trusted_files_and_cached_images_stay_private() {
    use base64::Engine;
    let fixture = Fixture::new();
    let include = fixture.0.join("note.puml");
    std::fs::write(&include, "A -> B: privateLabel").unwrap();
    let source = format!("@startuml\n!include {}\n@enduml", include.display());
    assert!(convert(&source).unwrap().contains("privateLabel"));
    let error = convert_restricted(&source).unwrap_err();
    assert_eq!(error.to_string(), "PlantUML resource access denied");

    let image = fixture.0.join("pixel.png");
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    std::fs::write(
        &image,
        base64::engine::general_purpose::STANDARD
            .decode(png)
            .unwrap(),
    )
    .unwrap();
    let body = format!(
        "!$path = \"{}\"\nA -> B: hi\nnote right: <img:$path>",
        image.display()
    );
    assert!(convert(&format!("@startuml\n{body}\n@enduml"))
        .unwrap()
        .contains(png));
    denied(&body);
    let inline =
        format!("@startuml\nA -> B: hi\nnote right: <img:data:image/png;base64,{png}>\n@enduml");
    assert!(convert_restricted(&inline).unwrap().contains(png));
    assert!(convert(&source).unwrap().contains("privateLabel"));
}

#[test]
fn concurrent_and_nested_calls_restore_the_callers_policy() {
    use super::{scope, Access};
    let start = std::sync::Barrier::new(2);
    let source = "@startuml\ntitle %file_exists(\"Cargo.toml\")\nA -> B\n@enduml";
    std::thread::scope(|threads| {
        let worker = threads.spawn(|| {
            scope(Access::Restricted, || {
                start.wait();
                let denied = convert_restricted(source);
                let nested = convert(source);
                start.wait();
                assert!(matches!(denied, Err(Error::ResourceDenied)));
                assert!(nested?.contains("true"));
                super::require_host()
            })
        });
        start.wait();
        let trusted = convert(source);
        start.wait();
        assert!(trusted.unwrap().contains("true"));
        assert!(matches!(worker.join().unwrap(), Err(Error::ResourceDenied)));
        assert!(matches!(
            convert_restricted(source),
            Err(Error::ResourceDenied)
        ));
    });
}

#[cfg(feature = "remote")]
#[test]
fn remote_resources_never_contact_the_server() {
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    server.set_nonblocking(true).unwrap();
    let url = format!("http://{}/fixture", server.local_addr().unwrap());
    for body in [
        format!("!includeurl {url}"),
        format!("!import {url}"),
        format!("!theme plain from {url}"),
        format!("A -> B: hi\nnote right: <img:{url}>"),
    ] {
        denied(&body);
    }
    assert_eq!(
        server.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}
