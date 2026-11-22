//! Prints the running apps TabKeeper would record, as JSON. A quick manual check of the platform
//! adapter on a given machine:  cargo run --example list_apps
fn main() {
    let apps = tabkeeper_lib::platform::current().running_apps();
    println!("{}", serde_json::to_string_pretty(&apps).unwrap());
}
