# ADR-0001: SQLite as the source of truth

Status: **Proposed**  
Date: 2026-08-07

## Context

Notible stores objects, types, relations, history, data sources, automations
and sync configuration. Some flexible properties live as JSON in the `props`
column.

## Decision

SQLite stays the canonical source of truth. Markdown and JSON are formats for
import, export, backup or a portable projection, not a second authoritative
store of the same data.

Plugins get no direct SQL. They use the versioned Data API.

## Positive consequences

- relations, transactions and queries come naturally;
- atomicity and integrity can be guaranteed;
- sync can work on objects and operations;
- plugins are not tied to the private SQLite schema.

## Negative consequences

- migrations and exports have to be maintained;
- data portability needs a good exchange format;
- the public API has to hide schema details;
- the `props` JSON needs extra rules for indexing and validation.

## Alternatives rejected at this stage

- Markdown as the main source of everything: it does not fit relations,
  finance or transactional automations;
- SQLite and Markdown side by side: the risk of two sources of truth;
- syncing the `notible.db` file: binary conflicts, locks and no sensible
  merge.

## Acceptance condition

The user accepts that the API and export guarantee access to the data, while
the SQLite format itself stays an implementation detail.
