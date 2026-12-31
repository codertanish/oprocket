# OPRocket MCP server

An [MCP](https://modelcontextprotocol.io) server that lets AI agents **design, edit and simulate model rockets** with
**OpenRocket's own simulation core** (release 24.12, unmodified, running as a Java sidecar - see `../engine`).
The server never re-implements physics: every number (CG/CP, stability, apogee, trajectories) comes from the engine.

* 27 tools (`oprocket_*`), each with a precise description, a documented input schema, safety annotations
  (`readOnlyHint` / `destructiveHint` / `idempotentHint`) and **both** human-readable markdown **and** `structuredContent`.
* Resources (`oprocket://guide`, `oprocket://examples/{name}`, `oprocket://rocket/{id}`) and prompts
  (`design_rocket_for_altitude`, `check_stability`, `wind_sensitivity_study`).
* Unit-friendly: bare numbers are **SI** (m, kg, rad, s, m/s); strings with units work everywhere
  (`"25 mm"`, `"1.5 in"`, `"30 g"`, `"2 oz"`, `"45 deg"`, `"10 mph"`, `"100 ft"`, `"5 ft 3 in"`, `"20 C"` ...).
  Results are reported in SI **and** a friendly unit (`25 mm (0.9843 in)`).
* Errors are written for agents: they say what is wrong and what to call next. A bad call never crashes the server or
  leaves a component half-edited (all edits are validated first; failed adds are rolled back).
* One long-lived engine process, started lazily on the first tool call, shut down cleanly on exit; all engine access is serialised.
* Transports: **stdio** (default) and **Streamable HTTP** on localhost (`--http`).

Built on the TypeScript MCP SDK v2 (`@modelcontextprotocol/server`), zod 4, Node >= 20.3.

## Install / build

```bash
cd mcp
npm install
npm run build        # -> dist/index.js  (bin: oprocket-mcp)
npm test             # build + unit tests + end-to-end tests against the REAL engine
```

Requirements: Node 20+, Java 17+ on `PATH` (or `OPROCKET_JAVA`), and the engine jar `engine/build/libs/oprocket-engine.jar`
(built by `scripts/build-engine`). The dependency `@oprocket/engine-client` is `file:../packages/engine-client`, so run
the server from inside the repo checkout (or point `OPROCKET_ENGINE_JAR` at the jar).

### Run

```bash
node dist/index.js                          # stdio MCP server (what hosts launch)
node dist/index.js --http --port 3333       # Streamable HTTP at http://127.0.0.1:3333/mcp (localhost only)
node scripts/demo.mjs                       # drive the server like an agent and print a transcript
npx @modelcontextprotocol/inspector node dist/index.js   # interactive inspector
```

Environment variables: `OPROCKET_ENGINE_JAR` (jar path), `OPROCKET_JAVA` (java executable), `OPROCKET_EXAMPLES_DIR`
(folder of example `.ork` files; default `<repo>/examples`), `OPROCKET_CALL_TIMEOUT_MS` (simulation call timeout, default 300000),
`OPROCKET_FAST_TIMEOUT_MS` (all other calls, default 45000), `OPROCKET_DEBUG=1` (forward engine stderr to our stderr).
stdout is reserved for the MCP protocol; everything we log goes to stderr.

## Connect an agent

### Claude Desktop - `claude_desktop_config.json`

(Windows: `%APPDATA%\Claude\claude_desktop_config.json`, macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "oprocket": {
      "command": "node",
      "args": ["C:\\path\\to\\oprocket\\mcp\\dist\\index.js"],
      "env": {
        "OPROCKET_ENGINE_JAR": "C:\\path\\to\\oprocket\\engine\\build\\libs\\oprocket-engine.jar"
      }
    }
  }
}
```

`env` is optional when the repo layout is intact. Restart Claude Desktop afterwards.

### Claude Code

```bash
# stdio (project-local scope by default; add --scope user to use it everywhere)
claude mcp add oprocket -- node /path/to/oprocket/mcp/dist/index.js

# with explicit engine jar / java
claude mcp add oprocket -e OPROCKET_ENGINE_JAR=/path/to/oprocket/engine/build/libs/oprocket-engine.jar -- node /path/to/oprocket/mcp/dist/index.js

# or over HTTP (start `node dist/index.js --http` first)
claude mcp add --transport http oprocket http://127.0.0.1:3333/mcp
```

Any other MCP host works the same way: command `node`, args `[".../mcp/dist/index.js"]`.

## Tools

| area | tool | purpose |
|---|---|---|
| project | `oprocket_new_rocket` | new empty design -> `rocket_id` |
| | `oprocket_open_rocket` | open `.ork`/`.rkt` (path, or the bare name of a bundled example); returns summary + tree |
| | `oprocket_save_rocket` | save `.ork` (never overwrites without `overwrite=true`; bundled examples are protected) |
| | `oprocket_close_rocket`, `oprocket_list_open_rockets` | lifecycle |
| | `oprocket_list_examples` | the bundled example designs (`OPROCKET_EXAMPLES_DIR`) |
| design | `oprocket_get_rocket` | compact component tree (id, type, name, x from nose tip, key dims, mass) + length, mass, CG, CP, stability in calibers with a verdict; `detail_component_id` adds all properties of one component |
| | `oprocket_list_component_types` | addable types and the parent types each may go in |
| | `oprocket_add_component` | add (+ set properties in one call, incl. `material` and parachute `deployEvent`/`deployAltitude`/`deployDelay`; smart default parent; atomic) |
| | `oprocket_edit_component` | set properties, before->after report, stability delta |
| | `oprocket_remove_component`, `oprocket_move_component` | structure edits |
| | `oprocket_get_component_properties` | every property with value (SI + friendly), kind, enum options, editability |
| analysis | `oprocket_stability` | CG/CP/margin at chosen Mach & AOA, per-component CP contribution, plain-language verdict (<1 unstable, 1-2 ok, >2 overstable) |
| | `oprocket_find_motors` | search the thrust-curve database by text / manufacturer / diameter / impulse class / impulse range |
| | `oprocket_get_motor` | motor details + down-sampled thrust curve |
| | `oprocket_assign_motor`, `oprocket_clear_motor` | motors per flight configuration (fit warnings; `delay: "plugged"` for no ejection charge; a fresh rocket already has one flight configuration) |
| | `oprocket_set_motor_ignition` | when a motor ignites (AUTOMATIC / LAUNCH / EJECTION_CHARGE / BURNOUT / NEVER + delay); `oprocket_assign_motor` also takes `ignition_event`/`ignition_delay` |
| | `oprocket_list_flight_configs` | motor loadouts incl. ignition and the stage-separation event of every stage |
| design features | `oprocket_list_presets`, `oprocket_apply_preset`, `oprocket_clear_preset` | manufacturer catalogue parts (Estes BT-60, ...) for body tubes, nose cones, transitions, lugs, parachutes, ... |
| | `oprocket_get_fin_points`, `oprocket_convert_fin_to_freeform`, `oprocket_set_fin_points` | freeform fin outlines |
| | `oprocket_set_stage_separation` | when a stage / booster separates (UPPER_IGNITION, BURNOUT, EJECTION, ... + delay) per flight configuration |

Repeated parts, clusters and comments need no extra tool: `oprocket_edit_component` with `instanceCount` (lugs, rail buttons, rings, pods, boosters), `cluster` (e.g. `"3-ring"`) and `comment`.
| CAD | `oprocket_export_cad` | STEP (one named solid per component, mm), STL, per-part STL, DXF/SVG flat profiles or CSV parts table; `axis` = nose-to-tail direction (`-Z` for nose-up in Z-up CAD); never overwrites without `overwrite=true`, refuses `..` segments, the examples folder and paths outside `OPROCKET_MCP_ROOTS` |
| | `oprocket_import_cad` | new rocket from a STEP file or parts table (CSV/JSON); parts are matched by NAME (`NC_` `BT_` `FIN_`... + `[key=value]` hints) and measured from the geometry; `preview_only` lists how each part is recognised, `type_overrides` / `unmatched` handle the rest |
| | `oprocket_cad_naming_rules` | the naming convention, units and axis (also resource `oprocket://cad-rules`); see [docs/CAD.md](../docs/CAD.md) |
| simulation | `oprocket_list_simulations`, `oprocket_create_simulation`, `oprocket_delete_simulation` | manage simulations |
| | `oprocket_set_simulation_options` | wind, launch rod, atmosphere, time step, `randomSeed`, ... (units accepted) |
| | `oprocket_run_simulation` | `random_seed` for reproducible wind; headline results, flight events, warnings, **down-sampled trajectory table** (default 25 rows, selectable variables, event rows labelled) |
| | `oprocket_get_simulation_results` | the same for already-run simulations |
| | `oprocket_export_csv` | full time series to CSV |
| | `oprocket_sweep` | (`random_seed` supported) one parameter (simulation option or component property) over a list/range -> table of apogee / max velocity / stability. Options are swept on a temporary copy of the simulation; component values are restored and verified afterwards |

Ids: `rocket_id` is `doc-N`; components accept the full UUID, its first 8 characters (as printed in the tree) or a unique name;
simulations accept `sim-xxxxxxxx`, their exact name ("Simulation 1") or 1-based position ("1").

Convenience: OpenRocket stores *radii*; any `<x>Diameter` property name is accepted for a `<x>Radius` property (value halved).
Property names are matched case/underscore-insensitively and typos get "did you mean" suggestions.

## Example agent session (real output, condensed)

Produced by `node scripts/demo.mjs` against the real engine (numbers are from the earlier run; re-run it for current output).

```text
>>> oprocket_open_rocket({"path":"A simple model rocket"})
Opened "A simple model rocket" ... as doc-1 (5 simulation(s) stored in the file)
**A simple model rocket**: length 425.4 mm (16.75 in), max Ø 25 mm (0.9843 in), 1 stage(s)
Mass: launch 71.26 g (2.514 oz) (with motors), burnout 60.46 g (2.133 oz), structure 48.16 g (1.699 oz)
CG (from nose tip): 259.8 mm launch / 239.6 mm burnout. CP: 319.8 mm.
Stability (Mach 0.3, AOA 0): OVERSTABLE: 2.4 calibers (> 2). Stable, but expect strong weathercocking ...
Flight config: [C6-5] - motors: C6 (delay 5 s) in "Inner Tube"

>>> oprocket_run_simulation({"rocket_id":"doc-1","simulation_id":"Simulation 1","options":{"randomSeed":1},"max_rows":8,"variables":["altitude","vertical_velocity"]})
Headline results:
- Apogee: 50.65 m (166.2 ft) at t=3.457 s
- Max velocity: 29.26 m/s (65.45 mph) (Mach 0.0864); max acceleration 143.6 m/s² (14.6 g)
- Velocity leaving the launch rod: 15.36 m/s (34.37 mph)
- Ground hit velocity: 4.665 m/s (10.44 mph); total flight time 15.9 s
Flight events: Motor ignition t=0 | Lift-off 0.1053 | Launch rod clearance 0.247 | Motor burnout 0.73 | Apogee 3.507 | Recovery device deployment 3.731 | Ground hit 15.9
| time (s) | altitude (m) | vertical_velocity (m/s) | event |
| 0        | 0            | 0                       | Motor ignition |
| 0.247    | 1.0169       | 15.365                  | Launch rod clearance |
| 0.73     | 12.651       | 28.969                  | Motor burnout |
| 3.5067   | 50.647       | -0.38147                | Apogee |
| 3.73     | 50.321       | -2.526                  | Ejection charge + Recovery device deployment |
...

>>> oprocket_edit_component({"rocket_id":"doc-1","component_id":"Trapezoidal fin set","properties":{"height":"20 mm"}})
- height: 30 mm (1.181 in) -> 20 mm (0.7874 in)  (20 mm -> 0.02 (SI))
Stability: 2.40 -> 0.94 cal (CP 319.8 mm -> 279.5 mm, CG 259.8 mm -> 256 mm).
Verdict: UNSTABLE (< 1 caliber)

>>> oprocket_edit_component({... "properties":{"hieght":"30 mm"}})   [isError]
Unknown property 'hieght' on TrapezoidFinSet "Trapezoidal fin set". Did you mean: height? Editable properties: ... (Nothing was changed.)

>>> oprocket_edit_component({... "properties":{"height":"30 mm"}})
Stability: 0.94 -> 2.40 cal ...   Verdict: OVERSTABLE (> 2 calibers)

>>> oprocket_sweep({"rocket_id":"doc-1","simulation_id":"Simulation 4","parameter":"windSpeedAverage","values":[0,"5 mph","10 mph","20 mph"]})
| windSpeedAverage  | apogee (m) | max vel (m/s) | t apogee (s) | ground hit (m/s) | stability (cal) |
| 0 m/s (0 mph)     | 319.14     | 95.428        | 7.3178       | 4.1375           | 2.3983 |
| 2.235 m/s (5 mph) | 316.2      | 95.256        | 7.2696       | 4.7026           | 2.3983 |
| 4.47 m/s (10 mph) | 308.82     | 94.799        | 7.2007       | 6.0912           | 2.3983 |
| 8.941 m/s (20 mph)| 289.41     | 93.31         | 7.0926       | 9.8517           | 2.3983 |
Options were swept on a temporary simulation copy; your simulation is unchanged.

>>> oprocket_find_motors({"diameter":"18 mm","impulse_class":"C","manufacturer":"Estes","limit":3})
| designation | mfr   | Ø mm | len mm | impulse Ns (class) | avg N  | burn s | delays s | digest |
| C5          | Estes | 18   | 70     | 8 (C)              | 3.9266 | 1.984  | 3        | 73a9ed8bd883e2de7c1684f76fb54ab3 |
| C6          | Estes | 18   | 70     | 10 (C)             | 4.8124 | 1.83   | 0/3/5/7  | c8743ef3fa99e14a89885cbe0ead47b2 |
```

## Tests

`npm test` builds and runs vitest:

* `test/units.test.ts` - `parseQuantity` (mm/cm/in/ft/m, g/kg/oz/lb, deg/rad, mph/km/h/ft/s/kt, s/ms/min, K/C/F, Pa/mbar/psi/atm, compound `5 ft 3 in`, fractions, wrong-kind and garbage inputs), formatting, row selection, property validation, id resolution.
* `test/e2e.test.ts` - starts the **built server over stdio** and drives it with the official MCP SDK client against the **real engine**:
  opens the example, checks ~2.40 calibers, runs a seeded simulation (apogee ~50.7 m, deterministic), edits a fin span and sees stability change,
  adds/moves/removes components (with rollback), builds a rocket from scratch, finds + assigns a motor, flies it, saves/reopens,
  runs sweeps (option and component) and checks restoration, and exercises the error paths.
* `test/http.test.ts` - the same server over Streamable HTTP.
* `test/cad.test.ts` - the CAD tools: STEP/STL/DXF/SVG/CSV export, export -> import round trip through the engine, a hand-made "from Onshape" STEP, parts tables, path confinement and overwrite protection.

Set `OPROCKET_ENGINE_JAR` to test another engine build.

## Engine notes

Requires the engine build that includes the protocol fixes in `docs/PROTOCOL.md` (non-finite numbers as `null`, plugged delays,
atomic edits, `material` / `deployEvent` / `deployAltitude` / `deployDelay`, reproducible `randomSeed`). Run `npm test` with no
`OPROCKET_ENGINE_JAR` override to test against `engine/build/libs/oprocket-engine.jar`.
