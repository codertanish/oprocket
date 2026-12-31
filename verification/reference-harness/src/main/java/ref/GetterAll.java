package ref;

import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.document.Simulation;
import info.openrocket.core.rocketcomponent.RocketComponent;

import java.io.File;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.*;

/**
 * For each example: simulate every sim on a pristine doc, then on a doc where every property getter that the OPRocket bridge's
 * reflection layer would call (same filter rules as Props.introspect, re-implemented here) was invoked once on every component;
 * report any difference. Usage: GetterAll [--skip name,name] files...
 */
public final class GetterAll {
	static final Set<String> SKIP = new HashSet<>(Arrays.asList(
			"class", "iD", "id", "modID", "mutable", "parent", "root", "rocket", "stage", "children",
			"childCount", "componentName", "configListeners", "changeListeners", "position", "instanceOffsets",
			"instanceCount", "componentLocations", "boundingRadius", "comment", "motorMountDiameter",
			"flightConfigurationCount", "selectedConfiguration", "functionalModID", "flightConfigurations",
			"hashCode", "previousSymmetricComponent", "nextSymmetricComponent", "previousComponent",
			"nextComponent", "firstChild", "lastChild", "totalMass", "iDString", "presetComponent",
			"massOverriddenBy", "cgOverriddenBy", "cDOverriddenBy", "cDOverriddenByAncestor",
			"overridden", "bounds", "componentBounds", "allChildren", "subStages", "cGOverriddenBy"));

	static boolean supported(Class<?> t) {
		return t == double.class || t == int.class || t == boolean.class || t == String.class || t == long.class || t == float.class || t.isEnum();
	}

	static void collect(RocketComponent c, List<RocketComponent> out) { out.add(c); for (RocketComponent ch : c.getChildren()) collect(ch, out); }

	static List<double[]> simAll(OpenRocketDocument od) throws Exception {
		List<double[]> res = new ArrayList<>();
		for (int i = 0; i < od.getSimulationCount(); i++) {
			Simulation s = od.getSimulation(i);
			s.getOptions().setWindTurbulenceIntensity(0);
			s.getOptions().setRandomSeed(12345);
			try {
				s.simulate();
				var fd = s.getSimulatedData();
				res.add(new double[] { fd.getMaxAltitude(), fd.getFlightTime(), fd.getMaxVelocity(), fd.getBranchCount(), fd.getBranch(0).getLength(), fd.getBranch(0).getEvents().size() });
			} catch (Throwable t) { res.add(new double[] { -1, -1, -1, -1, -1, -1 }); }
		}
		return res;
	}

	public static void main(String[] a) throws Exception {
		RefRunner.boot();
		Set<String> extraSkip = new HashSet<>();
		List<String> files = new ArrayList<>();
		for (int i = 0; i < a.length; i++) { if (a[i].equals("--skip")) extraSkip.addAll(Arrays.asList(a[++i].split(","))); else files.add(a[i]); }
		for (String fn : files) {
			File f = new File(fn);
			List<double[]> base = simAll(RefRunner.load(f, null));
			OpenRocketDocument od = RefRunner.load(f, null);
			List<RocketComponent> all = new ArrayList<>();
			collect(od.getRocket(), all);
			Map<String, Integer> invoked = new TreeMap<>();
			for (RocketComponent c : all) {
				for (Method m : c.getClass().getMethods()) {
					if (Modifier.isStatic(m.getModifiers()) || m.getParameterCount() != 0) continue;
					String n = m.getName(), b;
					if (n.startsWith("get") && n.length() > 3) b = n.substring(3);
					else if (n.startsWith("is") && n.length() > 2 && m.getReturnType() == boolean.class) b = n.substring(2);
					else continue;
					if (!supported(m.getReturnType())) continue;
					String key = Character.toLowerCase(b.charAt(0)) + b.substring(1);
					if (SKIP.contains(key) || SKIP.contains(b) || extraSkip.contains(key)) continue;
					try { m.invoke(c); invoked.merge(c.getClass().getSimpleName() + "." + key, 1, Integer::sum); } catch (Throwable t) { }
				}
			}
			List<double[]> after = simAll(od);
			StringBuilder sb = new StringBuilder();
			for (int i = 0; i < base.size(); i++) if (!Arrays.equals(base.get(i), after.get(i))) sb.append(" sim").append(i).append(Arrays.toString(base.get(i))).append("->").append(Arrays.toString(after.get(i)));
			System.out.println("RESULT " + f.getName() + " getters=" + invoked.size() + " " + (sb.length() == 0 ? "IDENTICAL" : "DIFFERS:" + sb));
		}
		System.exit(0);
	}
}
