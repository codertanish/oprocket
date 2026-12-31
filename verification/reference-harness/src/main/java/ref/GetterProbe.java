package ref;

import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.document.Simulation;
import info.openrocket.core.rocketcomponent.RocketComponent;

import java.io.File;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.List;

/** Finds read-only getters (getX/isX) whose invocation changes simulation results (side effects). */
public final class GetterProbe {
	static double run(File f, String compClass, String getter, int sim) throws Exception {
		OpenRocketDocument od = RefRunner.load(f, null);
		if (getter != null) {
			List<RocketComponent> all = new ArrayList<>();
			collect(od.getRocket(), all);
			for (RocketComponent c : all) {
				if (!c.getClass().getSimpleName().equals(compClass)) continue;
				for (Method m : c.getClass().getMethods()) {
					if (m.getName().equals(getter) && m.getParameterCount() == 0) {
						try { m.invoke(c); } catch (Throwable t) { }
					}
				}
			}
		}
		Simulation s = od.getSimulation(sim);
		s.getOptions().setWindTurbulenceIntensity(0);
		s.getOptions().setRandomSeed(12345);
		s.simulate();
		return s.getSimulatedData().getMaxAltitude();
	}
	static void collect(RocketComponent c, List<RocketComponent> out) { out.add(c); for (RocketComponent ch : c.getChildren()) collect(ch, out); }

	public static void main(String[] a) throws Exception {
		RefRunner.boot();
		File f = new File(a[0]);
		int sim = a.length > 1 ? Integer.parseInt(a[1]) : 0;
		double base = run(f, null, null, sim);
		System.out.println("BASELINE " + base);
		OpenRocketDocument od = RefRunner.load(f, null);
		List<RocketComponent> all = new ArrayList<>();
		collect(od.getRocket(), all);
		java.util.Set<String> seen = new java.util.HashSet<>();
		for (RocketComponent c : all) {
			String cn = c.getClass().getSimpleName();
			for (Method m : c.getClass().getMethods()) {
				if (Modifier.isStatic(m.getModifiers()) || m.getParameterCount() != 0) continue;
				String n = m.getName();
				if (!(n.startsWith("get") || n.startsWith("is"))) continue;
				Class<?> rt = m.getReturnType();
				if (!(rt.isPrimitive() || rt == String.class || rt.isEnum())) continue;
				if (n.equals("getClass") || n.equals("hashCode")) continue;
				if (!seen.add(cn + "." + n)) continue;
				double v;
				try { v = run(f, cn, n, sim); } catch (Throwable t) { System.out.println("ERR  " + cn + "." + n + " " + t); continue; }
				if (v != base) System.out.println("SIDE-EFFECT " + cn + "." + n + " -> " + v);
			}
		}
		System.out.println("DONE");
		System.exit(0);
	}
}
