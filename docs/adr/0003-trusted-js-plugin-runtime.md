# ADR-0003: The first plugin runtime is trusted JS/TS

Status: **Proposed**  
Date: 2026-08-07

## Context

Notible is built on Tauri. Rust/Tauri plugins are compiled together with the
app, so they are not a good first mechanism for users' external plugins. The
UI is written in React/TypeScript.

## Decision

The first generation of external plugins is loaded JS/TS and treated as
trusted code. The runtime provides a manifest, an API version, explicit
permissions, cleanup, logging, enabling/disabling and an error boundary.

We promise no security isolation. A plugin can do a lot because it runs in
the same WebView, so installation requires a warning and a confirmation.

## Later alternative

A process sandbox with JSON-RPC may be considered once the API is stable. It
does not block the first generation of plugins, but the word "sandboxed" is
not used until isolation has actually been tested.

## Acceptance condition

A demo plugin can register a command, a view, settings and an event, and
after being disabled it leaves no listeners, timers, styles or registry
entries behind.
