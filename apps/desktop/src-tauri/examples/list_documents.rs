//! Prints the documents TabKeeper would record for "This computer", as JSON, and whether it has
//! the access it needs. A manual check of the platform adapter:  cargo run --example list_documents
//! On macOS the program running this (your terminal) needs the Accessibility permission.
fn main() {
    let p = tabkeeper_lib::platform::current();
    eprintln!("access: {:?}, boot: {:?}", p.documents_access(), p.boot_id());
    let docs: Vec<_> = p
        .open_documents()
        .into_iter()
        .map(|d| serde_json::json!({ "app": d.app.display_name, "appId": d.app.app_id, "path": d.path, "title": d.title }))
        .collect();
    println!("{}", serde_json::to_string_pretty(&docs).unwrap());
}
