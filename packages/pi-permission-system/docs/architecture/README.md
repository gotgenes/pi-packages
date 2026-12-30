# Architecture

This directory documents the permission system's internal architecture, informed by [OpenCode's permission model](https://opencode.ai/docs/permissions/).

## Documents

| Document                                                 | Purpose                                                                                                                                                   |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [v3-architecture.md](./v3-architecture.md)               | Architecture as of v3.4–3.9 (pre-flat-config, pre-unified-evaluate). Retained as historical reference.                                                    |
| [architecture.md](./architecture.md)                     | Current architecture: unified rule model, evaluated ruleset, and session approval generalization                                                          |
| `roadmap.md`                                             | The open improvement phase: findings, steps, dependencies, and release batches. Present only while a phase is open.                                       |
| [constraints.md](./constraints.md)                       | The rules that hold only while two or more modules agree, each with what breaks without it and what enforces it.                                          |
| [history/](./history/README.md)                          | Per-phase records of the completed improvement phases (findings, plans, dependency graphs, metrics).                                                      |
| [complexity-review.md](./complexity-review.md)           | Research input: measured traffic, a survey of other harnesses, and five proposed directions, of which P4 is decided (ADR 0017) and the rest await review. |
| [investigating-a-report.md](./investigating-a-report.md) | Maintainer technique: reproduce a bypass claim live, price a gate change against the review log.                                                          |
