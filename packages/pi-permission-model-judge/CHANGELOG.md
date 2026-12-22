# Changelog

## [5.0.1](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v5.0.0...pi-permission-model-judge-v5.0.1) (2026-12-22)


### Bug Fixes

* **pi-permission-model-judge:** review mistyped paths in proven reads and writes outside the working directory ([#1207](https://github.com/gotgenes/pi-packages/issues/1207)) ([7e89485](https://github.com/gotgenes/pi-packages/commit/7e89485bac8e4999a2305f9cbe6a2001e14c9df9))
* **pi-permission-model-judge:** stop judging a subagent's whole bash command as a path ([#1207](https://github.com/gotgenes/pi-packages/issues/1207)) ([64c343c](https://github.com/gotgenes/pi-packages/commit/64c343c0cb86f49268cf3d69e140bccf7fdcfe04))

### Documentation

* **pi-permission-model-judge:** name the directional surfaces the judge reviews ([#1207](https://github.com/gotgenes/pi-packages/issues/1207)) ([8c3f014](https://github.com/gotgenes/pi-packages/commit/8c3f014fe4e60d1c5dc979a9ca81de3700024b8a))
* **pi-permission-model-judge:** show how to exempt sibling checkouts from the dropped-prefix pattern ([#1207](https://github.com/gotgenes/pi-packages/issues/1207)) ([52623c0](https://github.com/gotgenes/pi-packages/commit/52623c0b00af0c51974efcdf1e2960869f6cc528))
* **pi-permission-model-judge:** say which form of a path the typo patterns are matched against ([#1207](https://github.com/gotgenes/pi-packages/issues/1207)) ([37b53ed](https://github.com/gotgenes/pi-packages/commit/37b53ed2a4d9b470e7671dad649cfff5835fd8fb))

## [5.0.0](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v4.0.0...pi-permission-model-judge-v5.0.0) (2026-10-31)


### Bug Fixes

* **pi-permission-model-judge:** show session-start config warnings as a Pi notification in interactive sessions ([3a6177a](https://github.com/gotgenes/pi-packages/commit/3a6177aca71109ffe5b202b069bfc60d438fec47)), closes [#1092](https://github.com/gotgenes/pi-packages/issues/1092)
* **pi-permission-model-judge:** **breaking:** ignore an untrusted project's model-judge config ([a6c381a](https://github.com/gotgenes/pi-packages/commit/a6c381adeac3ba4fc6effa3400aecfa9d1427dfc)), closes [#1092](https://github.com/gotgenes/pi-packages/issues/1092)
* **pi-permission-model-judge:** warn when an untrusted project's model-judge config is skipped ([cb26da5](https://github.com/gotgenes/pi-packages/commit/cb26da5f356219e4514b1895aff8a40bec36d0f5)), closes [#1092](https://github.com/gotgenes/pi-packages/issues/1092)

### Documentation

* **pi-permission-model-judge:** document the project-trust gate on the project config ([b6d2be5](https://github.com/gotgenes/pi-packages/commit/b6d2be5bbb59e6211093c03c9864a14791f8f6db)), closes [#1092](https://github.com/gotgenes/pi-packages/issues/1092)

## [4.0.0](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v3.0.0...pi-permission-model-judge-v4.0.0) (2026-10-28)


### Bug Fixes

* **pi-permission-model-judge:** require zod 4.6.7, which patches CVE-2023-54404 ([c5b1b58](https://github.com/gotgenes/pi-packages/commit/c5b1b585a069f5e5b970dd8094ee5d3a88594caf)), closes [#1090](https://github.com/gotgenes/pi-packages/issues/1090)
* **pi-permission-model-judge:** **breaking:** reject a typoPatterns list longer than 1,000 entries before walking it ([224ec9f](https://github.com/gotgenes/pi-packages/commit/224ec9f9d78df52408745f244a0e8b787a766963)), closes [#1090](https://github.com/gotgenes/pi-packages/issues/1090)

## [3.0.0](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v2.0.0...pi-permission-model-judge-v3.0.0) (2026-09-11)


### Features

* **pi-permission-model-judge:** record the provider API and forced tool choice in the decision trail ([a3920ce](https://github.com/gotgenes/pi-packages/commit/a3920ceb71d3f4c98101d5a065ed0250d7f813f1)), closes [#905](https://github.com/gotgenes/pi-packages/issues/905)

### Bug Fixes

* **pi-permission-model-judge:** force the verdict tool call on OpenAI-compatible providers ([2951a70](https://github.com/gotgenes/pi-packages/commit/2951a70e962a89f6e056293deb197b0871bcd5bc)), closes [#905](https://github.com/gotgenes/pi-packages/issues/905)
* **pi-permission-model-judge:** **breaking:** require pi-ai 0.84.3 so every forced tool choice is honored ([f4d6f9b](https://github.com/gotgenes/pi-packages/commit/f4d6f9b0100ef8b1ddf84b81c4bcf5f65cea8112)), closes [#905](https://github.com/gotgenes/pi-packages/issues/905)

### Documentation

* **pi-permission-model-judge:** document the per-API forced tool choice and the new trail fields ([ac21853](https://github.com/gotgenes/pi-packages/commit/ac2185397d9644ced66cbb42ef890e793dfb35af)), closes [#905](https://github.com/gotgenes/pi-packages/issues/905)

### Miscellaneous Chores

* upgrade lint tooling and pin rumdl below the MD013 reflow regression ([0ee1ad8](https://github.com/gotgenes/pi-packages/commit/0ee1ad886815e6e50d99f66050fbbcf5a9f0319a)), closes [#866](https://github.com/gotgenes/pi-packages/issues/866)

<!-- Entries below this point were generated by release-please, which this
     repository used until 2026-09. Some record releases made in the
     packages' predecessor repositories, before the monorepo existed. See
     docs/decisions/0002-git-cliff-release-automation.md. -->

## [2.0.0](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v1.1.4...pi-permission-model-judge-v2.0.0) (2026-08-21)


### ⚠ BREAKING CHANGES

* **pi-permission-model-judge:** `@gotgenes/pi-permission-system` 20.10.0 through 26.x are no longer supported — their `permissions:ready` payload carries no `sessionId`, so the keyed lookup has no key and the link never registers. Upgrade `@gotgenes/pi-permission-system` to 27.0.0 or later.

### Features

* **pi-permission-model-judge:** warn once when the node's permission service cannot be resolved ([343cf5d](https://github.com/gotgenes/pi-packages/commit/343cf5ded1a305d16522c01c86ec2f916f0e9af2)), closes [#788](https://github.com/gotgenes/pi-packages/issues/788)


### Bug Fixes

* **pi-permission-model-judge:** register the model-judge link on the keyed ready channel ([5ea0651](https://github.com/gotgenes/pi-packages/commit/5ea065170cb1c375ba5c28d99273f855330f2667)), closes [#788](https://github.com/gotgenes/pi-packages/issues/788)


### Documentation

* **pi-permission-model-judge:** require pi-permission-system 27 for the keyed channel ([de745e2](https://github.com/gotgenes/pi-packages/commit/de745e2277145518c57acbcab53de95eecd837a8)), closes [#788](https://github.com/gotgenes/pi-packages/issues/788)

## [1.1.4](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v1.1.3...pi-permission-model-judge-v1.1.4) (2026-08-19)


### Documentation

* condense scope sections and move them below the usage material ([#775](https://github.com/gotgenes/pi-packages/issues/775)) ([99f5829](https://github.com/gotgenes/pi-packages/commit/99f58298962baac5bdfe5d3cc02dca0ca9b32395))
* **pi-permission-model-judge:** document scope and non-goals ([#775](https://github.com/gotgenes/pi-packages/issues/775)) ([0407747](https://github.com/gotgenes/pi-packages/commit/04077479b7a062c3a2fd4d913fbe00a1f45c65b1))
* route model-assisted judging to the seam, not to one link ([#775](https://github.com/gotgenes/pi-packages/issues/775)) ([3f30984](https://github.com/gotgenes/pi-packages/commit/3f30984b53eb0a14217cf70ecb05ac1daab48abb))

## [1.1.3](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v1.1.2...pi-permission-model-judge-v1.1.3) (2026-08-17)


### Bug Fixes

* **pi-permission-model-judge:** resolve the global config scope via getAgentDir ([079e9a6](https://github.com/gotgenes/pi-packages/commit/079e9a6efbcfe36dec2c5dce3ed82e40b4e59499)), closes [#732](https://github.com/gotgenes/pi-packages/issues/732)

## [1.1.2](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v1.1.1...pi-permission-model-judge-v1.1.2) (2026-07-22)


### Bug Fixes

* **pi-permission-model-judge:** review typo paths embedded in bash commands ([#630](https://github.com/gotgenes/pi-packages/issues/630)) ([782c83d](https://github.com/gotgenes/pi-packages/commit/782c83d36d5d279c4932be315b9e78aae43ccb26))


### Documentation

* **pi-permission-model-judge:** note bash-command paths are reviewed ([58a82e8](https://github.com/gotgenes/pi-packages/commit/58a82e8ca7a0df5552b767099004afc83e53be55))

## [1.1.1](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v1.1.0...pi-permission-model-judge-v1.1.1) (2026-07-22)


### Bug Fixes

* **pi-permission-model-judge:** force a structured verdict tool call in the model review ([5a89bba](https://github.com/gotgenes/pi-packages/commit/5a89bba94b6493790a664e87cad98514253927fe)), closes [#628](https://github.com/gotgenes/pi-packages/issues/628)


### Documentation

* **pi-permission-model-judge:** describe the forced verdict tool call ([1a2b940](https://github.com/gotgenes/pi-packages/commit/1a2b9404ad06b083f96b455df0a66e934b3f5eab))

## [1.1.0](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v1.0.2...pi-permission-model-judge-v1.1.0) (2026-07-21)


### Features

* **pi-permission-model-judge:** distinguish model-call defer reasons in reviewPath ([9098f46](https://github.com/gotgenes/pi-packages/commit/9098f465d64dfee3994132bd87a71ad40152b259))
* **pi-permission-model-judge:** record the decision trail to the permission review log ([e3964ae](https://github.com/gotgenes/pi-packages/commit/e3964ae6ca443d043db4e735ad69df90bac11c0d))
* **pi-permission-model-judge:** return the matched typo pattern ([4db29fb](https://github.com/gotgenes/pi-packages/commit/4db29fbf098c8d3c853539b408316ee2a8fffe54))


### Documentation

* **pi-permission-model-judge:** document the decision trail ([335a7b5](https://github.com/gotgenes/pi-packages/commit/335a7b5b0f40650760d8597f511f32dc2116bf81))

## [1.0.2](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v1.0.1...pi-permission-model-judge-v1.0.2) (2026-07-21)


### Bug Fixes

* **pi-permission-model-judge:** forward resolved auth into the review model call ([9836020](https://github.com/gotgenes/pi-packages/commit/98360207d19a91edcf8e166b59dd1a9262349277)), closes [#625](https://github.com/gotgenes/pi-packages/issues/625)
* **pi-permission-model-judge:** resolve model auth before the review call ([4c90603](https://github.com/gotgenes/pi-packages/commit/4c906031144e18c7f6b60eac5f8607e271f090f2)), closes [#625](https://github.com/gotgenes/pi-packages/issues/625)


### Documentation

* **pi-permission-model-judge:** feature the corrected dropped-prefix typo pattern ([13553d5](https://github.com/gotgenes/pi-packages/commit/13553d5c4ba8ba50a90688bd26e597a842f5f509)), closes [#625](https://github.com/gotgenes/pi-packages/issues/625)

## [1.0.1](https://github.com/gotgenes/pi-packages/compare/pi-permission-model-judge-v1.0.0...pi-permission-model-judge-v1.0.1) (2026-07-20)


### Documentation

* **pi-permission-model-judge:** feature the doubled-package typo pattern ([abcfa23](https://github.com/gotgenes/pi-packages/commit/abcfa23eac678b42b2e031b0bb1092db4b601c55))

## 1.0.0 (2026-07-20)


### Features

* **pi-permission-model-judge:** deny-first external_directory reviewer ([27d8c31](https://github.com/gotgenes/pi-packages/commit/27d8c317f4f11a233482fed004e35ad35654fe79))
* **pi-permission-model-judge:** model confirmation of typo paths ([2439faa](https://github.com/gotgenes/pi-packages/commit/2439faacd3950b10bb01940aa0c82dd8999138bb))
* **pi-permission-model-judge:** register the model-judge link on permissions:ready ([4ce1ead](https://github.com/gotgenes/pi-packages/commit/4ce1ead9fe7c47ce066cf7a7e48d86729cd53eee))
* **pi-permission-model-judge:** ship generated config JSON schema and example ([0158258](https://github.com/gotgenes/pi-packages/commit/0158258e39b60eda0b99ed8dfa3f255a5368eaf4))
* **pi-permission-model-judge:** typo-pattern compilation and matching ([a4e6639](https://github.com/gotgenes/pi-packages/commit/a4e6639f2fee9db323bfc0ddd6183cc0b5685e2b))
* **pi-permission-model-judge:** zod config schema and layered loader ([d9cbc7a](https://github.com/gotgenes/pi-packages/commit/d9cbc7a952db59a4fa89b375648c98a0536803b8))


### Documentation

* **pi-permission-model-judge:** package README and configuration reference ([25e4ff9](https://github.com/gotgenes/pi-packages/commit/25e4ff949ffc85c5246da44528efbe2acbd5744c))
