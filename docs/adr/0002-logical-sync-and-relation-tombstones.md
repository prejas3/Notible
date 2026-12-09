# ADR-0002: Logical sync and relation tombstones

Status: **Proposed**  
Date: 2026-08-07

## Context

Sync currently sends objects, relations and object tombstones. Objects can be
merged by `updated_at`, but deleting a relation is not a separate operation
that can later be replayed on another device.

## Decision

Sync works on logical changes, not on the SQLite file. Relations have their
own `relation.created` and `relation.deleted` operations, their own operation
ids and a tombstone retention mechanism.

Every operation must be idempotent and safe to deliver again. The local
outbox keeps operations until the server confirms them.

## First conflict model

Deterministic last-writer-wins for the whole object stays, but with an
explicit version, source, operation id and a conflict report. Per-field merge
is a separate decision after testing real scenarios.

## Acceptance condition

Tests cover offline work, retries, duplicate delivery, reordering, object
deletion, relation deletion and relation re-creation. None of these scenarios
may bring back a deleted relation without a new, explicit user action.
