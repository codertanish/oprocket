package app.oprocket.engine;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Reflection-driven property introspection. OpenRocket components and simulation options
 * follow the JavaBean getX/setX convention, so every editable parameter of every component
 * (including ones added in future OpenRocket versions) is exposed without hand-written glue.
 * All values are SI (metres, kilograms, radians, kelvin, pascal) exactly as OpenRocket stores them.
 */
final class Props {
	private Props() {}

	private static final Set<String> SKIP = new HashSet<>(Arrays.asList(
			"class", "iD", "id", "modID", "mutable", "parent", "root", "rocket", "stage", "children",
			"childCount", "componentName", "configListeners", "changeListeners", "position", "instanceOffsets",
			"instanceCount", "componentLocations", "boundingRadius", "motorMountDiameter",
			"flightConfigurationCount", "selectedConfiguration", "functionalModID", "flightConfigurations",
			"hashCode", "previousSymmetricComponent", "nextSymmetricComponent", "previousComponent",
			"nextComponent", "firstChild", "lastChild", "totalMass", "iDString", "presetComponent",
			"massOverriddenBy", "cgOverriddenBy", "cDOverriddenBy", "cDOverriddenByAncestor",
			"relativeToStage", "overrideSubcomponentsEnabled", "overridden", "bounds", "componentBounds", "allChildren", "subStages", "cGOverriddenBy"));

	static final class Prop {
		String name;
		Method getter;
		Method setter; // may be null (read-only)
		Class<?> type;
	}

	private static boolean supported(Class<?> t) {
		return t == double.class || t == int.class || t == boolean.class || t == String.class
				|| t == long.class || t == float.class || t.isEnum();
	}

	static Map<String, Prop> introspect(Class<?> cls) {
		return introspectCached(cls);
	}

	private static final Map<Class<?>, Map<String, Prop>> CACHE = new java.util.concurrent.ConcurrentHashMap<>();

	private static Map<String, Prop> introspectCached(Class<?> cls) {
		return CACHE.computeIfAbsent(cls, Props::introspectUncached);
	}

	private static Map<String, Prop> introspectUncached(Class<?> cls) {
		Map<String, Prop> out = new TreeMap<>();
		Map<String, Method> setters = new TreeMap<>();
		for (Method m : cls.getMethods()) {
			if (Modifier.isStatic(m.getModifiers())) continue;
			String n = m.getName();
			if (n.startsWith("set") && n.length() > 3 && m.getParameterCount() == 1
					&& supported(m.getParameterTypes()[0])) {
				setters.put(n.substring(3) + ":" + m.getParameterTypes()[0].getName(), m);
			}
		}
		for (Method m : cls.getMethods()) {
			if (Modifier.isStatic(m.getModifiers()) || m.getParameterCount() != 0) continue;
			String n = m.getName();
			String base;
			if (n.startsWith("get") && n.length() > 3) base = n.substring(3);
			else if (n.startsWith("is") && n.length() > 2 && m.getReturnType() == boolean.class) base = n.substring(2);
			else continue;
			if (!supported(m.getReturnType())) continue;
			String key = Character.toLowerCase(base.charAt(0)) + base.substring(1);
			if (SKIP.contains(key) || SKIP.contains(base)) continue;
			// Deprecated SimulationOptions wind getters switch the wind model type as a side effect - handled in Extras.
			if (m.isAnnotationPresent(Deprecated.class)) continue;
			if (cls == info.openrocket.core.simulation.SimulationOptions.class && key.startsWith("wind")
					&& !key.equals("windModelType")) continue;
			Prop p = new Prop();
			p.name = key;
			p.getter = m;
			p.type = m.getReturnType();
			p.setter = setters.get(base + ":" + m.getReturnType().getName());
			Prop prev = out.get(key);
			if (prev == null || (prev.setter == null && p.setter != null)) out.put(key, p);
		}
		return out;
	}

	static String unitHint(String name, Class<?> type) {
		if (type == boolean.class || type == String.class || type.isEnum() || type == int.class) return null;
		String n = name.toLowerCase();
		if (n.contains("density")) return "density";
		if (n.contains("mass") || n.endsWith("weight")) return "mass";
		if (n.contains("inertia")) return "inertia";
		if (n.contains("angle") || n.contains("rotation") || n.equals("cant") || n.contains("sweepangle")
				|| n.contains("direction")) return "angle";
		if (n.endsWith("cgx") || n.contains("overhang") || n.contains("separation")) return "length";
		if (n.contains("time") || n.contains("delay") || n.contains("duration")) return "time";
		if (n.contains("cd") && n.length() <= 6) return null;
		if (n.contains("radius") || n.contains("diameter") || n.contains("length") || n.contains("thickness")
				|| n.contains("height") || n.contains("span") || n.contains("chord") || n.contains("sweep")
				|| n.contains("offset") || n.contains("position") || n.contains("width") || n.contains("depth")
				|| n.contains("altitude") || n.contains("distance") || n.contains("gap")) return "length";
		if (n.contains("area")) return "area";
		if (n.contains("temperature")) return "temperature";
		if (n.contains("pressure")) return "pressure";
		if (n.contains("speed") || n.contains("velocity")) return "velocity";
		return null;
	}

	static JsonArray describe(Object target) {
		JsonArray arr = new JsonArray();
		Class<?> cls = target.getClass();
		for (Prop p : introspect(cls).values()) {
			try {
				Object v = p.getter.invoke(target);
				JsonObject o = new JsonObject();
				o.addProperty("name", p.name);
				o.addProperty("label", label(p.name));
				String kind = p.type.isEnum() ? "enum"
						: p.type == boolean.class ? "boolean"
						: p.type == String.class ? "string"
						: p.type == int.class || p.type == long.class ? "int" : "number";
				o.addProperty("kind", kind);
				o.add("value", toJson(v));
				o.addProperty("readOnly", p.setter == null);
				String hint = unitHint(p.name, p.type);
				if (hint != null) o.addProperty("quantity", hint);
				if (p.type.isEnum()) {
					JsonArray opts = new JsonArray();
					for (Object c : p.type.getEnumConstants()) opts.add(((Enum<?>) c).name());
					o.add("options", opts);
				}
				arr.add(o);
			} catch (Throwable ignored) {
				// getter threw (state-dependent property) - skip
			}
		}
		Extras.describe(target, arr);
		return arr;
	}

	static JsonObject values(Object target) {
		JsonObject o = new JsonObject();
		for (Prop p : introspect(target.getClass()).values()) {
			try {
				o.add(p.name, toJson(p.getter.invoke(target)));
			} catch (Throwable ignored) {
			}
		}
		Extras.addValues(target, o);
		return o;
	}

	static JsonElement toJson(Object v) {
		if (v == null) return com.google.gson.JsonNull.INSTANCE;
		if (v instanceof Enum) return new JsonPrimitive(((Enum<?>) v).name());
		if (v instanceof Boolean) return new JsonPrimitive((Boolean) v);
		if (v instanceof Number) {
			double d = ((Number) v).doubleValue();
			if (Double.isNaN(d) || Double.isInfinite(d)) return com.google.gson.JsonNull.INSTANCE;
			if (v instanceof Double || v instanceof Float) return new JsonPrimitive(d);
			return new JsonPrimitive((Number) v);
		}
		return new JsonPrimitive(String.valueOf(v));
	}

	/** Set a property by name; returns true when applied. Throws Bridge errors for unknown / read-only. */
	@SuppressWarnings({"unchecked", "rawtypes"})
	static void set(Object target, String name, JsonElement value) throws Exception {
		if (Extras.handles(target, name)) {
			Extras.set(target, name, value);
			return;
		}
		Prop p = introspect(target.getClass()).get(name);
		if (p == null) throw new Main.RpcException(-32602, "Unknown property '" + name + "' on " + target.getClass().getSimpleName());
		if (p.setter == null) throw new Main.RpcException(-32602, "Property '" + name + "' is read-only");
		Object arg;
		if (p.type == double.class) arg = value.getAsDouble();
		else if (p.type == float.class) arg = value.getAsFloat();
		else if (p.type == int.class) arg = value.getAsInt();
		else if (p.type == long.class) arg = value.getAsLong();
		else if (p.type == boolean.class) arg = value.getAsBoolean();
		else if (p.type == String.class) arg = value.getAsString();
		else if (p.type.isEnum()) arg = Enum.valueOf((Class<? extends Enum>) p.type, value.getAsString());
		else throw new Main.RpcException(-32602, "Unsupported property type for " + name);
		p.setter.invoke(target, arg);
	}

	private static Object convert(Prop p, JsonElement value) {
		try {
			if (p.type == double.class) return value.getAsDouble();
			if (p.type == float.class) return value.getAsFloat();
			if (p.type == int.class) return value.getAsInt();
			if (p.type == long.class) return value.getAsLong();
			if (p.type == boolean.class) return value.getAsBoolean();
			if (p.type == String.class) return value.getAsString();
			if (p.type.isEnum()) {
				String n = value.getAsString();
				for (Object c : p.type.getEnumConstants()) if (((Enum<?>) c).name().equals(n)) return c;
				List<String> valid = new ArrayList<>();
				for (Object c : p.type.getEnumConstants()) valid.add(((Enum<?>) c).name());
				throw new Main.RpcException(-32602, "Invalid value '" + n + "' for '" + p.name + "'. Valid: " + valid);
			}
		} catch (Main.RpcException e) {
			throw e;
		} catch (RuntimeException e) {
			throw new Main.RpcException(-32602, "Invalid value for '" + p.name + "': expected " + p.type.getSimpleName());
		}
		throw new Main.RpcException(-32602, "Unsupported property type for " + p.name);
	}

	/** Validate every name/value up-front (nothing is touched when anything is invalid). */
	static void validate(Object target, JsonObject props) {
		Map<String, Prop> known = introspect(target.getClass());
		for (String k : props.keySet()) {
			if (Extras.handles(target, k)) {
				Extras.validate(target, k, props.get(k));
				continue;
			}
			Prop p = known.get(k);
			if (p == null) {
				throw new Main.RpcException(-32602, "Unknown property '" + k + "' on " + target.getClass().getSimpleName()
						+ ". Valid: " + new ArrayList<>(known.keySet()));
			}
			if (p.setter == null) throw new Main.RpcException(-32602, "Property '" + k + "' is read-only");
			convert(p, props.get(k));
		}
	}

	/**
	 * Atomic multi-property edit: validated first, unchanged values are skipped (OpenRocket setters have side effects
	 * such as clearing "automatic" flags even when the value is identical), and a failing setter rolls back.
	 */
	static List<String> setAll(Object target, JsonObject props) throws Exception {
		validate(target, props);
		Map<String, Prop> known = introspect(target.getClass());
		List<String> keys = new ArrayList<>(props.keySet());
		// 'automatic' toggles first so explicit values applied afterwards stick
		keys.sort((a, b) -> Boolean.compare(!a.toLowerCase().contains("automatic"), !b.toLowerCase().contains("automatic")));
		List<String> applied = new ArrayList<>();
		List<JsonElement> before = new ArrayList<>();
		try {
			for (String k : keys) {
				JsonElement cur;
				boolean extra = Extras.handles(target, k);
				if (extra) cur = Extras.get(target, k);
				else cur = toJson(known.get(k).getter.invoke(target));
				JsonElement want = props.get(k);
				if (!extra) {
					Object a = convert(known.get(k), want);
					Object c = known.get(k).getter.invoke(target);
					if (a.equals(c)) continue;
				} else if (cur.equals(want)) {
					continue;
				}
				applied.add(k);
				before.add(cur);
				set(target, k, want);
			}
		} catch (Throwable t) {
			for (int i = applied.size() - 1; i >= 0; i--) {
				try {
					if (!before.get(i).isJsonNull()) set(target, applied.get(i), before.get(i));
				} catch (Throwable ignored) {
				}
			}
			if (t instanceof Main.RpcException) throw (Main.RpcException) t;
			Throwable root = t;
			while (root.getCause() != null && root.getCause() != root) root = root.getCause();
			throw new Main.RpcException(-32004, "Edit rejected by OpenRocket and rolled back: "
					+ (root.getMessage() != null ? root.getMessage() : root.getClass().getSimpleName()));
		}
		return applied;
	}

	static String label(String camel) {
		StringBuilder sb = new StringBuilder();
		for (int i = 0; i < camel.length(); i++) {
			char c = camel.charAt(i);
			if (i == 0) sb.append(Character.toUpperCase(c));
			else if (Character.isUpperCase(c) && !Character.isUpperCase(camel.charAt(i - 1))) sb.append(' ').append(c);
			else sb.append(c);
		}
		return sb.toString();
	}

	static List<String> names(Object target) {
		return new ArrayList<>(introspect(target.getClass()).keySet());
	}
}
