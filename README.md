
# OPRocket

A modern desktop model-rocketry design & simulation app. **The physics is OpenRocket's own** — the app wraps the unmodified
OpenRocket core (release-24.12) as a sidecar engine and puts a new UI and an MCP server in front of it.

<p align="center">
  <a href="demo/oprocket-demo.mp4" title="Watch the 2.5 minute demo">
    <img src="demo/poster.png" alt="OPRocket demo video: OpenRocket .ork files, 3D view, motors, simulation, parts list and the MCP server" width="860">
  </a>
  <br><sub>&#9654; <a href="demo/oprocket-demo.mp4">Watch the 2.5 minute demo</a>: <code>.ork</code> files, 3D view, motors, OpenRocket simulation and the MCP server (captions and music, no voice-over)</sub>
</p>

<p align="center">
  <a href="demo/oprocket-cad-visualizer-demo.mp4" title="Watch the CAD and Visualizer demo">
    <img src="demo/poster-cad-visualizer.png" alt="OPRocket Visualizer: a simulated flight replayed in 3D, with the attitude after parachute deployment marked as derived" width="860">
  </a>
  <br><sub>&#9654; <a href="demo/oprocket-cad-visualizer-demo.mp4">Watch the 2 minute CAD and Visualizer demo</a>: STEP export and import with Onshape part names, and the 3D flight visualizer (captions and music, no voice-over)</sub>
</p>

| dir | what |
|---|---|
| `vendor/openrocket` | OpenRocket source @ `release-24.12` (GPLv3), built by `scripts/build-engine` (git-ignored, re-fetch with the script) |
| `engine/` | Java sidecar: JSON-RPC bridge over the real OpenRocket core — see `docs/PROTOCOL.md` |
| `packages/engine-client` | Node client for the sidecar (shared by app, MCP server, tests) |
| `packages/cad` | CAD interchange (STEP / STL / DXF / SVG export, STEP / parts-table import) shared by app and MCP — see [docs/CAD.md](docs/CAD.md) |
| `app/` | Electron desktop app (new UI) |
| `mcp/` | MCP server so AI agents can design/simulate rockets |
| `verification/` | accuracy test-suite against OpenRocket reference results |
| `examples/` | OpenRocket's example designs (`.ork`) |

## Quick start
```bash
scripts/build-engine.sh                 # fetch + build OpenRocket 24.12 core and the engine jar (needs a JDK 17+)
cd app && npm install && npm run dev    # desktop app (development)
cd app && npm run runtime && npm run dist   # standalone Windows installer with a bundled JRE (no Java needed)
cd mcp && npm install && npm run build  # MCP server -> see mcp/README.md for Claude Desktop / Claude Code config
cd verification && npm install && npm test  # accuracy suite -> verification/REPORT.md
```

## CAD (Onshape, Fusion, SolidWorks, FreeCAD ...)
*File ▸ Export to CAD…* writes the design as a STEP file with one named solid per component (hollow tubes, true nose cone profiles, fins with thickness, rings),
or as STL / DXF / SVG / CSV; *File ▸ Import from CAD…* builds a design from a STEP file (or a parts table) in which you named the parts `NC_…`, `BT_…`, `FIN_…[count=3]` and so on.
A dialog shows how every part was recognised before anything is created, and unnamed parts are listed, never dropped. The naming rules, the Onshape workflow step by step,
units, axes and limitations are in **[docs/CAD.md](docs/CAD.md)**. The MCP server has `oprocket_export_cad`, `oprocket_import_cad` and `oprocket_cad_naming_rules`.

## Visualizer
*Simulate ▸ Visualizer* replays any simulation in 3D from OpenRocket's own position, zenith, azimuth and roll data: play, pause, change speed, drag the timeline to any point, jump between flight events, and choose a follow, orbit, side or top camera, with a live readout at the playhead. OpenRocket stops computing orientation once a recovery device deploys, so from there OPRocket runs its own rigid-body model (attachment point read from your design, chute tension from OpenRocket's path, aerodynamic torque, damping) and marks everything it derives as derived. Details, conventions and limits: **[docs/VISUALIZER.md](docs/VISUALIZER.md)**.

## Download
Windows installer: see [Releases](../../releases). It is unsigned (SmartScreen will warn; compare the SHA-256 on the release page).

## Security
Design files are untrusted input, the desktop window is sandboxed, and the MCP server only listens on localhost unless you give it a token.
[SECURITY.md](SECURITY.md) lists the threat model and the test that covers each defence.

## Why the numbers are trustworthy
The engine jar contains OpenRocket's 927 core classes byte-for-byte (checked in `verification/`); the bridge only does I/O.
`verification/` compares the bridge against an independent harness that calls the OpenRocket core directly (bit-identical),
against flights stored by OpenRocket's own GUI in the example files (statistically, tolerances in `verification/REPORT.md`),
and against hand-computed Barrowman/kinematics/impulse checks.

License: GPL-3.0 (derived from OpenRocket). All simulation credit goes to OpenRocket.
