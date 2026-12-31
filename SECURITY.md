# Security

OPRocket opens design files from other people, runs a Java process, and (optionally) exposes an MCP server that reads and
writes files. This page says what is protected, how, and how that is tested.

## Reporting a problem

Open a private security advisory on the GitHub repository, or an issue that says only that you have found something.

## Threat model

| Input we do not trust | What it could try | Defence |
|---|---|---|
| A downloaded `.ork` / `.rkt` file | Read local files or fetch URLs through XML external entities (XXE); exhaust memory with an entity bomb; crash the engine | The engine switches off every JAXP external access (`javax.xml.accessExternalDTD/Schema/Stylesheet=""`) before any parser exists. Entity limits stay at the JDK defaults. Tested in `verification/test/g-security.test.js` |
| Text inside that file (part names, comments) | Script injection in the UI; formulas in a spreadsheet export; Markdown that breaks out of a table | React escapes everything it renders; CSV cells that start with `= + - @` are prefixed with `'`; Markdown cells are escaped. Tested in `app/e2e/bom-safety.spec.ts` |
| A link typed into the parts list | `javascript:`, `file:`, `data:` or credentialed URLs | Only `http(s)` links without credentials are followed or exported (`safeUrl`) |
| A compromised or buggy web page in the window | Make the engine read or overwrite arbitrary files; open other sites; use Node | `contextIsolation`, `sandbox`, no `nodeIntegration`; IPC accepted only from the app's own main frame; engine calls that take a path (`doc.open`, `doc.save`, `sim.exportCsv`) only accept files the user chose in a dialog, opened from the OS, in the recent list or bundled examples; argument types and sizes are checked; navigation, redirects, `<webview>` and new windows are denied; only plain `https` links leave the app; all permission prompts are refused |
| Injected script | Run code in the page | Content-Security-Policy `script-src 'self'` (a `<meta>` tag in the packaged build, because `file://` pages never receive response headers; the main process also sets it as a header in development), `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `frame-src 'none'`. Tested in `app/e2e/security.spec.ts` |
| Someone with the installed files | Run the exe as a Node interpreter, attach a debugger by flag, swap the app code | Electron fuses: `RunAsNode`, `NODE_OPTIONS` and `--inspect` are off; the app loads only from `app.asar`, whose integrity is checked at start |
| The MCP server over HTTP | Be driven by a web page you visit (DNS rebinding / cross-site requests); be reached from the network | Binds to `127.0.0.1` by default; foreign `Host` and `Origin` headers are refused (403). Binding to any other address is refused unless `OPROCKET_MCP_TOKEN` is set, and then every request needs `Authorization: Bearer <token>` (constant-time compare). Tested in `mcp/test/security.test.ts` |
| An agent using the MCP tools | Read or write files anywhere | Only `.ork` / `.rkt` can be opened, only `.ork` / `.csv` written, never over an existing file without `overwrite=true`, never into the bundled examples. Set `OPROCKET_MCP_ROOTS` to confine all reads and writes to chosen folders (symlinks and `..` are resolved before checking) |

## Known limits

- The Windows installer is not code-signed, so SmartScreen warns on first run. Compare the SHA-256 on the release page.
- The stdio MCP server trusts the program that launches it, as MCP servers normally do; confine it with `OPROCKET_MCP_ROOTS` if you do not want an agent to reach the whole disk.
- The engine is the unmodified OpenRocket 24.12 core. A design file can still be large or slow to simulate; there is a per-call timeout in the MCP server but not in the desktop app.
- Design files may reference decal images by relative path. The app does not render decals, so they are never read.
- `style-src` allows `'unsafe-inline'` because React sets inline style attributes; scripts are not affected.
