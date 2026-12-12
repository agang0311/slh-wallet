mod harness;
use anyhow::{Result, ensure};
use std::{
    env,
    fs::File,
    io::{self, Read},
    process::ExitCode,
};

fn run() -> Result<bool> {
    let args: Vec<_> = env::args().skip(1).collect();
    ensure!(
        args.len() == 2 && args[0] == "check",
        "usage: vm-probe check SIGNED.json|-"
    );
    let source: Box<dyn Read> = if args[1] == "-" {
        Box::new(io::stdin())
    } else {
        Box::new(File::open(&args[1])?)
    };
    let mut data = Vec::new();
    source.take(4_000_001).read_to_end(&mut data)?;
    ensure!(data.len() <= 4_000_000, "fixture too large");
    let mut fixture: harness::Fixture = serde_json::from_slice(&data)?;
    let storage = fixture
        .storage_mass
        .take()
        .map(|s| s.parse::<u64>())
        .transpose()?;
    let (tx, entries) = fixture.populate()?;
    let result = harness::measure(&tx, entries, storage)?;
    println!("{}", serde_json::to_string(&result)?);
    Ok(result["ok"] == true)
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(_) => {
            eprintln!("Cannot read fixture. Usage: vm-probe check SIGNED.json|-");
            ExitCode::from(2)
        }
    }
}
