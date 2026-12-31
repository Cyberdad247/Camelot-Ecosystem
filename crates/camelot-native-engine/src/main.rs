use std::path::PathBuf;

use anyhow::Result;
use camelot_native_engine::{
    bench::{tokens_per_second, Target},
    build,
    home::Home,
    key, model,
    pins::MODEL,
    serve::{serve, Limits},
};
use clap::{Args, Parser, Subcommand};

/// Local model server for Bifrost: llama.cpp in C++, on the GPU through Vulkan.
#[derive(Parser)]
#[command(version)]
struct Cli {
    /// Folder for the engine, model and key. Default: this user's data folder.
    #[arg(long, global = true, env = "CAMELOT_NATIVE_ENGINE_HOME")]
    home: Option<PathBuf>,
    #[command(subcommand)]
    command: Action,
}

#[derive(Subcommand)]
enum Action {
    /// Compile llama-server from the pinned source.
    Build {
        /// Leave GPU support out.
        #[arg(long)]
        cpu_only: bool,
    },
    /// Download the pinned model and check its hash.
    Fetch,
    /// Run the server on 127.0.0.1 until it is stopped.
    Serve(ServeArgs),
    /// Compare answer speed with Ollama. Both must be running.
    Bench(BenchArgs),
}

#[derive(Args)]
struct ServeArgs {
    #[arg(long, default_value_t = 8101)]
    port: u16,
    /// Tokens of context, shared by all slots.
    #[arg(long, default_value_t = 8192)]
    context: u32,
    /// Requests answered at once.
    #[arg(long, default_value_t = 1)]
    slots: u32,
    /// Layers on the GPU. Default: as many as fit. 0 uses only the processor.
    #[arg(long)]
    gpu_layers: Option<u32>,
    /// Memory for reusing earlier prompts, in MiB.
    #[arg(long, default_value_t = 256)]
    cache_mib: u32,
}

#[derive(Args)]
struct BenchArgs {
    #[arg(long, default_value_t = 8101)]
    port: u16,
    /// Model name in Ollama. For a fair test, import the same model file.
    #[arg(long)]
    ollama_model: String,
    #[arg(long, default_value = "http://127.0.0.1:11434")]
    ollama_url: String,
    #[arg(long, default_value_t = 5)]
    runs: usize,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let home = Home::resolve(cli.home)?;
    match cli.command {
        Action::Build { cpu_only } => {
            let binary = build::build(&home.source(), !cpu_only)?;
            println!("Built {}", binary.display());
            Ok(())
        }
        Action::Fetch => {
            model::fetch(&MODEL, &home.model())?;
            println!("Model is ready: {}", home.model().display());
            Ok(())
        }
        Action::Serve(args) => run_server(&home, &args),
        Action::Bench(args) => compare(&home, args),
    }
}

fn run_server(home: &Home, args: &ServeArgs) -> Result<()> {
    let binary = build::server_binary(&home.source())?;
    println!("Checking the model file");
    model::verify(&MODEL, &home.model())?;
    key::ensure_key(&home.key())?;
    println!("Bifrost's key is in {}", home.key().display());
    let limits = Limits {
        port: args.port,
        context: args.context,
        slots: args.slots,
        gpu_layers: args.gpu_layers,
        cache_mib: args.cache_mib,
    };
    serve(&binary, &home.model(), &home.key(), &limits)
}

fn compare(home: &Home, args: BenchArgs) -> Result<()> {
    let native = Target {
        name: "Native engine",
        base_url: format!("http://127.0.0.1:{}", args.port),
        model: MODEL.alias.to_owned(),
        key: Some(key::ensure_key(&home.key())?),
    };
    let ollama = Target {
        name: "Ollama",
        base_url: args.ollama_url,
        model: args.ollama_model,
        key: None,
    };
    for target in [native, ollama] {
        let speed = tokens_per_second(&target, args.runs)?;
        println!("{:<14} {speed:>7.1} tokens per second", target.name);
    }
    Ok(())
}
