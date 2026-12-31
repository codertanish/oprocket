// Execute an import plan against the engine: create a new design and add every component the plan keeps.
// `call(method, params)` is any function that performs one engine RPC (EngineClient.call, the MCP host's call, the app's IPC).

const STAGE_LEVEL = new Set(['NoseCone', 'BodyTube', 'Transition'])
const msg = (e) => (e instanceof Error ? e.message : String(e))

/**
 * plan: from analyzeCad / planFromStep / planFromTable.
 * options: { includeKeys?: string[] (only these parts), skipKeys?: string[], name?: string }
 * Returns { docId, created: [{key, id, type, name}], failed: [{key, name, reason}], warnings: [] }
 */
export async function buildDesign(plan, call, options = {}) {
  const warnings = []
  const noMaterial = new Map() // material name -> parts that could not take it
  const created = []
  const failed = []
  const skip = new Set(options.skipKeys ?? [])
  const only = options.includeKeys ? new Set(options.includeKeys) : null
  const items = plan.parts.filter((p) => p.include && p.create && !skip.has(p.key) && (!only || only.has(p.key)))

  const doc = await call('doc.new')
  const docId = doc.docId
  try {
    let tree = (await call('rocket.get', { docId })).tree
    const rocketId = tree.id
    await call('component.setProperties', { docId, id: rocketId, properties: { name: options.name || plan.name } })
    const stageIds = new Map()
    const firstStage = tree.children.find((c) => c.type === 'AxialStage')
    const stageNos = [...new Set(items.filter((p) => STAGE_LEVEL.has(p.create.type)).map((p) => p.stage ?? 1))].sort((a, b) => a - b)
    stageNos.forEach((n, i) => stageIds.set(n, i === 0 && firstStage ? firstStage.id : null))
    for (const [n, id] of stageIds) {
      if (id) continue
      const r = await call('component.add', { docId, type: 'AxialStage', parentId: rocketId })
      stageIds.set(n, r.id)
    }
    if (!stageNos.length) stageIds.set(1, firstStage?.id ?? null)

    const ids = new Map() // plan key -> engine id
    const addOne = async (p) => {
      const c = p.create
      const parents = STAGE_LEVEL.has(c.type)
        ? [stageIds.get(p.stage ?? 1)]
        : [p.parentKey && ids.get(p.parentKey), ...(p.hostChoices ?? []).map((k) => ids.get(k))].filter(Boolean)
      if (!parents.length) { failed.push({ key: p.key, name: p.name, reason: 'its host part was not created' }); return }
      let lastErr = null
      for (const parentId of [...new Set(parents)]) {
        try {
          const props = { ...c.props }
          // offsets are relative to the first host choice; when another host is used, re-base the offset
          let r
          try {
            r = await call('component.add', { docId, type: c.type, parentId, properties: props })
          } catch (e) {
            if (/cannot be added to/.test(msg(e))) throw e
            // a property was refused: add bare, then apply the properties one by one so a single bad value costs one property, not the part
            r = await call('component.add', { docId, type: c.type, parentId })
            for (const [k, v] of Object.entries(props)) {
              try { await call('component.setProperties', { docId, id: r.id, properties: { [k]: v } }) } catch (e2) { warnings.push(`${p.name}: could not set ${k} (${msg(e2)})`) }
            }
          }
          const id = r.id
          ids.set(p.key, id)
          if (c.finPoints?.length) {
            try { await call('component.setFinPoints', { docId, id, points: c.finPoints }) } catch (e) { warnings.push(`${p.name}: fin outline rejected (${msg(e)})`) }
          }
          if (c.material) {
            try { await call('component.setProperties', { docId, id, properties: { material: c.material } }) } catch (e) {
              // OpenRocket's own material list is short: accept a case-insensitive / prefix match from the list the engine returns
              const valid = /Valid: \[(.*)\]/s.exec(msg(e))?.[1]?.split(/, (?=[A-Z])/) ?? []
              const want = c.material.toLowerCase()
              const alt = valid.find((v) => v.toLowerCase() === want) ?? valid.find((v) => want.startsWith(v.toLowerCase()) || v.toLowerCase().startsWith(want))
              let done = false
              if (alt) { try { await call('component.setProperties', { docId, id, properties: { material: alt } }); done = true } catch { /* fall through */ } }
              if (!done) { const l = noMaterial.get(c.material) ?? []; l.push(p.name); noMaterial.set(c.material, l) }
            }
          }
          if (c.color) { try { await call('component.setProperties', { docId, id, properties: { color: c.color } }) } catch { /* colour is cosmetic */ } }
          created.push({ key: p.key, id, type: c.type, name: c.props.name ?? p.name })
          return
        } catch (e) { lastErr = e }
      }
      failed.push({ key: p.key, name: p.name, reason: msg(lastErr) })
    }

    // order: stage bodies (by stage, then position), then tubes, then everything else
    const body = items.filter((p) => STAGE_LEVEL.has(p.create.type)).sort((a, b) => (a.stage ?? 1) - (b.stage ?? 1) || (a.front ?? 0) - (b.front ?? 0))
    const tubes = items.filter((p) => !STAGE_LEVEL.has(p.create.type) && (p.create.type === 'InnerTube' || p.create.type === 'TubeCoupler')).sort((a, b) => (a.front ?? 0) - (b.front ?? 0))
    const rest = items.filter((p) => !body.includes(p) && !tubes.includes(p)).sort((a, b) => (a.front ?? 0) - (b.front ?? 0))
    for (const p of body) await addOne(p)
    // tubes may sit inside other tubes: parents first
    const pending = [...tubes]
    for (let pass = 0; pass < 4 && pending.length; pass++) {
      for (const p of [...pending]) {
        if (p.parentKey && !ids.has(p.parentKey) && pending.some((q) => q.key === p.parentKey)) continue
        pending.splice(pending.indexOf(p), 1)
        await addOne(p)
      }
    }
    for (const p of pending) await addOne(p)
    for (const p of rest) await addOne(p)

    const r = await call('rocket.get', { docId })
    for (const [mat, names] of noMaterial) warnings.push(`material '${mat}' is not one of OpenRocket's built-in materials (${names.length} part${names.length === 1 ? '' : 's'}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''}); kept the default`)
    return { docId, created, failed, warnings, summary: r.summary, tree: r.tree }
  } catch (e) {
    try { await call('doc.close', { docId }) } catch { /* ignore */ }
    throw e
  }
}
