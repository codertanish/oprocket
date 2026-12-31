# OPRocket desktop app

Electron + React + TypeScript UI. All physics comes from the OpenRocket 24.12 core running as the Java sidecar
(`../engine`, JSON-RPC over stdio, see `../docs/PROTOCOL.md`). The UI never computes flight physics.

    npm install
    npm run dev          # electron-vite dev server + Electron (needs ../engine/build/libs/oprocket-engine.jar)
    npm run build        # production bundles into out/
    npm run test:e2e     # Playwright-Electron smoke tests (open -> edit -> simulate -> save, structure editing)
    npm run runtime      # jlink a minimal Java runtime into build/runtime (../scripts/make-runtime.ps1 | .sh)
    npm run pack         # unpacked app in release/win-unpacked (engine jar + runtime + examples in resources/)
    npm run dist         # NSIS installer (release/OPRocket-Setup-<version>.exe), unsigned

`npm run pack`/`dist` need `build/runtime` (run `npm run runtime` first) and the engine jar.
