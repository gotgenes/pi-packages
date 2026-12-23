# Constraints that span modules

A rule is here when it holds only while two or more modules agree.
A rule that one module's edit can break is a comment labelled `Constraint:` in that module's source instead.

Each entry states the rule, then two fields:

- **Without it** says what goes wrong when the modules stop agreeing.
- **Enforced by** names the test, lint rule, or type that fails when the rule is broken.
  A test is named only after breaking the rule on purpose turned that test red.
  "Nothing yet" means only a reader catches it.

Each participating module carries one `Constraint:` line that names its entry's heading, so renaming a heading means updating those lines.

## Logging

### Both log stages descend into the same values

The review log's width cap (`capLogFieldWidths`) and both logs' command mask (`maskCommandFields`) each walk the whole detail record, and both ask `isPlainRecord` whether to descend into a value.

- **Without it:** one stage reaches a nested record the other skips, so a command there is written unmasked or unbounded.
- **Enforced by:** nothing yet.
