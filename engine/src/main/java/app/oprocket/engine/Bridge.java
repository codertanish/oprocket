package app.oprocket.engine;

import app.oprocket.engine.Main.RpcException;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import com.google.inject.Guice;
import com.google.inject.Injector;
import info.openrocket.core.aerodynamics.AerodynamicForces;
import info.openrocket.core.aerodynamics.BarrowmanCalculator;
import info.openrocket.core.aerodynamics.FlightConditions;
import info.openrocket.core.database.motor.ThrustCurveMotorSet;
import info.openrocket.core.database.motor.ThrustCurveMotorSetDatabase;
import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.document.OpenRocketDocumentFactory;
import info.openrocket.core.document.Simulation;
import info.openrocket.core.file.CSVExport;
import info.openrocket.core.file.GeneralRocketLoader;
import info.openrocket.core.file.GeneralRocketSaver;
import info.openrocket.core.masscalc.MassCalculator;
import info.openrocket.core.masscalc.RigidBody;
import info.openrocket.core.motor.Motor;
import info.openrocket.core.motor.MotorConfiguration;
import info.openrocket.core.motor.ThrustCurveMotor;
import info.openrocket.core.plugin.PluginModule;
import info.openrocket.core.rocketcomponent.AxialStage;
import info.openrocket.core.rocketcomponent.FlightConfiguration;
import info.openrocket.core.rocketcomponent.FlightConfigurationId;
import info.openrocket.core.rocketcomponent.MotorMount;
import info.openrocket.core.rocketcomponent.Rocket;
import info.openrocket.core.rocketcomponent.RocketComponent;
import info.openrocket.core.rocketcomponent.FinSet;
import info.openrocket.core.rocketcomponent.SymmetricComponent;
import info.openrocket.core.simulation.FlightData;
import info.openrocket.core.simulation.FlightDataBranch;
import info.openrocket.core.simulation.FlightDataType;
import info.openrocket.core.simulation.FlightEvent;
import info.openrocket.core.simulation.SimulationOptions;
import info.openrocket.core.startup.Application;
import info.openrocket.core.startup.CoreModule;
import info.openrocket.core.util.Coordinate;
import info.openrocket.core.logging.WarningSet;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/** All RPC methods. Single-threaded: the stdio loop calls these sequentially. */
final class Bridge {
	static final String BRIDGE_VERSION = "1.0.0";
	static final String OPENROCKET_VERSION = "24.12";

	private static final class Doc {
		final String id;
		final OpenRocketDocument doc;
		final Map<Simulation, String> simIds = new IdentityHashMap<>();
		Doc(String id, OpenRocketDocument doc) {
			this.id = id;
			this.doc = doc;
		}
		String simId(Simulation s) {
			return simIds.computeIfAbsent(s, k -> "sim-" + UUID.randomUUID().toString().substring(0, 8));
		}
		Simulation sim(String id) {
			for (Simulation s : doc.getSimulations()) if (simId(s).equals(id)) return s;
			throw new RpcException(-32001, "No such simulation: " + id);
		}
	}

	private final Map<String, Doc> docs = new LinkedHashMap<>();
	private int docCounter = 0;
	private CoreModule coreModule;

	void boot() {
		Locale.setDefault(Locale.US);
		coreModule = new CoreModule();
		com.google.inject.Module daoBinding = new com.google.inject.AbstractModule() {
			@Override
			protected void configure() {
				// Same binding the Swing GuiModule adds on top of CoreModule.
				bind(info.openrocket.core.database.ComponentPresetDao.class)
						.to(info.openrocket.core.database.ComponentPresetDatabase.class);
			}
		};
		Injector injector = Guice.createInjector(coreModule, daoBinding, new PluginModule());
		Application.setInjector(injector);
		coreModule.startLoader();
		// Force the databases to finish loading so first requests are not racing the loader.
		Application.getComponentPresetDao();
		Application.getThrustCurveMotorSetDatabase();
	}

	// ------------------------------------------------------------------ dispatch

	JsonElement call(String method, JsonObject p) throws Exception {
		switch (method) {
			case "engine.info": return info();
			case "doc.new": return docNew();
			case "doc.open": return docOpen(str(p, "path"));
			case "doc.save": return docSave(p);
			case "doc.close": docs.remove(str(p, "docId")); return new JsonObject();
			case "doc.list": return docList();
			case "rocket.get": return rocketGet(doc(p));
			case "component.catalog": return catalog();
			case "component.add": return componentAdd(p);
			case "component.remove": return componentRemove(p);
			case "component.move": return componentMove(p);
			case "component.setProperties": return componentSetProps(p);
			case "component.get": return componentGet(p);
			case "stability.compute": return stability(p);
			case "config.list": return configList(doc(p));
			case "config.create": return configCreate(p);
			case "config.select": return configSelect(p);
			case "motors.search": return motorsSearch(p);
			case "motors.get": return motorsGet(p);
			case "motors.assign": return motorsAssign(p);
			case "motors.clear": return motorsClear(p);
			case "sim.list": return simList(doc(p));
			case "sim.create": return simCreate(p);
			case "sim.delete": return simDelete(p);
			case "sim.getOptions": return simGetOptions(p);
			case "sim.setOptions": return simSetOptions(p);
			case "sim.run": return simRun(p);
			case "sim.results": return simResults(p);
			case "sim.exportCsv": return simExportCsv(p);
			default: throw new RpcException(-32601, "Unknown method: " + method);
		}
	}

	// ------------------------------------------------------------------ helpers

	private static String str(JsonObject p, String k) {
		if (!p.has(k) || p.get(k).isJsonNull()) throw new RpcException(-32602, "Missing parameter: " + k);
		return p.get(k).getAsString();
	}

	private static String optStr(JsonObject p, String k) {
		return p.has(k) && !p.get(k).isJsonNull() ? p.get(k).getAsString() : null;
	}

	private static double optNum(JsonObject p, String k, double def) {
		return p.has(k) && !p.get(k).isJsonNull() ? p.get(k).getAsDouble() : def;
	}

	private static int optInt(JsonObject p, String k, int def) {
		return p.has(k) && !p.get(k).isJsonNull() ? p.get(k).getAsInt() : def;
	}

	private Doc doc(JsonObject p) {
		String id = str(p, "docId");
		Doc d = docs.get(id);
		if (d == null) throw new RpcException(-32000, "No such document: " + id);
		return d;
	}

	private Doc register(OpenRocketDocument od) {
		String id = "doc-" + (++docCounter);
		Doc d = new Doc(id, od);
		docs.put(id, d);
		return d;
	}

	private RocketComponent find(Doc d, String id) {
		RocketComponent c = findIn(d.doc.getRocket(), id);
		if (c == null) throw new RpcException(-32002, "No such component: " + id);
		return c;
	}

	private RocketComponent findIn(RocketComponent root, String id) {
		if (root.getID().toString().equals(id)) return root;
		for (RocketComponent ch : root.getChildren()) {
			RocketComponent r = findIn(ch, id);
			if (r != null) return r;
		}
		return null;
	}

	private static JsonObject obj() { return new JsonObject(); }

	private static JsonObject coord(Coordinate c) {
		JsonObject o = obj();
		o.addProperty("x", c.x);
		o.addProperty("y", c.y);
		o.addProperty("z", c.z);
		o.addProperty("weight", c.weight);
		return o;
	}

	private static double num(double d) { return Double.isNaN(d) || Double.isInfinite(d) ? 0 : d; }

	// ------------------------------------------------------------------ engine / docs

	private JsonElement info() {
		JsonObject o = obj();
		o.addProperty("engine", "OpenRocket");
		o.addProperty("openrocketVersion", OPENROCKET_VERSION);
		o.addProperty("bridgeVersion", BRIDGE_VERSION);
		o.addProperty("java", System.getProperty("java.version"));
		o.addProperty("units", "SI (m, kg, s, rad, K, Pa)");
		return o;
	}

	private JsonElement docNew() {
		OpenRocketDocument od = OpenRocketDocumentFactory.createNewRocket();
		return docSummary(register(od));
	}

	private JsonElement docOpen(String path) throws Exception {
		File f = new File(path);
		if (!f.isFile()) throw new RpcException(-32003, "File not found: " + path);
		GeneralRocketLoader loader = new GeneralRocketLoader(f);
		OpenRocketDocument od = loader.load();
		od.setFile(f);
		JsonObject o = docSummary(register(od));
		JsonArray w = new JsonArray();
		for (var warn : loader.getWarnings()) w.add(warn.toString());
		o.add("loadWarnings", w);
		return o;
	}

	private JsonElement docSave(JsonObject p) throws Exception {
		Doc d = doc(p);
		String path = optStr(p, "path");
		File f = path != null ? new File(path) : d.doc.getFile();
		if (f == null) throw new RpcException(-32602, "No path given and document has no file");
		new GeneralRocketSaver().save(f, d.doc);
		d.doc.setFile(f);
		d.doc.setSaved(true);
		JsonObject o = obj();
		o.addProperty("path", f.getAbsolutePath());
		return o;
	}

	private JsonObject docSummary(Doc d) {
		JsonObject o = obj();
		o.addProperty("docId", d.id);
		o.addProperty("name", d.doc.getRocket().getName());
		o.addProperty("path", d.doc.getFile() == null ? null : d.doc.getFile().getAbsolutePath());
		o.addProperty("simulationCount", d.doc.getSimulationCount());
		return o;
	}

	private JsonElement docList() {
		JsonArray a = new JsonArray();
		for (Doc d : docs.values()) a.add(docSummary(d));
		JsonObject o = obj();
		o.add("documents", a);
		return o;
	}

	// ------------------------------------------------------------------ rocket tree

	private JsonElement rocketGet(Doc d) {
		Rocket r = d.doc.getRocket();
		JsonObject o = obj();
		o.addProperty("docId", d.id);
		o.add("tree", node(r));
		o.add("summary", summary(r));
		return o;
	}

	private JsonObject node(RocketComponent c) {
		JsonObject o = obj();
		o.addProperty("id", c.getID().toString());
		o.addProperty("type", c.getClass().getSimpleName());
		o.addProperty("typeLabel", c.getComponentName());
		o.addProperty("name", c.getName());
		JsonArray props = Props.describe(c);
		o.add("properties", props);
		try {
			Coordinate[] locs = c.getComponentLocations();
			o.addProperty("absX", locs.length > 0 ? locs[0].x : 0);
			if (locs.length > 1) {
				JsonArray inst = new JsonArray();
				for (Coordinate l : locs) {
					JsonObject io = obj();
					io.addProperty("x", l.x);
					io.addProperty("y", l.y);
					io.addProperty("z", l.z);
					inst.add(io);
				}
				o.add("instances", inst);
			}
		} catch (Throwable ignored) {
		}
		try {
			o.addProperty("length", c.getLength());
			o.addProperty("mass", c.getComponentMass());
			o.addProperty("totalMass", c.getMass());
			o.add("cg", coord(c.getComponentCG()));
		} catch (Throwable ignored) {
		}
		o.addProperty("massOverridden", c.isMassOverridden());
		if (c instanceof MotorMount) o.addProperty("motorMount", ((MotorMount) c).isMotorMount());
		o.add("geometry", geometry(c));
		JsonArray ch = new JsonArray();
		for (RocketComponent child : c.getChildren()) ch.add(node(child));
		o.add("children", ch);
		return o;
	}

	/** Drawing geometry in metres, component-local x from the component's own front. */
	private JsonElement geometry(RocketComponent c) {
		JsonObject g = obj();
		try {
			if (c instanceof SymmetricComponent) {
				SymmetricComponent s = (SymmetricComponent) c;
				int n = c.getClass().getSimpleName().equals("NoseCone") ? 48 : 16;
				JsonArray pts = new JsonArray();
				double len = s.getLength();
				for (int i = 0; i <= n; i++) {
					double x = len * i / n;
					JsonArray pt = new JsonArray();
					pt.add(x);
					pt.add(num(s.getRadius(x)));
					pts.add(pt);
				}
				g.addProperty("kind", "body");
				g.add("profile", pts);
				g.addProperty("length", len);
				g.addProperty("foreRadius", s.getForeRadius());
				g.addProperty("aftRadius", s.getAftRadius());
			} else if (c instanceof FinSet) {
				FinSet f = (FinSet) c;
				JsonArray pts = new JsonArray();
				for (Coordinate pt : f.getFinPoints()) {
					JsonArray a = new JsonArray();
					a.add(pt.x);
					a.add(pt.y);
					pts.add(a);
				}
				g.addProperty("kind", "fin");
				g.add("points", pts);
				g.addProperty("count", f.getFinCount());
				g.addProperty("baseRotation", f.getBaseRotation());
				g.addProperty("bodyRadius", f.getBodyRadius());
			} else {
				g.addProperty("kind", "box");
				g.addProperty("length", c.getLength());
				double r = 0;
				try {
					Object v = c.getClass().getMethod("getOuterRadius").invoke(c);
					r = ((Number) v).doubleValue();
				} catch (Throwable ignored) {
					try {
						Object v = c.getClass().getMethod("getRadius").invoke(c);
						r = ((Number) v).doubleValue();
					} catch (Throwable ignored2) {
					}
				}
				g.addProperty("radius", r);
			}
		} catch (Throwable t) {
			g.addProperty("kind", "none");
		}
		return g;
	}

	private JsonObject summary(Rocket r) {
		JsonObject o = obj();
		FlightConfiguration cfg = r.getSelectedConfiguration();
		o.addProperty("name", r.getName());
		o.addProperty("configId", cfg.getFlightConfigurationID().toString());
		o.addProperty("length", cfg.getLength());
		o.addProperty("referenceLength", cfg.getReferenceLength());
		o.addProperty("maxDiameter", r.getBoundingRadius() * 2);
		o.addProperty("stageCount", r.getStageCount());
		try {
			RigidBody launch = MassCalculator.calculateLaunch(cfg);
			RigidBody burnout = MassCalculator.calculateBurnout(cfg);
			RigidBody structure = MassCalculator.calculateStructure(cfg);
			o.addProperty("launchMass", launch.cm.weight);
			o.addProperty("burnoutMass", burnout.cm.weight);
			o.addProperty("structureMass", structure.cm.weight);
			o.addProperty("launchCgX", launch.cm.x);
			o.addProperty("burnoutCgX", burnout.cm.x);
			o.addProperty("hasMotors", cfg.hasMotors());
			FlightConditions fc = new FlightConditions(cfg);
			fc.setMach(Application.getPreferences().getDefaultMach());
			fc.setAOA(0);
			WarningSet ws = new WarningSet();
			Coordinate cp = new BarrowmanCalculator().getCP(cfg, fc, ws);
			o.addProperty("cpX", cp.x);
			double ref = fc.getRefLength();
			o.addProperty("stabilityCalibers", num((cp.x - launch.cm.x) / ref));
			o.addProperty("stabilityCalibersBurnout", num((cp.x - burnout.cm.x) / ref));
			JsonArray w = new JsonArray();
			for (var warn : ws) w.add(warn.toString());
			o.add("warnings", w);
		} catch (Throwable t) {
			o.addProperty("error", String.valueOf(t.getMessage()));
		}
		return o;
	}

	// ------------------------------------------------------------------ editing

	private static final String[][] CATALOG = {
		// type, category, label
		{"AxialStage", "Stage", "Stage"}, {"ParallelStage", "Stage", "Booster / Parallel stage"},
		{"PodSet", "Stage", "Pod set"},
		{"NoseCone", "Body", "Nose cone"}, {"BodyTube", "Body", "Body tube"}, {"Transition", "Body", "Transition"},
		{"TrapezoidFinSet", "Fins", "Trapezoidal fin set"}, {"EllipticalFinSet", "Fins", "Elliptical fin set"},
		{"FreeformFinSet", "Fins", "Freeform fin set"}, {"TubeFinSet", "Fins", "Tube fin set"},
		{"LaunchLug", "External", "Launch lug"}, {"RailButton", "External", "Rail button"},
		{"InnerTube", "Internal", "Inner tube (motor mount)"}, {"TubeCoupler", "Internal", "Tube coupler"},
		{"CenteringRing", "Internal", "Centering ring"}, {"Bulkhead", "Internal", "Bulkhead"},
		{"EngineBlock", "Internal", "Engine block"},
		{"Parachute", "Recovery", "Parachute"}, {"Streamer", "Recovery", "Streamer"},
		{"ShockCord", "Mass", "Shock cord"}, {"MassComponent", "Mass", "Mass component"},
		{"Sleeve", "External", "Sleeve"}, {"ThicknessRingComponent", "Internal", "Ring"},
	};

	private JsonElement catalog() {
		JsonArray a = new JsonArray();
		for (String[] c : CATALOG) {
			JsonObject o = obj();
			o.addProperty("type", c[0]);
			o.addProperty("category", c[1]);
			o.addProperty("label", c[2]);
			a.add(o);
		}
		JsonObject o = obj();
		o.add("types", a);
		return o;
	}

	private JsonElement componentAdd(JsonObject p) throws Exception {
		Doc d = doc(p);
		String type = str(p, "type");
		boolean known = false;
		for (String[] c : CATALOG) if (c[0].equals(type)) known = true;
		if (!known) throw new RpcException(-32602, "Unknown component type: " + type);
		RocketComponent parent = p.has("parentId") && !p.get("parentId").isJsonNull()
				? find(d, str(p, "parentId")) : d.doc.getRocket();
		RocketComponent child = (RocketComponent) Class.forName("info.openrocket.core.rocketcomponent." + type)
				.getDeclaredConstructor().newInstance();
		if (!parent.isCompatible(child)) {
			throw new RpcException(-32004, type + " cannot be added to " + parent.getClass().getSimpleName());
		}
		if (p.has("index") && !p.get("index").isJsonNull()) parent.addChild(child, p.get("index").getAsInt());
		else parent.addChild(child);
		if (p.has("properties")) applyProps(child, p.getAsJsonObject("properties"));
		JsonObject o = obj();
		o.addProperty("id", child.getID().toString());
		for (Map.Entry<String, JsonElement> e : rocketGet(d).getAsJsonObject().entrySet()) o.add(e.getKey(), e.getValue());
		return o;
	}

	private JsonElement componentRemove(JsonObject p) {
		Doc d = doc(p);
		RocketComponent c = find(d, str(p, "id"));
		if (c instanceof Rocket) throw new RpcException(-32004, "Cannot remove the rocket root");
		c.getParent().removeChild(c);
		return rocketGet(d);
	}

	private JsonElement componentMove(JsonObject p) {
		Doc d = doc(p);
		RocketComponent c = find(d, str(p, "id"));
		RocketComponent np = find(d, str(p, "newParentId"));
		if (!np.isCompatible(c)) throw new RpcException(-32004, "Incompatible parent");
		RocketComponent op = c.getParent();
		op.removeChild(c);
		int idx = optInt(p, "index", -1);
		if (idx >= 0) np.addChild(c, idx); else np.addChild(c);
		return rocketGet(d);
	}

	private void applyProps(RocketComponent c, JsonObject props) throws Exception {
		// Apply in a stable order but let 'auto' toggles come first so explicit values stick.
		List<String> keys = new ArrayList<>(props.keySet());
		keys.sort((a, b) -> Boolean.compare(!a.toLowerCase().contains("automatic"), !b.toLowerCase().contains("automatic")));
		for (String k : keys) Props.set(c, k, props.get(k));
	}

	private JsonElement componentSetProps(JsonObject p) throws Exception {
		Doc d = doc(p);
		RocketComponent c = find(d, str(p, "id"));
		applyProps(c, p.getAsJsonObject("properties"));
		JsonObject o = rocketGet(d).getAsJsonObject();
		o.addProperty("id", c.getID().toString());
		return o;
	}

	private JsonElement componentGet(JsonObject p) {
		Doc d = doc(p);
		return node(find(d, str(p, "id")));
	}

	// ------------------------------------------------------------------ stability

	private JsonElement stability(JsonObject p) {
		Doc d = doc(p);
		Rocket r = d.doc.getRocket();
		FlightConfiguration cfg = configFor(d, optStr(p, "configId"));
		double mach = optNum(p, "mach", Application.getPreferences().getDefaultMach());
		double aoa = Math.toRadians(optNum(p, "aoaDeg", 0));
		FlightConditions fc = new FlightConditions(cfg);
		fc.setMach(mach);
		fc.setAOA(aoa);
		WarningSet ws = new WarningSet();
		BarrowmanCalculator calc = new BarrowmanCalculator();
		Coordinate cp = calc.getCP(cfg, fc, ws);
		RigidBody launch = MassCalculator.calculateLaunch(cfg);
		RigidBody burnout = MassCalculator.calculateBurnout(cfg);
		double ref = fc.getRefLength();
		JsonObject o = obj();
		o.addProperty("mach", mach);
		o.addProperty("aoaDeg", Math.toDegrees(aoa));
		o.addProperty("referenceLength", ref);
		o.addProperty("cpX", cp.x);
		o.addProperty("cnAlpha", cp.weight);
		o.addProperty("launchCgX", launch.cm.x);
		o.addProperty("burnoutCgX", burnout.cm.x);
		o.addProperty("launchMass", launch.cm.weight);
		o.addProperty("burnoutMass", burnout.cm.weight);
		o.addProperty("marginCalibers", num((cp.x - launch.cm.x) / ref));
		o.addProperty("marginCalibersBurnout", num((cp.x - burnout.cm.x) / ref));
		o.addProperty("marginPercentLength", num((cp.x - launch.cm.x) / cfg.getLength() * 100));
		JsonArray comps = new JsonArray();
		try {
			Map<RocketComponent, AerodynamicForces> fa = calc.getForceAnalysis(cfg, fc, ws);
			for (Map.Entry<RocketComponent, AerodynamicForces> e : fa.entrySet()) {
				AerodynamicForces f = e.getValue();
				if (f == null) continue;
				JsonObject c = obj();
				c.addProperty("id", e.getKey().getID().toString());
				c.addProperty("name", e.getKey().getName());
				c.addProperty("cpX", f.getCP() == null ? 0 : f.getCP().x);
				c.addProperty("cnAlpha", f.getCP() == null ? 0 : f.getCP().weight);
				c.addProperty("cd", f.getCD());
				comps.add(c);
			}
		} catch (Throwable ignored) {
		}
		o.add("components", comps);
		JsonArray w = new JsonArray();
		for (var warn : ws) w.add(warn.toString());
		o.add("warnings", w);
		return o;
	}

	private FlightConfiguration configFor(Doc d, String configId) {
		Rocket r = d.doc.getRocket();
		if (configId == null) return r.getSelectedConfiguration();
		for (FlightConfigurationId id : r.getIds()) {
			if (id.toString().equals(configId)) return r.getFlightConfiguration(id);
		}
		throw new RpcException(-32005, "No such flight configuration: " + configId);
	}

	private FlightConfigurationId fcid(Doc d, String configId) {
		return configFor(d, configId).getFlightConfigurationID();
	}

	// ------------------------------------------------------------------ flight configs & motors

	private JsonElement configList(Doc d) {
		Rocket r = d.doc.getRocket();
		JsonArray a = new JsonArray();
		for (FlightConfigurationId id : r.getIds()) {
			FlightConfiguration c = r.getFlightConfiguration(id);
			JsonObject o = obj();
			o.addProperty("id", id.toString());
			o.addProperty("name", c.getName());
			o.addProperty("hasMotors", c.hasMotors());
			o.addProperty("selected", c == r.getSelectedConfiguration());
			JsonArray ms = new JsonArray();
			for (MotorConfiguration mc : c.getAllMotors()) {
				if (!mc.hasMotor()) continue;
				JsonObject m = obj();
				m.addProperty("mountId", mc.getMount().toString());
				m.addProperty("mountComponentId", ((RocketComponent) mc.getMount()).getID().toString());
				m.addProperty("mountName", ((RocketComponent) mc.getMount()).getName());
				m.addProperty("motor", mc.getMotor().getDesignation());
				m.addProperty("delay", mc.getEjectionDelay());
				ms.add(m);
			}
			o.add("motors", ms);
			a.add(o);
		}
		JsonObject o = obj();
		o.add("configs", a);
		return o;
	}

	private JsonElement configCreate(JsonObject p) {
		Doc d = doc(p);
		FlightConfigurationId id = new FlightConfigurationId();
		d.doc.getRocket().createFlightConfiguration(id);
		JsonObject o = obj();
		o.addProperty("id", id.toString());
		return o;
	}

	private JsonElement configSelect(JsonObject p) {
		Doc d = doc(p);
		d.doc.getRocket().setSelectedConfiguration(fcid(d, str(p, "configId")));
		return rocketGet(d);
	}

	private JsonObject motorSummary(ThrustCurveMotor m) {
		JsonObject o = obj();
		o.addProperty("digest", m.getDigest());
		o.addProperty("manufacturer", m.getManufacturer().getDisplayName());
		o.addProperty("designation", m.getDesignation());
		o.addProperty("commonName", m.getCommonName());
		o.addProperty("diameter", m.getDiameter());
		o.addProperty("length", m.getLength());
		o.addProperty("type", String.valueOf(m.getMotorType()));
		o.addProperty("totalImpulse", m.getTotalImpulseEstimate());
		o.addProperty("averageThrust", m.getAverageThrustEstimate());
		o.addProperty("maxThrust", m.getMaxThrustEstimate());
		o.addProperty("burnTime", m.getBurnTimeEstimate());
		o.addProperty("launchMass", m.getLaunchMass());
		o.addProperty("burnoutMass", m.getBurnoutMass());
		o.addProperty("propellantMass", m.getPropellantMass());
		JsonArray delays = new JsonArray();
		for (double dl : m.getStandardDelays()) delays.add(dl);
		o.add("delays", delays);
		return o;
	}

	private static String impulseClass(double ns) {
		// NAR/TRA classes: A 1.26-2.5 ... each letter doubles. A: (1.25, 2.5], 1/2A: (0.625,1.25]
		if (ns <= 0.3125) return "1/8A or less";
		if (ns <= 0.625) return "1/4A";
		if (ns <= 1.25) return "1/2A";
		String letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
		double hi = 2.5;
		for (int i = 0; i < letters.length(); i++) {
			if (ns <= hi) return String.valueOf(letters.charAt(i));
			hi *= 2;
		}
		return "Z+";
	}

	private JsonElement motorsSearch(JsonObject p) {
		ThrustCurveMotorSetDatabase db = Application.getThrustCurveMotorSetDatabase();
		String q = optStr(p, "query");
		String cls = optStr(p, "impulseClass");
		String mfr = optStr(p, "manufacturer");
		double dmm = optNum(p, "diameterMm", -1);
		double minNs = optNum(p, "minImpulseNs", -1), maxNs = optNum(p, "maxImpulseNs", -1);
		int limit = optInt(p, "limit", 50);
		JsonArray sets = new JsonArray();
		int total = 0;
		for (ThrustCurveMotorSet s : db.getMotorSets()) {
			if (q != null && !(s.getDesignation() + " " + s.getCommonName() + " " + s.getManufacturer().getDisplayName())
					.toLowerCase().contains(q.toLowerCase())) continue;
			if (mfr != null && !s.getManufacturer().getDisplayName().toLowerCase().contains(mfr.toLowerCase())) continue;
			if (dmm > 0 && Math.abs(s.getDiameter() * 1000 - dmm) > 0.6) continue;
			double ns = s.getTotalImpulse();
			if (cls != null && !impulseClass(ns).equalsIgnoreCase(cls)) continue;
			if (minNs >= 0 && ns < minNs) continue;
			if (maxNs >= 0 && ns > maxNs) continue;
			total++;
			if (sets.size() >= limit) continue;
			JsonObject o = obj();
			o.addProperty("manufacturer", s.getManufacturer().getDisplayName());
			o.addProperty("designation", s.getDesignation());
			o.addProperty("commonName", s.getCommonName());
			o.addProperty("diameter", s.getDiameter());
			o.addProperty("length", s.getLength());
			o.addProperty("totalImpulse", ns);
			o.addProperty("impulseClass", impulseClass(ns));
			o.addProperty("type", String.valueOf(s.getType()));
			JsonArray ms = new JsonArray();
			for (ThrustCurveMotor m : s.getMotors()) ms.add(motorSummary(m));
			o.add("motors", ms);
			sets.add(o);
		}
		JsonObject out = obj();
		out.add("results", sets);
		out.addProperty("totalMatches", total);
		return out;
	}

	private ThrustCurveMotor motorByDigest(String digest) {
		for (ThrustCurveMotorSet s : Application.getThrustCurveMotorSetDatabase().getMotorSets())
			for (ThrustCurveMotor m : s.getMotors()) if (m.getDigest().equals(digest)) return m;
		throw new RpcException(-32006, "No motor with digest " + digest);
	}

	private JsonElement motorsGet(JsonObject p) {
		ThrustCurveMotor m = motorByDigest(str(p, "digest"));
		JsonObject o = motorSummary(m);
		JsonArray t = new JsonArray(), f = new JsonArray();
		double[] tp = m.getTimePoints(), th = m.getThrustPoints();
		for (int i = 0; i < tp.length; i++) {
			t.add(tp[i]);
			f.add(th[i]);
		}
		o.add("time", t);
		o.add("thrust", f);
		return o;
	}

	private JsonElement motorsAssign(JsonObject p) {
		Doc d = doc(p);
		RocketComponent comp = find(d, str(p, "mountId"));
		if (!(comp instanceof MotorMount)) throw new RpcException(-32004, "Component is not a motor mount");
		MotorMount mount = (MotorMount) comp;
		mount.setMotorMount(true);
		FlightConfigurationId id = fcid(d, optStr(p, "configId"));
		ThrustCurveMotor m = motorByDigest(str(p, "digest"));
		MotorConfiguration mc = new MotorConfiguration(mount, id);
		mc.setMotor(m);
		if (p.has("delay")) mc.setEjectionDelay(p.get("delay").getAsDouble());
		else if (m.getStandardDelays().length > 0) mc.setEjectionDelay(m.getStandardDelays()[0]);
		mount.setMotorConfig(mc, id);
		d.doc.getRocket().setSelectedConfiguration(id);
		return rocketGet(d);
	}

	private JsonElement motorsClear(JsonObject p) {
		Doc d = doc(p);
		RocketComponent comp = find(d, str(p, "mountId"));
		MotorMount mount = (MotorMount) comp;
		FlightConfigurationId id = fcid(d, optStr(p, "configId"));
		MotorConfiguration mc = new MotorConfiguration(mount, id);
		mount.setMotorConfig(mc, id);
		return rocketGet(d);
	}

	// ------------------------------------------------------------------ simulations

	private JsonObject simBrief(Doc d, Simulation s) {
		JsonObject o = obj();
		o.addProperty("id", d.simId(s));
		o.addProperty("name", s.getName());
		o.addProperty("status", s.getStatus().name());
		o.addProperty("configId", s.getFlightConfigurationId().toString());
		o.addProperty("configName", s.getActiveConfiguration().getName());
		if (s.hasSimulationData() || s.hasSummaryData()) o.add("summary", flightSummary(s.getSimulatedData()));
		return o;
	}

	private JsonElement simList(Doc d) {
		JsonArray a = new JsonArray();
		for (Simulation s : d.doc.getSimulations()) a.add(simBrief(d, s));
		JsonObject o = obj();
		o.add("simulations", a);
		return o;
	}

	private JsonElement simCreate(JsonObject p) throws Exception {
		Doc d = doc(p);
		Simulation s = new Simulation(d.doc, d.doc.getRocket());
		String name = optStr(p, "name");
		s.setName(name != null ? name : d.doc.getNextSimulationName());
		String cfg = optStr(p, "configId");
		s.setFlightConfigurationId(fcid(d, cfg));
		d.doc.addSimulation(s);
		if (p.has("options")) applyOptions(s.getOptions(), p.getAsJsonObject("options"));
		return simBrief(d, s);
	}

	private JsonElement simDelete(JsonObject p) {
		Doc d = doc(p);
		d.doc.removeSimulation(d.sim(str(p, "simId")));
		return simList(d);
	}

	private void applyOptions(SimulationOptions opt, JsonObject o) throws Exception {
		for (String k : o.keySet()) {
			if (k.equals("configId")) continue;
			Props.set(opt, k, o.get(k));
		}
	}

	private JsonElement simGetOptions(JsonObject p) {
		Doc d = doc(p);
		Simulation s = d.sim(str(p, "simId"));
		JsonObject o = obj();
		o.add("options", Props.values(s.getOptions()));
		o.add("schema", Props.describe(s.getOptions()));
		return o;
	}

	private JsonElement simSetOptions(JsonObject p) throws Exception {
		Doc d = doc(p);
		Simulation s = d.sim(str(p, "simId"));
		if (p.has("name")) s.setName(p.get("name").getAsString());
		if (p.has("configId")) s.setFlightConfigurationId(fcid(d, p.get("configId").getAsString()));
		if (p.has("options")) applyOptions(s.getOptions(), p.getAsJsonObject("options"));
		JsonObject o = obj();
		o.add("options", Props.values(s.getOptions()));
		o.add("simulation", simBrief(d, s));
		return o;
	}

	private JsonObject flightSummary(FlightData fd) {
		JsonObject o = obj();
		o.addProperty("maxAltitude", num(fd.getMaxAltitude()));
		o.addProperty("maxVelocity", num(fd.getMaxVelocity()));
		o.addProperty("maxAcceleration", num(fd.getMaxAcceleration()));
		o.addProperty("maxMach", num(fd.getMaxMachNumber()));
		o.addProperty("timeToApogee", num(fd.getTimeToApogee()));
		o.addProperty("flightTime", num(fd.getFlightTime()));
		o.addProperty("groundHitVelocity", num(fd.getGroundHitVelocity()));
		o.addProperty("launchRodVelocity", num(fd.getLaunchRodVelocity()));
		o.addProperty("deploymentVelocity", num(fd.getDeploymentVelocity()));
		o.addProperty("optimumDelay", num(fd.getOptimumDelay()));
		return o;
	}

	private JsonElement simRun(JsonObject p) throws Exception {
		Doc d = doc(p);
		Simulation s = d.sim(str(p, "simId"));
		if (p.has("options")) applyOptions(s.getOptions(), p.getAsJsonObject("options"));
		long t0 = System.nanoTime();
		s.simulate();
		long ms = (System.nanoTime() - t0) / 1_000_000;
		JsonObject o = simResultsObj(d, s, p);
		o.addProperty("computeMillis", ms);
		return o;
	}

	private JsonElement simResults(JsonObject p) {
		Doc d = doc(p);
		Simulation s = d.sim(str(p, "simId"));
		if (!s.hasSimulationData()) throw new RpcException(-32007, "Simulation has not been run");
		return simResultsObj(d, s, p);
	}

	private JsonObject simResultsObj(Doc d, Simulation s, JsonObject p) {
		FlightData fd = s.getSimulatedData();
		JsonObject o = obj();
		o.add("simulation", simBrief(d, s));
		o.add("summary", flightSummary(fd));
		JsonArray warn = new JsonArray();
		for (var w : fd.getWarningSet()) warn.add(w.toString());
		for (var w : s.getSimulatedWarnings()) warn.add(w.toString());
		o.add("warnings", warn);
		boolean series = !p.has("series") || p.get("series").getAsBoolean();
		int maxPoints = optInt(p, "maxPoints", 800);
		JsonArray wanted = p.has("variables") && p.get("variables").isJsonArray() ? p.getAsJsonArray("variables") : null;
		JsonArray branches = new JsonArray();
		for (FlightDataBranch b : fd.getBranches()) {
			JsonObject bo = obj();
			bo.addProperty("name", b.getName());
			bo.addProperty("points", b.getLength());
			JsonArray ev = new JsonArray();
			for (FlightEvent e : b.getEvents()) {
				JsonObject eo = obj();
				eo.addProperty("type", e.getType().name());
				eo.addProperty("label", e.getType().toString());
				eo.addProperty("time", e.getTime());
				if (e.getSource() != null) eo.addProperty("source", e.getSource().getName());
				ev.add(eo);
			}
			bo.add("events", ev);
			if (series && b.getLength() > 0) {
				JsonArray vars = new JsonArray();
				JsonObject data = obj();
				int n = b.getLength();
				int stride = Math.max(1, (int) Math.ceil(n / (double) maxPoints));
				for (FlightDataType t : b.getTypes()) {
					String key = key(t);
					if (wanted != null && !contains(wanted, key) && !contains(wanted, t.getName())) continue;
					JsonObject vo = obj();
					vo.addProperty("key", key);
					vo.addProperty("name", t.getName());
					vo.addProperty("symbol", t.getSymbol());
					vo.addProperty("unit", siUnit(t));
					vars.add(vo);
					List<Double> vals = b.get(t);
					JsonArray arr = new JsonArray();
					if (vals != null) {
						for (int i = 0; i < n; i += stride) arr.add(num(vals.get(i)));
						if ((n - 1) % stride != 0) arr.add(num(vals.get(n - 1)));
					}
					data.add(key, arr);
				}
				bo.add("variables", vars);
				bo.add("data", data);
			}
			branches.add(bo);
		}
		o.add("branches", branches);
		return o;
	}

	private static String key(FlightDataType t) {
		return t.getName().replaceAll("[^A-Za-z0-9]+", "_").replaceAll("^_|_$", "").toLowerCase();
	}

	private static String siUnit(FlightDataType t) {
		try {
			return t.getUnitGroup().getSIUnit().getUnit();
		} catch (Throwable e) {
			return "";
		}
	}

	private static boolean contains(JsonArray a, String s) {
		for (JsonElement e : a) if (e.getAsString().equalsIgnoreCase(s)) return true;
		return false;
	}

	private JsonElement simExportCsv(JsonObject p) throws Exception {
		Doc d = doc(p);
		Simulation s = d.sim(str(p, "simId"));
		if (!s.hasSimulationData()) throw new RpcException(-32007, "Simulation has not been run");
		String path = str(p, "path");
		FlightDataBranch b = s.getSimulatedData().getBranch(0);
		try (OutputStream os = new FileOutputStream(path)) {
			FlightDataType[] types = b.getTypes();
			info.openrocket.core.unit.Unit[] units = new info.openrocket.core.unit.Unit[types.length];
			for (int i = 0; i < types.length; i++) units[i] = types[i].getUnitGroup().getSIUnit();
			CSVExport.exportCSV(os, s, b, types, units, ",", 6, false, "#", true, true, true);
		}
		JsonObject o = obj();
		o.addProperty("path", new File(path).getAbsolutePath());
		return o;
	}
}
