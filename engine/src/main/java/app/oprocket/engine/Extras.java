package app.oprocket.engine;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import info.openrocket.core.appearance.Appearance;
import info.openrocket.core.appearance.Decal;
import info.openrocket.core.database.Databases;
import info.openrocket.core.util.ORColor;
import info.openrocket.core.material.Material;
import info.openrocket.core.models.wind.PinkNoiseWindModel;
import info.openrocket.core.rocketcomponent.ClusterConfiguration;
import info.openrocket.core.rocketcomponent.DeploymentConfiguration;
import info.openrocket.core.rocketcomponent.FinSet;
import info.openrocket.core.rocketcomponent.FlightConfigurationId;
import info.openrocket.core.rocketcomponent.InnerTube;
import info.openrocket.core.rocketcomponent.Instanceable;
import info.openrocket.core.rocketcomponent.RecoveryDevice;
import info.openrocket.core.rocketcomponent.TubeFinSet;
import info.openrocket.core.rocketcomponent.RocketComponent;
import info.openrocket.core.simulation.SimulationOptions;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;

/**
 * Properties that are not plain getX/setX pairs on the object itself but that every UI/agent needs:
 * component material, recovery-device deployment, and the simulation wind model.
 * They are routed to OpenRocket's own objects - nothing here changes any physics.
 */
final class Extras {
	private Extras() {}

	static final String[] DEPLOY = {"deployEvent", "deployAltitude", "deployDelay"};
	static final String[] WIND = {"windSpeedAverage", "windSpeedDeviation", "windTurbulenceIntensity", "windDirection"};

	// ------------------------------------------------------------ discovery

	/** Material-typed bean properties: the component's own material, the fin fillet and the parachute shroud lines. */
	static final String[] MATERIAL_PROPS = {"material", "filletMaterial", "lineMaterial"};

	private static String cap(String n) {
		return Character.toUpperCase(n.charAt(0)) + n.substring(1);
	}

	private static Method materialGetter(Object t, String prop) {
		try {
			Method g = t.getClass().getMethod("get" + cap(prop));
			if (Material.class.isAssignableFrom(g.getReturnType())) {
				t.getClass().getMethod("set" + cap(prop), Material.class);
				return g;
			}
		} catch (NoSuchMethodException ignored) {
		}
		return null;
	}

	private static Method materialGetter(Object t) {
		return materialGetter(t, "material");
	}

	private static boolean isMaterialProp(String name) {
		return in(MATERIAL_PROPS, name);
	}

	/** Upper bound for instance counts (sanity limit, OpenRocket itself has none). */
	static final int MAX_INSTANCES = 1000;

	/** Components that replicate themselves (launch lugs, rail buttons, rings, pods, boosters, clusters). Fin sets expose finCount instead. */
	static boolean instanceable(Object t) {
		return t instanceof Instanceable && !(t instanceof FinSet) && !(t instanceof TubeFinSet);
	}

	/** The design colour of a component as '#rrggbb', or '' when it has none (the renderer's default applies). */
	static String colorHex(RocketComponent rc) {
		Appearance a = rc.getAppearance();
		if (a == null || a == Appearance.MISSING || a.getPaint() == null) return "";
		ORColor c = a.getPaint();
		return String.format("#%02x%02x%02x", c.getRed(), c.getGreen(), c.getBlue());
	}

	static boolean handles(Object target, String name) {
		if (target instanceof SimulationOptions) return in(WIND, name);
		if (name.equals("color")) return target instanceof RocketComponent;
		if (name.equals("instanceCount")) return instanceable(target);
		if (name.equals("cluster")) return target instanceof InnerTube;
		if (isMaterialProp(name)) return materialGetter(target, name) != null;
		if (target instanceof RecoveryDevice) return in(DEPLOY, name);
		return false;
	}

	private static boolean in(String[] a, String s) {
		for (String x : a) if (x.equals(s)) return true;
		return false;
	}

	private static DeploymentConfiguration deployment(RecoveryDevice rd) {
		FlightConfigurationId id = rd.getRocket().getSelectedConfiguration().getFlightConfigurationID();
		return rd.getDeploymentConfigurations().get(id);
	}

	// ------------------------------------------------------------ read

	static JsonElement get(Object target, String name) throws Exception {
		if (target instanceof SimulationOptions) {
			PinkNoiseWindModel w = ((SimulationOptions) target).getAverageWindModel();
			switch (name) {
				case "windSpeedAverage": return new JsonPrimitive(w.getAverage());
				case "windSpeedDeviation": return new JsonPrimitive(w.getStandardDeviation());
				case "windTurbulenceIntensity": return new JsonPrimitive(w.getTurbulenceIntensity());
				case "windDirection": return new JsonPrimitive(w.getDirection());
				default: break;
			}
		}
		if (name.equals("color") && target instanceof RocketComponent) return new JsonPrimitive(colorHex((RocketComponent) target));
		if (name.equals("instanceCount") && instanceable(target)) return new JsonPrimitive(((Instanceable) target).getInstanceCount());
		if (name.equals("cluster") && target instanceof InnerTube) {
			return new JsonPrimitive(((InnerTube) target).getClusterConfiguration().getXMLName());
		}
		if (isMaterialProp(name)) {
			Method g = materialGetter(target, name);
			Material m = (Material) g.invoke(target);
			return m == null ? JsonNull.INSTANCE : new JsonPrimitive(m.getName());
		}
		if (target instanceof RecoveryDevice) {
			DeploymentConfiguration dc = deployment((RecoveryDevice) target);
			switch (name) {
				case "deployEvent": return new JsonPrimitive(dc.getDeployEvent().name());
				case "deployAltitude": return new JsonPrimitive(dc.getDeployAltitude());
				case "deployDelay": return new JsonPrimitive(dc.getDeployDelay());
				default: break;
			}
		}
		throw new Main.RpcException(-32602, "Unknown extra property " + name);
	}

	static void describe(Object target, JsonArray out) {
		try {
			if (target instanceof SimulationOptions) {
				add(out, "windSpeedAverage", "number", get(target, "windSpeedAverage"), "velocity", null, "Average wind speed");
				add(out, "windSpeedDeviation", "number", get(target, "windSpeedDeviation"), "velocity", null, "Wind speed standard deviation");
				add(out, "windTurbulenceIntensity", "number", get(target, "windTurbulenceIntensity"), null, null, "Turbulence intensity (fraction of average)");
				add(out, "windDirection", "number", get(target, "windDirection"), "angle", null, "Wind direction");
				return;
			}
			if (target instanceof RocketComponent) {
				add(out, "color", "string", get(target, "color"), null, null, "Colour");
			}
			if (instanceable(target)) {
				// InnerTube: the count is derived from the cluster configuration -> read-only there
				add(out, "instanceCount", "int", get(target, "instanceCount"), null, null,
						target instanceof InnerTube ? "Instances (from cluster)" : "Instance count", target instanceof InnerTube);
			}
			if (target instanceof InnerTube) {
				List<String> names = new ArrayList<>();
				for (ClusterConfiguration c : ClusterConfiguration.CONFIGURATIONS) names.add(c.getXMLName());
				add(out, "cluster", "enum", get(target, "cluster"), null, names, "Cluster configuration", false);
			}
			for (String mp : MATERIAL_PROPS) {
				Method mg = materialGetter(target, mp);
				if (mg == null) continue;
				Material m = (Material) mg.invoke(target);
				if (m != null) {
					List<String> names = materialNames(m.getType());
					// a design may carry a custom material that is not in the database: keep the current value selectable
					if (!names.contains(m.getName())) names.add(0, m.getName());
					add(out, mp, "enum", new JsonPrimitive(m.getName()), null, names, Props.label(mp));
				}
			}
			if (target instanceof RecoveryDevice) {
				List<String> ev = new ArrayList<>();
				for (DeploymentConfiguration.DeployEvent e : DeploymentConfiguration.DeployEvent.values()) ev.add(e.name());
				add(out, "deployEvent", "enum", get(target, "deployEvent"), null, ev, "Deploy event");
				add(out, "deployAltitude", "number", get(target, "deployAltitude"), "length", null, "Deploy altitude (above ground)");
				add(out, "deployDelay", "number", get(target, "deployDelay"), "time", null, "Deploy delay after event");
			}
		} catch (Exception ignored) {
		}
	}

	static void addValues(Object target, JsonObject out) {
		try {
			if (target instanceof SimulationOptions) for (String n : WIND) out.add(n, get(target, n));
		} catch (Exception ignored) {
		}
	}

	private static void add(JsonArray out, String name, String kind, JsonElement value, String quantity,
			List<String> options, String label) {
		add(out, name, kind, value, quantity, options, label, false);
	}

	private static void add(JsonArray out, String name, String kind, JsonElement value, String quantity,
			List<String> options, String label, boolean readOnly) {
		JsonObject o = new JsonObject();
		o.addProperty("name", name);
		o.addProperty("label", label);
		o.addProperty("kind", kind);
		o.add("value", value);
		o.addProperty("readOnly", readOnly);
		if (quantity != null) o.addProperty("quantity", quantity);
		if (options != null) {
			JsonArray a = new JsonArray();
			for (String s : options) a.add(s);
			o.add("options", a);
		}
		out.add(o);
	}

	static List<String> materialNames(Material.Type type) {
		List<String> names = new ArrayList<>();
		for (Material m : Databases.getDatabase(type)) names.add(m.getName());
		return names;
	}

	// ------------------------------------------------------------ write

	/** Up-front value validation for the extras that need it (nothing is touched when this throws). */
	static void validate(Object target, String name, JsonElement v) {
		try {
			if (name.equals("color") && target instanceof RocketComponent) {
				String c = v.isJsonNull() ? "" : v.getAsString();
				if (!c.isEmpty() && !c.matches("#[0-9a-fA-F]{6}")) throw new Main.RpcException(-32602, "color must be '#rrggbb' or '' (no custom colour)");
			} else if (name.equals("instanceCount") && instanceable(target)) {
				if (target instanceof InnerTube) {
					throw new Main.RpcException(-32602, "instanceCount of an InnerTube is derived from its cluster configuration - set 'cluster' instead");
				}
				double d = v.getAsDouble();
				if (d != Math.rint(d) || d < 1 || d > MAX_INSTANCES) {
					throw new Main.RpcException(-32602, "instanceCount must be an integer between 1 and " + MAX_INSTANCES);
				}
			} else if (name.equals("cluster") && target instanceof InnerTube) {
				String want = v.getAsString();
				List<String> valid = new ArrayList<>();
				for (ClusterConfiguration c : ClusterConfiguration.CONFIGURATIONS) valid.add(c.getXMLName());
				if (!valid.contains(want)) throw new Main.RpcException(-32602, "Invalid cluster '" + want + "'. Valid: " + valid);
			} else if (name.equals("deployEvent") && target instanceof RecoveryDevice) {
				DeploymentConfiguration.DeployEvent.valueOf(v.getAsString());
			} else if (target instanceof RecoveryDevice && in(DEPLOY, name)) {
				v.getAsDouble();
			} else if (target instanceof SimulationOptions) {
				v.getAsDouble();
			} else if (isMaterialProp(name)) {
				v.getAsString();
			}
		} catch (Main.RpcException e) {
			throw e;
		} catch (IllegalArgumentException | IllegalStateException | UnsupportedOperationException | ClassCastException e) {
			throw new Main.RpcException(-32602, "Invalid value for '" + name + "'");
		}
	}

	static void set(Object target, String name, JsonElement v) throws Exception {
		if (target instanceof SimulationOptions) {
			SimulationOptions o = (SimulationOptions) target;
			o.setWindModelType(info.openrocket.core.models.wind.WindModelType.AVERAGE);
			PinkNoiseWindModel w = o.getAverageWindModel();
			double d = v.getAsDouble();
			switch (name) {
				case "windSpeedAverage": w.setAverage(d); return;
				case "windSpeedDeviation": w.setStandardDeviation(d); return;
				case "windTurbulenceIntensity": w.setTurbulenceIntensity(d); return;
				case "windDirection": w.setDirection(d); return;
				default: break;
			}
		}
		if (name.equals("color") && target instanceof RocketComponent) {
			RocketComponent rc = (RocketComponent) target;
			String c = v.isJsonNull() ? "" : v.getAsString();
			if (c.isEmpty()) { rc.setAppearance(null); return; }
			Appearance cur = rc.getAppearance();
			ORColor col = new ORColor(Integer.parseInt(c.substring(1, 3), 16), Integer.parseInt(c.substring(3, 5), 16), Integer.parseInt(c.substring(5, 7), 16));
			Decal tex = cur == null ? null : cur.getTexture();
			rc.setAppearance(new Appearance(col, cur == null ? 0.3 : cur.getShine(), tex));
			return;
		}
		if (name.equals("instanceCount") && instanceable(target)) {
			((Instanceable) target).setInstanceCount(v.getAsInt());
			return;
		}
		if (name.equals("cluster") && target instanceof InnerTube) {
			for (ClusterConfiguration c : ClusterConfiguration.CONFIGURATIONS) {
				if (c.getXMLName().equals(v.getAsString())) {
					((InnerTube) target).setClusterConfiguration(c);
					return;
				}
			}
			throw new Main.RpcException(-32602, "Unknown cluster '" + v.getAsString() + "'");
		}
		if (isMaterialProp(name)) {
			Method g = materialGetter(target, name);
			Material cur = (Material) g.invoke(target);
			String want = v.getAsString();
			Material found = null;
			for (Material m : Databases.getDatabase(cur.getType())) if (m.getName().equalsIgnoreCase(want)) found = m;
			if (found == null && cur.getName().equalsIgnoreCase(want)) return; // keeping the design's own custom material
			if (found == null) {
				throw new Main.RpcException(-32602, "Unknown material '" + want + "'. Valid: " + materialNames(cur.getType()));
			}
			target.getClass().getMethod("set" + cap(name), Material.class).invoke(target, found);
			return;
		}
		if (target instanceof RecoveryDevice) {
			DeploymentConfiguration dc = deployment((RecoveryDevice) target);
			switch (name) {
				case "deployEvent":
					dc.setDeployEvent(DeploymentConfiguration.DeployEvent.valueOf(v.getAsString()));
					return;
				case "deployAltitude": dc.setDeployAltitude(v.getAsDouble()); return;
				case "deployDelay": dc.setDeployDelay(v.getAsDouble()); return;
				default: break;
			}
		}
		throw new Main.RpcException(-32602, "Unknown extra property " + name);
	}

	// ------------------------------------------------------------ reproducible turbulence

	/**
	 * OpenRocket seeds its pink-noise wind generator once, when SimulationOptions is constructed; setRandomSeed only
	 * affects the pitch/yaw jitter. To make turbulent flights reproducible we rebuild the (same class, same algorithm)
	 * PinkNoiseWindModel with the requested seed, preserving its parameters.
	 */
	static void reseedWind(SimulationOptions o, int seed) throws Exception {
		PinkNoiseWindModel old = o.getAverageWindModel();
		PinkNoiseWindModel fresh = new PinkNoiseWindModel(seed);
		fresh.setAverage(old.getAverage());
		fresh.setStandardDeviation(old.getStandardDeviation());
		fresh.setDirection(old.getDirection());
		Field f = SimulationOptions.class.getDeclaredField("averageWindModel");
		f.setAccessible(true);
		f.set(o, fresh);
		try {
			Method fire = SimulationOptions.class.getDeclaredMethod("fireChangeEvent");
			fire.setAccessible(true);
			fresh.addChangeListener(e -> {
				try {
					fire.invoke(o);
				} catch (Exception ignored) {
				}
			});
		} catch (NoSuchMethodException ignored) {
		}
	}
}
