# Constraint ledger for #1217

What happened to each rule the `pi-permission-system` module tree stated when its entries were cut to one line per file.
One file per batch of directories, one row per rule.

The old tree is `packages/pi-permission-system/docs/architecture/architecture.md` at `210c50816`; it held 115 passages labelled `Constraint:` or `Constraints:`, and each has at least one row marked "yes" here.
One passage often held several rules, and an unlabelled rule got a row too, which is why there are more rows than passages.

| Destination                                         | Rows |
| --------------------------------------------------- | ---- |
| A `Constraint:` comment in source                   | 682  |
| An entry in `constraints.md`                        | 27   |
| A dated note in an ADR                              | 4    |
| Dropped, with the reason in the row                 | 30   |
| Contradicted by the code, with what it does instead | 22   |
| Total                                               | 765  |

115 rows say "nothing yet" under "Enforced by": only a reader catches a breach.
A test is named there only after breaking the rule on purpose turned that test red.

This is a record of the move, not a living document.
The rules themselves live in the source and in `packages/pi-permission-system/docs/architecture/constraints.md`.
