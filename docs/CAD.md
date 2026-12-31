# CAD: Onshape (and other CAD) in and out of OPRocket

OPRocket can write a rocket design as CAD files, and build a design from a CAD model. Onshape is the reference case, but the
files are plain STEP / STL / DXF / SVG / CSV, so Fusion, SolidWorks, FreeCAD, Inventor, slicers and laser-cutting software work too.

* **Export** (File ▸ *Export to CAD…*, the download button in the top bar, or the `oprocket_export_cad` MCP tool): one named solid per
  component, in millimetres, ready to be opened in CAD.
* **Import** (File ▸ *Import from CAD…*, the start screen, or `oprocket_import_cad`): a STEP file in which **you named the parts by the rules below**
  becomes a new OpenRocket design. A dialog first shows how every part was recognised, so nothing is created blind.

Everything is done by the shared library `packages/cad` (`@oprocket/cad`), which the app and the MCP server both use.
No network and no CAD software is needed to run it.

## The 5-minute workflow

1. **Model each rocket component as its own part** in an Onshape Part Studio (a nose cone, each body tube, each fin, each ring ...).
   Keep the rocket **coaxial**: every body part shares one axis. Any axis works (see [Axis](#axis-and-origin)); Z-up with the nose
   pointing up or down is the usual choice.
2. **Rename the parts** (Parts list ▸ right-click a part ▸ *Rename part*) as `PREFIX_Label`, for example
   `NC_Nose cone`, `BT_Airframe`, `FIN_Main[count=3]`, `CR_Aft ring`, `MASS_Payload[mass=250g]`. The [table below](#naming-rules) lists every prefix.
3. **Export STEP** from Onshape (see [STEP export settings](#step-export-settings-in-onshape)). Part Studio or Assembly, millimetres or inches: either is fine.
4. In OPRocket choose **File ▸ Import from CAD…** and pick the file. The dialog lists every part with
   *Recognised / Not recognised / Ignored / Problem*, what it becomes (type, diameter, length, wall, position) and why anything was left out.
   Fix names in Onshape and import again, or choose a component type for a part right in the table.
5. Click **Create design**. The design opens (unsaved) in OPRocket: assign a motor, check stability, simulate.
6. To go the other way, **File ▸ Export to CAD…**, choose *STEP*, and in Onshape use *Create ▸ Import* on the file. The part names carry the same
   convention, so the file can come back into OPRocket later.

## Naming rules

A part name is `PREFIX_Label` with optional `[key=value, key=value]` hints at the very end. The prefix chooses the OpenRocket component, the
label becomes its name, hints override what is measured. Prefixes are case-insensitive; after the prefix you may use `_`, `-`, `.`, `:` or a space
(`BT Airframe`, `bt-airframe`). Long aliases need `_` or `-` (`nose-cone`, `BODYTUBE_Main`). Numbering added by CAD (`Airframe <2>`, `Airframe:2`) is ignored.

| Prefix | OpenRocket component | Also accepted | Meaning |
|---|---|---|---|
| `NC_` | NoseCone | `NOSE_`, `NOSECONE_` | Nose cone (shape recognised from the profile; an aft shoulder is read from the geometry) |
| `BT_` | BodyTube | `BODY_`, `BODYTUBE_` | Body tube (outer diameter, wall thickness from the bore) |
| `TR_` | Transition | `TRANSITION_` | Transition / reducer / boat tail (shape recognised from the profile) |
| `FIN_` | TrapezoidFinSet | `FINS_`, `FINSET_` | Fin (trapezoidal when the outline is a trapezoid, otherwise freeform); one part per fin, or one part with count=N |
| `TF_` | TubeFinSet | `TUBEFIN_` | Tube fin (a hollow tube beside the body; imported as a tube fin set when it touches the body) |
| `IT_` | InnerTube | `INNER_`, `INNERTUBE_`, `MMT_` | Inner tube / motor mount tube (add mount=1 to make it a motor mount) |
| `TC_` | TubeCoupler | `COUPLER_` | Tube coupler |
| `CR_` | CenteringRing | `RING_`, `CENTERINGRING_` | Centering ring |
| `BH_` | Bulkhead | `BULKHEAD_` | Bulkhead (a solid disc) |
| `EB_` | EngineBlock | `ENGINEBLOCK_` | Engine block |
| `LL_` | LaunchLug | `LUG_`, `LAUNCHLUG_` | Launch lug |
| `RB_` | RailButton | `RAILBUTTON_` | Rail button |
| `MASS_` | MassComponent | `WEIGHT_`, `MASSCOMPONENT_` | Mass component (cylinder of the part's measured size; use mass= for its weight) |
| `PC_` | Parachute | `CHUTE_`, `PARACHUTE_` | Parachute (packed volume) |
| `SC_` | ShockCord | `CORD_`, `SHOCKCORD_` | Shock cord (packed volume) |
| `IGNORE_` | (ignored) | `SKIP_`, `REF_`, `REFERENCE_` | Reference geometry (motor, sketch solids, hardware): deliberately not imported, and not warned about |

### Hints

Write hints in square brackets after the label: `FIN_Main[count=3,thickness=3mm]`. A length is millimetres unless you write a unit (`1.5in`, `2cm`);
a mass is grams unless you write one (`0.4oz`, `1.2kg`); an angle is degrees.

| Hint | Value | Used by | Meaning |
|---|---|---|---|
| `stage` | int | NC, BT, TR | Stage number the body part belongs to (1 = sustainer / top stage). Parts are stacked in the order of their position. |
| `count` | int | FIN | Number of identical fins around the body (a single FIN part is then copied; with several parts of the same name the count is the number of parts) |
| `n` | int | * | Instance number of a repeated part (written by the exporter; the lowest n defines the shape) |
| `rotation` | angle | FIN, LL, RB | Angle of the first fin / lug about the rocket axis, degrees from +Y towards +Z of the rocket frame (measured from the geometry if omitted) |
| `od` | length | NC, BT, TR, IT, TC, CR, BH, EB, LL, RB, MASS, PC, SC | Outer diameter (for TR: the aft diameter) - overrides the measured value |
| `fore_od` | length | TR | Fore outer diameter of a transition |
| `id` | length | BT, IT, TC, CR, EB, LL | Inner diameter (bore) - overrides the measured value |
| `thickness` | length | NC, BT, TR, IT, TC, CR, EB, LL, FIN | Wall thickness (fins: plate thickness) - overrides the measured value |
| `length` | length | * | Length along the rocket axis - overrides the measured value |
| `x` | length | * | Position of the front of the part, measured from the nose tip - overrides the measured position |
| `shape` | enum | NC, TR, FIN | NC/TR: conical, ogive, ellipsoid, power, parabolic or haack (skips shape recognition). FIN: trapezoid, freeform or elliptical. |
| `param` | number | NC, TR | Shape parameter of ogive / power / parabolic / haack shapes |
| `filled` | bool | NC, BT, TR | Solid (no wall): 1 / 0 |
| `mount` | bool | IT, BT | Motor mount: 1 / 0 |
| `parent` | text | * | Name (the label, or PREFIX_Label) of the part this one sits in or on - overrides the automatic choice |
| `material` | text | * | OpenRocket material name, e.g. Fiberglass, Kraft phenolic, Balsa |
| `mass` | mass | * | Mass of the part (grams unless a unit is written); overrides the mass OpenRocket computes |
| `color` | text | * | Colour as #rrggbb |

(The same rules are shown in the import dialog under *How to name parts in your CAD model*, and returned by the MCP tool `oprocket_cad_naming_rules`
and the resource `oprocket://cad-rules`.)

### What is measured from the geometry

You do not type dimensions: the importer reads them from the solid.

| Part | Measured |
|---|---|
| `BT_` `IT_` `TC_` `CR_` `EB_` `LL_` | outer diameter, bore (wall thickness), length, position. A tube without a bore is imported as solid. |
| `BH_` | diameter, thickness (always solid) |
| `NC_` `TR_` | length, fore / aft diameter, wall thickness, **shape** (conical, ogive, ellipsoid, power series, parabolic, Haack; the profile is fitted to OpenRocket's own formulas and the closest one is chosen, with its parameter), shoulders (coaxial cylinders at the ends) and whether a shoulder is capped. Transitions can be clipped. |
| `FIN_` | the planform in the plane through the axis: root chord, tip chord, span, sweep (trapezoid), or the exact outline (freeform), plate thickness, the angle around the body, and a tab if the outline continues into the body. The root is the outer radius of the body tube the fin stands on. |
| `RB_` | outer / inner diameter, height, base and flange, angle |
| `MASS_` `PC_` `SC_` | a cylinder of the bounding size (diameter × length) |

Fins that share a name (and a position) are the fins of one set; `count=N` on a single part copies it around the body. A fin outline that is not a
trapezoid becomes a freeform fin set; an elliptical fin is therefore a freeform fin.

The *position* of every non-body part is its distance from the front of the part it sits in (the importer picks the innermost part that contains it; `parent=` overrides).
Body parts (`NC_ BT_ TR_`) are stacked end to end by OpenRocket; if your model has a gap or an overlap between them, the dialog says so.

## Units, axis and origin

* **Files written by OPRocket are in millimetres.** The nose tip is at the origin, and the rocket lies along **+X** (the nose tip at x = 0, the tail at x = length).
  Fins stand out in the plane containing the axis: a fin at angle θ points along (0, cos θ, sin θ), θ counted from +Y towards +Z (the same rotation as OpenRocket's `angleOffset`).
* **Axis option.** Choose the direction in the CAD file that points from the nose tip towards the tail: `+X -X +Y -Y +Z -Z`. For a Z-up CAD (Onshape's default Top plane)
  with the rocket standing nose-up, choose **−Z** (nose tip at the origin, the body hangs below it); for nose-down choose **+Z**. The reference direction of `rotation` follows the axis:

  | nose → tail | rocket +Y points to | rocket +Z points to |
  |---|---|---|
  | +X | +Y | +Z |
  | −X | +Y | −Z |
  | +Y | +Z | +X |
  | −Y | +Z | −X |
  | +Z | +X | +Y |
  | −Z | +X | −Y |

* **Axis and origin on import are detected.** The axis is found from the axes of the cylinders, cones and revolved surfaces of all parts (the vote must be clear),
  and the nose side from the position of the `NC_` part relative to the other parts (without an `NC_` part the nose is assumed at the lower coordinate, and the dialog says so). The front of the first body part becomes x = 0, wherever your model sits
  (`origin: file` keeps the file's own coordinates). The dialog shows what it decided and lets you override it. An axis that is not parallel to a coordinate axis is not supported.
* **Units on import** are read from the STEP file (millimetre, centimetre, metre, inch, foot, ...). If a file states none, millimetres are assumed and the dialog says so. Override with *Units*.

## STEP export settings in Onshape

In the Part Studio (or Assembly) tab: right-click the tab name ▸ **Export…** (older versions: the tab's context menu). Then:

* **Format: STEP.** Version **AP214** (the default) is what OPRocket writes and tests with; AP203 and AP242 are read the same way (the reader does not depend on the schema name).
* **Units:** millimetres or inches, whichever you like; the unit is stored in the file and read back.
* Export **all parts** (or the selection) as **solids**. Do not export only sketches or surfaces.
* A Part Studio export gives one product per part named exactly like the part. An Assembly export gives one product per instance (Onshape adds `<1>`, `<2>` to the names; these are understood) and the placements are applied.
  For an assembly, *do not* tick options that merge everything into one part.

(Menu labels differ slightly between Onshape releases; the settings that matter are STEP, solid bodies, and keeping the part names.)

**Modelling tips**

* Nose cone: revolve a profile sketch about the axis, *then shell* or draw the wall in the sketch. A solid nose cone is imported with `filled`; give `NC_Nose[thickness=2mm]` to override.
  A shoulder is a short cylinder at the aft end of the same part.
* Tubes: extrude a ring (outer diameter, bore) or use *Shell*. Centering rings and bulkheads: extrude a washer or disc.
* Fins: sketch the planform on a plane that contains the rocket axis, extrude with *Symmetric* thickness, and put the root edge on the tube's outer surface (a tab may reach into the body).
  Pattern the fin around the axis with a *Circular pattern* of parts, or model one and write `[count=3]`.
* The mass of a part is not read from Onshape's material. Use `mass=` in the name when the weight matters; otherwise OpenRocket computes it from its own materials (`material=Fiberglass`).

## Importing into OPRocket

*File ▸ Import from CAD…* (or the *Import from CAD…* button on the start screen). The dialog shows:

* the file facts: format, unit, detected axis, how many parts will be imported, how many were not recognised;
* options: design name, *Nose to tail* axis (default: detect), *Units*, and what to do with **parts without a prefix**: *Leave out* (they stay listed), *Import as mass components*, or *Guess the type from the shape*;
* one row per part: **status**, the **name** in the file, what it **becomes** with the measured values and any notes (a gap between body parts, a part that starts before its host, a hint that could not be read), and a **component type** menu to override it;
* the naming rules, in a collapsible section.

Nothing is created until you press **Create design**. The new design is open and unsaved; save it with *Save as…* to get an `.ork`.
If the current design has unsaved changes, you are asked first. Warnings (for instance a `material` that is not in OpenRocket's list) are shown after creation.

Unnamed or unmatched parts are never silently dropped: each is listed with the reason and a suggestion (*"Rename it BH_Part 9 or pick a type"*).
Parts that cannot be measured (for example a fin whose outline never touches a body tube) show *Problem* with the reason.

### Parts table instead of STEP

If you cannot export STEP, a table works: CSV or JSON with a `name` column using the same prefixes, and the dimensions as columns. Column titles may carry a unit, `Length (in)`, `mass_g`.

| column | alias examples | used by |
|---|---|---|
| `name` | part, part name, part number | all |
| `x` | position, front, x position | position of the front, measured from the nose tip |
| `length` | len | all |
| `od` / `fore_od` / `id` / `thickness` | outer diameter, diameter, bore, wall | tubes, rings, cones |
| `root_chord` `tip_chord` `span` `sweep` | root, tip, height, sweep length | fins |
| `count`, `rotation` | qty, angle | fins, lugs |
| `shape`, `param`, `material`, `mass`, `stage`, `parent`, `color`, `mount` | | as the hints of the same name |

Bare numbers are millimetres (choose another unit in the dialog), masses grams. A table has no geometry, so a fin needs its columns and shapes come from `shape=`.
OPRocket writes such a table itself: *Export to CAD ▸ CSV*.

## Sending a design to CAD

*File ▸ Export to CAD…* offers:

| Format | Contents | Use |
|---|---|---|
| **STEP** (AP214) | one named solid per component, assembly structure with identity placements | Onshape, Fusion, SolidWorks, FreeCAD ... **recommended** |
| STL, one file | every part as one named solid in an ASCII STL | viewers, slicers |
| STL, one file per part | a folder of binary STL files | printing parts separately |
| DXF / SVG | fin, centering ring, bulkhead and engine block profiles laid out flat, millimetres | laser cutting, a CAD sketch |
| CSV | a parts table: name, type, position, dimensions, mass | spreadsheets, re-import |

What the STEP file contains: **hollow** body tubes with their wall thickness, inner tubes and couplers, **true nose cone and transition profiles** (a curved profile
for ogive, ellipsoid, power, parabolic and Haack shapes; clipped transitions; shoulders, capped or open), fins as the extruded planform with thickness (plus tab), centering rings, bulkheads,
engine blocks, launch lugs, rail buttons (base, neck, flange), and optionally parachutes, shock cords and mass components as simple cylinders of their packed size.
Clustered and patterned components are written once per instance (names get `[n=1]`, `[n=2]` ...). Colours and a material / mass override are stored with each part.
Options: *Nose to tail* axis, smooth or faceted nose cone surfaces, include or leave out the internal items.

In Onshape: **Create ▸ Import** (the `+` at the bottom of the document), choose the STEP file; each part arrives as a part with its name. Open the result in a Part Studio, or into an
Assembly. For DXF: in a sketch use *Insert DXF/DWG*.

The names written by OPRocket are exactly the naming rules above (`NC_Nose cone`, `FIN_Trapezoidal fin set[count=3,n=1]`, `BT_Body tube[stage=1]`), so a model that comes back from CAD after edits is
recognised again. Brackets in a component's name are written as parentheses.

## MCP tools

For agents (see `mcp/README.md`): `oprocket_cad_naming_rules`, `oprocket_export_cad` (format, axis, path), and `oprocket_import_cad` (`preview_only` first, then create; `type_overrides` to choose types).
File access follows the MCP server's usual rules (`OPROCKET_MCP_ROOTS`, no `..`, no overwriting without `overwrite=true`, nothing written into the bundled examples).

## How well it round-trips

Every example design in `examples/` is exported to STEP, imported and rebuilt in the engine by the test-suite (`packages/cad/test`). For designs made of on-axis parts
(twelve of the seventeen examples) **every component comes back with the same type, name, position (0.1 mm) and dimensions (0.02 mm or 0.01 %)**, including nose cone shapes and parameters, shoulders,
fin sweep / chords / tabs, rings and rails. The remaining five (pods, strap-on boosters, motor clusters, a pattern of lugs) come back with what is reconstructable and an explanation for the rest.

## Limitations

* **Pods and strap-on boosters** (parallel stages) are exported, but on import parts whose axis lies beside the rocket axis are reported ("pods and strap-on boosters are not reconstructed") and skipped, together with the fins and tubes inside them. Add them in OPRocket.
* **Patterns and clusters:** instances are separate parts in CAD. On import each becomes its own component (for example three motor tubes of a cluster become three inner tubes at their radial positions; a pair of rail buttons becomes two buttons), not an instance count.
* **Non-round parts** (square tubes, oval cross sections) are imported as round tubes of the larger size, with a warning; **fins** are plates (square cross section); airfoil or rounded edges and fillets are not modelled, and are ignored on import.
  Elliptical fin sets are exported as their true outline and come back as freeform fin sets.
* **Zero-thickness parts** (a tube coupler with wall 0) have no solid and are listed as skipped on export.
* Smooth nose cones are a cubic B-spline through 48 stations of OpenRocket's profile (deviation ≤ 0.05 mm on a 60 mm × 180 mm cone; use *faceted* for straight facets). On import the fitted shape must match one of OpenRocket's six shapes within tolerance; otherwise the closest is chosen, and the dialog warns when the deviation exceeds 0.2 mm.
* **Materials** are not read from CAD. The `material` hint (and the `OPRocket` description of a STEP written by OPRocket) must be one of the materials the engine offers for that component (about thirty bulk materials: Aluminum, Balsa, Fiberglass, Kraft phenolic, Cardboard ...). A case-insensitive or prefix match is accepted; anything else keeps the default and is reported once. (Materials of the example designs such as "Paper, spiral kraft glassine" are not in that list.)
* Motors, flight configurations, simulations and parachute settings are not part of CAD files; assign them in OPRocket.
* Mass components, parachutes and shock cords become cylinders: their true shape is not modelled.
* Large assemblies with thousands of faces (hardware, fasteners) slow the analysis down; give them `IGNORE_` names or export only the airframe. The importer reads files up to 300 MB.
* Not verified against Onshape itself (see below): STEP files from CAD systems differ in structure, and some (for example nose cones modelled as a toroidal surface of an arc profile) are handled through their edges rather than a dedicated fit.

## How the STEP files were checked

Onshape was not available to the test-suite. The files are validated three ways: (1) a structural check in the tests (every closed shell: each edge is used by exactly two faces in opposite directions, all faces and loops are present);
(2) the STEP is read back by our own parser and re-measured (the round trips above); (3) manually, all seventeen example exports were opened with the OpenCASCADE kernel
(PrusaSlicer's STEP loader), tessellated and exported to STL: they load without repair, the bounding boxes are identical and the volumes agree with our own mesh volume to better than 0.2 % (the difference is the tessellation of curved surfaces).
OpenCASCADE is the kernel behind FreeCAD and many CAD viewers; Onshape uses Parasolid, which is stricter about some things, so please report any file it refuses.

## Developers

* Library: `packages/cad` (ES modules, no Node APIs: runs in the Electron renderer and in Node). `exportCad(tree, options)`, `analyzeCad(input, options)`, `buildDesign(plan, call)`, `NAMING`. Types in `index.d.ts`.
* Tests: `cd packages/cad && npm test` (needs the built engine jar for the round trips); `cd mcp && npm test`; `cd app && npm run typecheck && npx electron-vite build && npx playwright test e2e/cad.spec.ts`.
* The "as if from Onshape" fixture is `packages/cad/test/fixtures/onshape-style.step` (regenerate with `node test/fixtures/make-onshape-fixture.mjs`).
