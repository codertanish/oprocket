The first run found 8 defects (listed with the test that pins each fix). The engine owner fixed them; every row below is now a PASSING regression test (Layer E, plus the original tests R1–R4, C6c, C8c, D6 and the Layer A warning-uniqueness rows, which were NOT loosened).

| # | defect (first run) | fix verified by |
|---|---|---|
| 1 | reads mutated stage numbers (`AxialStage.getRelativeToStage()` is `--stageNumber`): lost staging (675 → 554.5 m, 2 → 1 branch), corrupted saved files | E1 (4 staged examples: apogee/branches == reference after 5+ reads, saved `<stage number>` and `<separationconfiguration>` identical to the original, re-open+simulate == reference), R1–R4 |
| 2 | bare `Infinity`/`NaN` on the wire hung the client | E2 (14 queries × up to 500 motors, raw stdout tap: 0 unparsable lines; plugged delays are `null`; `call('engine.info')` as first call works), D6 |
| 3 | duplicated `warnings[]` | Layer A rows "warnings not duplicated" (42 rows, all pass) |
| 4 | `randomSeed` did not reproduce turbulent wind | E5 (4 examples, stored σ = 0.2 m/s wind: same seed twice → bit-identical series; seed 4242 and 4243 each equal the independent oracle `ref.SeededRunner` over every series sample; different seeds differ), C6a–d |
| 5 | non-atomic add/setProperties | E4, C8c (codes -32602; component count and every property unchanged; sim.setOptions unchanged) |
| 6 | NaN/∞ reported as 0 | E3 (NaN positions of reference == null positions of engine, 0 zero-placeholders), Layer A (reference NaN ⇔ engine null in every series), D3 |
| 7 | wind getters switched the wind model | E9 |
| 8 | null enums omitted / properties not writable | C9 (every property has a `value` key; enum current value is always among its options) and E8 (material), E7 (deployEvent/deployAltitude/deployDelay) |

**Semantics worth knowing (not defects, documented by tests):**
- Because equal values are skipped, `component.setProperties {outerRadius: <current automatic value>}` no longer pins an automatic dimension; a client that wants to freeze it must send `outerRadiusAutomatic:false` (E4 "explicit pin"). Layer C8 builds its kitchen-sink rocket that way. C9b is now strict: writing all current values back must flip nothing (9924 values, 0 flips).
- OpenRocket core itself (reproduced without the bridge by `ref.AutoProbe`): when the next body tube has an AUTOMATIC radius, `NoseCone.setAftRadiusAutomatic(true)` makes `getAftRadius()` return -1 and OVERWRITES the stored aft radius (`Transition.getAftRadius()` assigns `aftRadius = getAutoAftRadius()`); switching automatic off again leaves -1. So "revert of aftRadiusAutomatic" cannot restore 0.025 — clients must undo with a full snapshot.
- Same-component couplings (axialMethod ⇄ axialOffset, thickness ⇄ innerRadius, material → cD of a streamer with automatic CD, …) are listed in the C8 coupling table; no write ever changes a settable property of another component except through an automatic dimension.
