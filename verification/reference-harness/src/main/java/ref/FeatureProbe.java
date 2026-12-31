package ref;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import info.openrocket.core.database.motor.ThrustCurveMotorSet;
import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.document.OpenRocketDocumentFactory;
import info.openrocket.core.document.Simulation;
import info.openrocket.core.motor.IgnitionEvent;
import info.openrocket.core.motor.MotorConfiguration;
import info.openrocket.core.motor.ThrustCurveMotor;
import info.openrocket.core.preset.ComponentPreset;
import info.openrocket.core.rocketcomponent.*;
import info.openrocket.core.rocketcomponent.position.AxialMethod;
import info.openrocket.core.startup.Application;
import info.openrocket.core.util.Coordinate;

import java.io.File;
import java.util.HashMap;
import java.util.Map;

/**
 * Independent reference for the design-feature tests (instances, pods, clusters, ignition, saved separation / presets /
 * fin points). Uses ONLY the OpenRocket core API - no OPRocket bridge code.
 *
 *   java -cp reference-harness.jar ref.FeatureProbe build lug=4 pod=3 cluster=3-ring motor=<digest> delay=3 igEvent=LAUNCH igDelay=0.5
 *   java -cp reference-harness.jar ref.FeatureProbe inspect file.ork
 *
 * "build" constructs the same rocket the test builds through the bridge (same components, same setter order) and prints
 * Barrowman/mass numbers (Mach 0.3, AOA 0) and a calm (turbulence 0, seed 12345) flight summary.
 */
public final class FeatureProbe {
	static final Gson GSON = new GsonBuilder().serializeNulls().setPrettyPrinting().create();

	static ThrustCurveMotor motorByDigest(String digest) {
		for (ThrustCurveMotorSet s : Application.getThrustCurveMotorSetDatabase().getMotorSets())
			for (ThrustCurveMotor m : s.getMotors()) if (m.getDigest().equals(digest)) return m;
		throw new IllegalArgumentException("no motor " + digest);
	}

	static JsonObject build(Map<String, String> a) throws Exception {
		OpenRocketDocument od = OpenRocketDocumentFactory.createNewRocket();
		Rocket r = od.getRocket();
		AxialStage stage = (AxialStage) r.getChild(0);

		NoseCone nose = new NoseCone();
		stage.addChild(nose);
		nose.setShapeType(Transition.Shape.OGIVE);
		nose.setLength(0.15);
		nose.setForeRadius(0);
		nose.setAftRadius(0.025);
		nose.setThickness(0.002);

		BodyTube body = new BodyTube();
		stage.addChild(body);
		body.setLength(0.4);
		body.setOuterRadius(0.025);
		body.setThickness(0.002);

		TrapezoidFinSet fins = new TrapezoidFinSet();
		body.addChild(fins);
		fins.setFinCount(4);
		fins.setRootChord(0.1);
		fins.setTipChord(0.05);
		fins.setSweep(0.05);
		fins.setHeight(0.08);
		fins.setThickness(0.003);
		fins.setAxialMethod(AxialMethod.BOTTOM);
		fins.setAxialOffset(0);

		body.addChild(new Parachute());

		int lug = Integer.parseInt(a.getOrDefault("lug", "1"));
		if (a.containsKey("lug")) {
			LaunchLug l = new LaunchLug();
			body.addChild(l);
			l.setLength(0.05);
			l.setOuterRadius(0.005);
			l.setThickness(0.001);
			l.setInstanceSeparation(0.12);
			if (lug != 1) l.setInstanceCount(lug);
		}
		if (a.containsKey("pod")) {
			int pod = Integer.parseInt(a.get("pod"));
			PodSet ps = new PodSet();
			body.addChild(ps);
			ps.setInstanceCount(pod);
			ps.setRadiusOffset(0.03);
			BodyTube pt = new BodyTube();
			ps.addChild(pt);
			pt.setLength(0.15);
			pt.setOuterRadius(0.01);
			pt.setThickness(0.001);
		}

		JsonObject out = new JsonObject();
		FlightConfigurationId fid = null;
		if (a.containsKey("motor")) {
			ThrustCurveMotor m = motorByDigest(a.get("motor"));
			InnerTube it = new InnerTube();
			body.addChild(it);
			it.setOuterRadius(m.getDiameter() / 2 + 0.0005);
			it.setThickness(0.0005);
			it.setLength(m.getLength() + 0.01);
			it.setAxialMethod(AxialMethod.BOTTOM);
			it.setAxialOffset(0);
			if (a.containsKey("cluster")) {
				ClusterConfiguration cc = null;
				for (ClusterConfiguration c : ClusterConfiguration.CONFIGURATIONS) if (c.getXMLName().equals(a.get("cluster"))) cc = c;
				it.setClusterConfiguration(cc);
			}
			fid = new FlightConfigurationId();
			r.createFlightConfiguration(fid);
			it.setMotorMount(true);
			MotorConfiguration mc = new MotorConfiguration(it, fid);
			mc.setMotor(m);
			mc.setEjectionDelay(Double.parseDouble(a.getOrDefault("delay", "3")));
			if (a.containsKey("igEvent")) mc.setIgnitionEvent(IgnitionEvent.valueOf(a.get("igEvent")));
			if (a.containsKey("igDelay")) mc.setIgnitionDelay(Double.parseDouble(a.get("igDelay")));
			it.setMotorConfig(mc, fid);
			r.getFlightConfiguration(fid).update();
			r.setSelectedConfiguration(fid);
			r.getSelectedConfiguration().update();
		}
		FlightConfiguration cfg = fid == null ? r.getSelectedConfiguration() : r.getFlightConfiguration(fid);
		out.add("stability", RefRunner.stability(cfg));
		if (fid != null) {
			Simulation sim = new Simulation(od, r);
			sim.setFlightConfigurationId(fid);
			sim.getOptions().setWindTurbulenceIntensity(0);
			sim.getOptions().setRandomSeed(RefRunner.CALM_SEED);
			sim.simulate();
			out.add("summary", RefRunner.summary(sim.getSimulatedData()));
			out.addProperty("branches", sim.getSimulatedData().getBranchCount());
		}
		return out;
	}

	static void walk(RocketComponent c, JsonArray out) {
		JsonObject o = new JsonObject();
		o.addProperty("type", c.getClass().getSimpleName());
		o.addProperty("name", c.getName());
		o.addProperty("id", c.getID().toString());
		o.addProperty("instanceCount", c.getInstanceCount());
		o.addProperty("comment", c.getComment());
		ComponentPreset p = c.getPresetComponent();
		if (p != null) {
			o.addProperty("presetManufacturer", p.getManufacturer().getDisplayName());
			o.addProperty("presetPartNo", p.getPartNo());
			o.addProperty("presetDigest", p.getDigest());
		}
		try {
			Coordinate[] locs = c.getComponentLocations();
			if (locs.length > 1) {
				JsonArray la = new JsonArray();
				for (Coordinate l : locs) {
					JsonArray xyz = new JsonArray();
					xyz.add(l.x);
					xyz.add(l.y);
					xyz.add(l.z);
					la.add(xyz);
				}
				o.add("locations", la);
			}
		} catch (Throwable ignored) {
		}
		if (c instanceof InnerTube) o.addProperty("cluster", ((InnerTube) c).getClusterConfiguration().getXMLName());
		if (c instanceof BodyTube || c instanceof InnerTube) {
			o.addProperty("outerRadius", c instanceof BodyTube ? ((BodyTube) c).getOuterRadius() : ((InnerTube) c).getOuterRadius());
		}
		if (c instanceof FreeformFinSet) {
			JsonArray pts = new JsonArray();
			for (Coordinate pt : ((FreeformFinSet) c).getFinPoints()) {
				JsonArray xy = new JsonArray();
				xy.add(pt.x);
				xy.add(pt.y);
				pts.add(xy);
			}
			o.add("finPoints", pts);
		}
		if (c instanceof AxialStage && ((AxialStage) c).getStageNumber() > 0) {
			AxialStage st = (AxialStage) c;
			JsonArray seps = new JsonArray();
			for (FlightConfigurationId id : c.getRocket().getIds()) {
				StageSeparationConfiguration sc = st.getSeparationConfigurations().get(id);
				JsonObject so = new JsonObject();
				so.addProperty("configId", id.toString());
				so.addProperty("event", sc.getSeparationEvent().name());
				so.addProperty("delay", sc.getSeparationDelay());
				seps.add(so);
			}
			o.add("separations", seps);
		}
		if (c instanceof MotorMount) {
			MotorMount mm = (MotorMount) c;
			JsonArray ms = new JsonArray();
			for (FlightConfigurationId id : c.getRocket().getIds()) {
				MotorConfiguration mc = mm.getMotorConfig(id);
				if (mc == null || !mc.hasMotor()) continue;
				JsonObject mo = new JsonObject();
				mo.addProperty("configId", id.toString());
				mo.addProperty("motor", mc.getMotor().getDesignation());
				mo.addProperty("ejectionDelay", Double.isInfinite(mc.getEjectionDelay()) ? -1 : mc.getEjectionDelay());
				mo.addProperty("ignitionEvent", mc.getIgnitionEvent().name());
				mo.addProperty("ignitionDelay", mc.getIgnitionDelay());
				ms.add(mo);
			}
			if (ms.size() > 0) o.add("motors", ms);
		}
		out.add(o);
		for (RocketComponent ch : c.getChildren()) walk(ch, out);
	}

	static JsonObject inspect(String file) throws Exception {
		OpenRocketDocument od = RefRunner.load(new File(file), null);
		JsonObject out = new JsonObject();
		JsonArray comps = new JsonArray();
		walk(od.getRocket(), comps);
		out.add("components", comps);
		out.addProperty("designer", od.getRocket().getDesigner());
		out.addProperty("comment", od.getRocket().getComment());
		return out;
	}

	public static void main(String[] args) throws Exception {
		RefRunner.boot();
		Map<String, String> kv = new HashMap<>();
		for (int i = 1; i < args.length; i++) {
			int eq = args[i].indexOf('=');
			if (eq > 0) kv.put(args[i].substring(0, eq), args[i].substring(eq + 1));
		}
		JsonObject res;
		if (args[0].equals("build")) res = build(kv);
		else if (args[0].equals("inspect")) res = inspect(args[1]);
		else throw new IllegalArgumentException("mode build|inspect");
		java.io.PrintStream u = new java.io.PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.out), true, "UTF-8");
		u.println("@@JSON@@" + GSON.toJson(res));
		u.flush();
		System.exit(0);
	}
}
