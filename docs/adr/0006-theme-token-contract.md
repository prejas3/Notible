# ADR-0006: One appearance token contract

- Status: accepted for local implementation
- Date: 2026-08-07
- Scope: Core and the theme/plugin boundary

## Decision

Notible has one semantic contract of CSS tokens. The names `--bg`, `--text`,
`--accent`, `--surface-*`, `--border-*`, `--radius-*` and the density tokens
are canonical for Core. The older `--archive-*` layer stays as a
compatibility alias set by `applyTheme()`, not as a second, independent
palette.

A theme or plugin may change tokens and add its own styles through the stable
contract; it should not rely on an incidental DOM hierarchy or override
classes with incidental selectors. CSS files can migrate gradually, but every
new rule should use the semantic tokens.

## Consequences

- changing the theme does not require keeping two colour sources in sync;
- existing components stay compatible during the migration;
- a static test checks that the aliases stay bound to Core;
- fully splitting the CSS into Core and theme/plugin parts still requires
  migrating rules, but not changing the component contract at each step.
