# camelot-route-guard

Three small guards for anything that routes model traffic. Rust standard library only.

| Module | What it does |
|---|---|
| `breaker` | Rests a failing provider, then lets **one** trial request through before trusting it again |
| `recall` | Shortens long tool output, and returns the hidden lines on request |
| `startgate` | Refuses to start on a missing, weak or publicly known secret |

## Command line

```powershell
# Stop a launch if any of these is unsafe
camelot-route-guard start-check REDIS_PASSWORD QR_PILL_SECRET MEMPALACE_SECRET
if ($LASTEXITCODE) { exit 1 }

# Find built-in fallback secrets and pasted-in keys
camelot-route-guard audit .
```

Exit codes: 0 clean, 1 problems found, 2 wrong usage. Output names the place, never the value.
Accept a line on purpose with a `route-guard: ok` comment on it.

## In a router

```rust
use camelot_route_guard::breaker::{Admission, Breakers, Outcome};
use std::time::Instant;

let breakers = Breakers::default();
match breakers.pick(&["freellmapi", "omniroute"], Instant::now()) {
    Some(Admission::Go(permit)) => {
        let status = call(permit.provider()); // your request; None if nothing came back
        breakers.report(permit, Outcome::from_status(status, None), Instant::now());
    }
    Some(Admission::Wait(time)) => { /* every provider is resting: tell the caller how long */ }
    None => { /* no providers configured */ }
}
```

Report every permit. A trial that is never reported blocks its provider for three minutes.

## Limits

- `recall` needs one `Store` per session. Ids are guessable, so sharing one would let a session
  read another's output.
- `recall` only helps if the model has a `recall` tool wired to `Store::recall`.
- `audit` reads line by line, so it misses a fallback split across lines.
- This is not `stc_circuit_breaker.py`. That one is about hostile origins, this one about
  provider health.
