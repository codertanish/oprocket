package ref;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import com.google.inject.AbstractModule;
import com.google.inject.Guice;
import com.google.inject.Injector;
import info.openrocket.core.aerodynamics.BarrowmanCalculator;
import info.openrocket.core.aerodynamics.FlightConditions;
import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.document.Simulation;
import info.openrocket.core.file.GeneralRocketLoader;
import info.openrocket.core.logging.WarningSet;
import info.openrocket.core.masscalc.MassCalculator;
import info.openrocket.core.masscalc.RigidBody;
import info.openrocket.core.plugin.PluginModule;
import info.openrocket.core.rocketcomponent.FlightConfiguration;
import info.openrocket.core.rocketcomponent.FlightConfigurationId;
import info.openrocket.core.rocketcomponent.Rocket;
import info.openrocket.core.rocketcomponent.RocketComponent;
import info.openrocket.core.simulation.FlightData;
import info.openrocket.core.simulation.FlightDataBranch;
import info.openrocket.core.simulation.FlightDataType;
import info.openrocket.core.simulation.FlightEvent;
import info.openrocket.core.simulation.SimulationOptions;
import info.openrocket.core.startup.Application;
import info.openrocket.core.startup.CoreModule;
import info.openrocket.core.util.Coordinate;

import java.io.File;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.Locale;

/**
 * INDEPENDENT reference runner: uses only the OpenRocket core API directly (no OPRocket bridge code).
 *
 * Usage: java -jar reference-harness.jar --out DIR [--reps N] file1.ork file2.ork ...
 *
 * For every .ork writes DIR/&lt;basename&gt;.json containing:
 *   config/stability/mass numbers (Mach 0.3, AOA 0, same convention as the OpenRocket GUI),
 *   per-component masses/CG,
 *   per simulation: stored options, STORED flight data (as loaded from the file, before any re-run),
 *     "calm" re-simulation (windTurbulenceIntensity = 0 => deterministic wind) with full-resolution series + events,
 *     "turb" ensemble (--reps N fresh loads, stored options exactly as in the file, i.e. turbulent wind with a
 *     fresh random pink-noise seed each load) with summaries + event lists only.
 */
public final class RefRunner {
	static final int CALM_SEED = 12345;
	static final int ALT_SEED = 777;
	static JsonElement d(double v) {
		return (Double.isNaN(v) || Double.isInfinite(v)) ? JsonNull.INSTANCE : new JsonPrimitive(v);
	}

	static JsonObject o() { return new JsonObject(); }

	static JsonObject coord(Coordinate c) {
		JsonObject j = o();
		j.add("x", d(c.x)); j.add("y", d(c.y)); j.add("z", d(c.z)); j.add("weight", d(c.weight));
		return j;
	}

	static void boot() {
		Locale.setDefault(Locale.US);
		CoreModule core = new CoreModule();
		com.google.inject.Module dao = new AbstractModule() {
			@Override protected void configure() {
				bind(info.openrocket.core.database.ComponentPresetDao.class)
						.to(info.openrocket.core.database.ComponentPresetDatabase.class);
			}
		};
		Injector inj = Guice.createInjector(core, dao, new PluginModule());
		Application.setInjector(inj);
		core.startLoader();
		Application.getComponentPresetDao();
		Application.getThrustCurveMotorSetDatabase();
	}

	static JsonObject summary(FlightData fd) {
		JsonObject s = o();
		s.add("maxAltitude", d(fd.getMaxAltitude()));
		s.add("maxVelocity", d(fd.getMaxVelocity()));
		s.add("maxAcceleration", d(fd.getMaxAcceleration()));
		s.add("maxMach", d(fd.getMaxMachNumber()));
		s.add("timeToApogee", d(fd.getTimeToApogee()));
		s.add("flightTime", d(fd.getFlightTime()));
		s.add("groundHitVelocity", d(fd.getGroundHitVelocity()));
		s.add("launchRodVelocity", d(fd.getLaunchRodVelocity()));
		s.add("deploymentVelocity", d(fd.getDeploymentVelocity()));
		s.add("optimumDelay", d(fd.getOptimumDelay()));
		return s;
	}

	static JsonArray warnings(FlightData fd) {
		JsonArray a = new JsonArray();
		if (fd.getWarningSet() != null) for (var w : fd.getWarningSet()) a.add(w.toString());
		return a;
	}

	static JsonObject flight(FlightData fd, boolean series) {
		JsonObject f = o();
		f.add("summary", summary(fd));
		f.add("warnings", warnings(fd));
		f.addProperty("branchCount", fd.getBranchCount());
		JsonArray bs = new JsonArray();
		for (FlightDataBranch b : fd.getBranches()) {
			JsonObject bo = o();
			bo.addProperty("name", b.getName());
			bo.addProperty("length", b.getLength());
			JsonArray ev = new JsonArray();
			for (FlightEvent e : b.getEvents()) {
				JsonObject eo = o();
				eo.addProperty("type", e.getType().name());
				eo.addProperty("label", e.getType().toString());
				eo.add("time", d(e.getTime()));
				eo.addProperty("source", e.getSource() == null ? null : e.getSource().getName());
				ev.add(eo);
			}
			bo.add("events", ev);
			if (series) {
				JsonArray types = new JsonArray();
				JsonObject data = o();
				for (FlightDataType t : b.getTypes()) {
					JsonObject to = o();
					to.addProperty("name", t.getName());
					to.addProperty("symbol", t.getSymbol());
					try { to.addProperty("unit", t.getUnitGroup().getSIUnit().getUnit()); } catch (Throwable x) { to.addProperty("unit", ""); }
					types.add(to);
					List<Double> vals = b.get(t);
					JsonArray arr = new JsonArray();
					if (vals != null) for (Double v : vals) arr.add(d(v == null ? Double.NaN : v));
					data.add(t.getName(), arr);
				}
				bo.add("types", types);
				bo.add("data", data);
			}
			bs.add(bo);
		}
		f.add("branches", bs);
		return f;
	}

	static JsonObject options(SimulationOptions p) {
		JsonObject j = o();
		j.add("launchRodLength", d(p.getLaunchRodLength()));
		j.add("launchRodAngle", d(p.getLaunchRodAngle()));
		j.add("launchRodDirection", d(p.getLaunchRodDirection()));
		j.addProperty("launchIntoWind", p.getLaunchIntoWind());
		j.add("windSpeedAverage", d(p.getAverageWindModel().getAverage()));
		j.add("windSpeedDeviation", d(p.getAverageWindModel().getStandardDeviation()));
		j.add("windTurbulenceIntensity", d(p.getAverageWindModel().getTurbulenceIntensity()));
		j.add("windDirection", d(p.getAverageWindModel().getDirection()));
		j.addProperty("windModelType", p.getWindModelType().name());
		j.add("launchAltitude", d(p.getLaunchAltitude()));
		j.add("launchLatitude", d(p.getLaunchLatitude()));
		j.add("launchLongitude", d(p.getLaunchLongitude()));
		j.add("timeStep", d(p.getTimeStep()));
		j.add("maxSimulationTime", d(p.getMaxSimulationTime()));
		j.add("maximumStepAngle", d(p.getMaximumStepAngle()));
		j.addProperty("randomSeed", p.getRandomSeed());
		j.addProperty("geodeticComputation", p.getGeodeticComputation().name());
		return j;
	}

	static JsonObject stability(FlightConfiguration cfg) {
		JsonObject s = o();
		FlightConditions fc = new FlightConditions(cfg);
		fc.setMach(0.3);
		fc.setAOA(0);
		WarningSet ws = new WarningSet();
		BarrowmanCalculator calc = new BarrowmanCalculator();
		Coordinate cp = calc.getCP(cfg, fc, ws);
		RigidBody launch = MassCalculator.calculateLaunch(cfg);
		RigidBody burnout = MassCalculator.calculateBurnout(cfg);
		RigidBody structure = MassCalculator.calculateStructure(cfg);
		double ref = fc.getRefLength();
		s.add("cpX", d(cp.x));
		s.add("cnAlpha", d(cp.weight));
		s.add("refLength", d(ref));
		s.add("launchCgX", d(launch.cm.x));
		s.add("burnoutCgX", d(burnout.cm.x));
		s.add("launchMass", d(launch.cm.weight));
		s.add("burnoutMass", d(burnout.cm.weight));
		s.add("structureMass", d(structure.cm.weight));
		s.add("marginCalibers", d((cp.x - launch.cm.x) / ref));
		s.add("marginCalibersBurnout", d((cp.x - burnout.cm.x) / ref));
		s.add("length", d(cfg.getLength()));
		s.addProperty("hasMotors", cfg.hasMotors());
		s.add("marginPercentLength", d((cp.x - launch.cm.x) / cfg.getLength() * 100));
		JsonArray w = new JsonArray();
		for (var x : ws) w.add(x.toString());
		s.add("warnings", w);
		return s;
	}

	static void comps(RocketComponent c, JsonArray out) {
		JsonObject j = o();
		j.addProperty("id", c.getID().toString());
		j.addProperty("type", c.getClass().getSimpleName());
		j.addProperty("name", c.getName());
		try { j.add("length", d(c.getLength())); } catch (Throwable t) { }
		try { j.add("mass", d(c.getComponentMass())); } catch (Throwable t) { }
		try { j.add("totalMass", d(c.getMass())); } catch (Throwable t) { }
		try { j.add("cg", coord(c.getComponentCG())); } catch (Throwable t) { }
		try { Coordinate[] l = c.getComponentLocations(); j.add("absX", d(l.length > 0 ? l[0].x : 0)); j.addProperty("instances", l.length); } catch (Throwable t) { }
		out.add(j);
		for (RocketComponent ch : c.getChildren()) comps(ch, out);
	}

	static JsonObject runOne(Simulation sim, boolean series) {
		JsonObject r = o();
		long t0 = System.nanoTime();
		try {
			sim.simulate();
			r.addProperty("ok", true);
			r.add("flight", flight(sim.getSimulatedData(), series));
		} catch (Throwable t) {
			r.addProperty("ok", false);
			Throwable root = t;
			while (root.getCause() != null && root.getCause() != root) root = root.getCause();
			r.addProperty("error", t.getClass().getSimpleName() + ": " + t.getMessage() + " | root: " + root.getClass().getSimpleName() + ": " + root.getMessage());
			FlightData fd = sim.getSimulatedData();
			if (fd != null) r.add("flight", flight(fd, series));
		}
		r.addProperty("millis", (System.nanoTime() - t0) / 1_000_000);
		return r;
	}

	static OpenRocketDocument load(File f, JsonArray warn) throws Exception {
		GeneralRocketLoader loader = new GeneralRocketLoader(f);
		OpenRocketDocument od = loader.load();
		if (warn != null) for (var w : loader.getWarnings()) warn.add(w.toString());
		return od;
	}

	public static void main(String[] args) throws Exception {
		String out = null;
		int reps = 0;
		java.util.List<String> files = new java.util.ArrayList<>();
		for (int i = 0; i < args.length; i++) {
			if (args[i].equals("--out")) out = args[++i];
			else if (args[i].equals("--reps")) reps = Integer.parseInt(args[++i]);
			else files.add(args[i]);
		}
		if (out == null || files.isEmpty()) {
			System.err.println("usage: --out DIR [--reps N] files.ork...");
			System.exit(2);
		}
		new File(out).mkdirs();
		boot();
		Gson gson = new GsonBuilder().create();
		for (String path : files) {
			File f = new File(path);
			JsonObject res = o();
			res.addProperty("file", f.getName());
			res.addProperty("seedCalm", CALM_SEED);
			try {
				JsonArray lw = new JsonArray();
				OpenRocketDocument od = load(f, lw);
				res.add("loadWarnings", lw);
				Rocket r = od.getRocket();
				res.addProperty("rocketName", r.getName());
				res.addProperty("stageCount", r.getStageCount());
				res.addProperty("selectedConfigId", r.getSelectedConfiguration().getFlightConfigurationID().toString());
				JsonArray cfgs = new JsonArray();
				for (FlightConfigurationId id : r.getIds()) {
					FlightConfiguration c = r.getFlightConfiguration(id);
					JsonObject co = o();
					co.addProperty("id", id.toString());
					co.addProperty("name", c.getName());
					try { co.add("stability", stability(c)); } catch (Throwable t) { co.addProperty("stabilityError", String.valueOf(t)); }
					cfgs.add(co);
				}
				res.add("configs", cfgs);
				try { res.add("selectedStability", stability(r.getSelectedConfiguration())); } catch (Throwable t) { res.addProperty("selectedStabilityError", String.valueOf(t)); }
				JsonArray cs = new JsonArray();
				comps(r, cs);
				res.add("components", cs);

				JsonArray sims = new JsonArray();
				int n = od.getSimulationCount();
				for (int i = 0; i < n; i++) {
					Simulation sim = od.getSimulation(i);
					JsonObject so = o();
					so.addProperty("index", i);
					so.addProperty("name", sim.getName());
					so.addProperty("configId", sim.getFlightConfigurationId().toString());
					so.addProperty("status", sim.getStatus().name());
					so.addProperty("extensions", sim.getSimulationExtensions().toString());
					so.add("options", options(sim.getOptions()));
					FlightData stored = sim.getSimulatedData();
					if (stored != null) so.add("stored", flight(stored, true));
					// calm re-simulation: windTurbulenceIntensity = 0 -> constant wind -> deterministic
					sim.getOptions().setWindTurbulenceIntensity(0);
					sim.getOptions().setRandomSeed(CALM_SEED);
					so.add("calmOptions", options(sim.getOptions()));
					so.add("calm", runOne(sim, true));
					// second identical run to prove oracle determinism
					JsonObject again = runOne(sim, false);
					so.add("calm2", again);
					sim.getOptions().setRandomSeed(ALT_SEED);
					so.add("calmAltSeed", runOne(sim, false));
					sim.getOptions().setRandomSeed(CALM_SEED);
					sims.add(so);
				}
				res.add("simulations", sims);

				if (reps > 0) {
					// turbulent ensemble: fresh load each rep -> fresh pink-noise seed, stored options untouched
					JsonArray ens = new JsonArray();
					for (int k = 0; k < reps; k++) {
						OpenRocketDocument od2 = load(f, null);
						JsonArray one = new JsonArray();
						for (int i = 0; i < od2.getSimulationCount(); i++) one.add(runOne(od2.getSimulation(i), false));
						ens.add(one);
					}
					res.add("turbulentEnsemble", ens);
				}
			} catch (Throwable t) {
				res.addProperty("fatal", t.getClass().getSimpleName() + ": " + t.getMessage());
			}
			File of = new File(out, f.getName().replaceAll("\\.ork$", "") + ".json");
			try (Writer w = Files.newBufferedWriter(of.toPath(), StandardCharsets.UTF_8)) {
				gson.toJson(res, w);
			}
			System.err.println("wrote " + of);
		}
		System.exit(0);
	}
}
