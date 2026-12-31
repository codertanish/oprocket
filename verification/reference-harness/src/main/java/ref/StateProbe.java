package ref;

import com.google.gson.JsonObject;
import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.rocketcomponent.FlightConfiguration;
import info.openrocket.core.rocketcomponent.FlightConfigurationId;
import info.openrocket.core.rocketcomponent.Rocket;

import java.io.File;

/** Does running simulations change the static stability/mass numbers of the same document (OpenRocket core behaviour)? */
public final class StateProbe {
	public static void main(String[] a) throws Exception {
		RefRunner.boot();
		for (String fn : a) {
			File f = new File(fn);
			OpenRocketDocument od = RefRunner.load(f, null);
			Rocket r = od.getRocket();
			java.util.List<JsonObject> before = new java.util.ArrayList<>();
			for (FlightConfigurationId id : r.getIds()) before.add(RefRunner.stability(r.getFlightConfiguration(id)));
			StringBuilder tw = new StringBuilder(); { int q = 0; for (FlightConfigurationId id : r.getIds()) { q++; JsonObject again = RefRunner.stability(r.getFlightConfiguration(id)); double x = before.get(q-1).get("launchCgX").getAsDouble(), y = again.get("launchCgX").getAsDouble(); if (x != y) tw.append(String.format(" cfg%d.launchCgX(1st vs 2nd call, no sim) %.9g->%.9g", q, x, y)); } } if (tw.length() > 0) System.out.println("TWICE " + f.getName() + tw);
			for (int i = 0; i < od.getSimulationCount(); i++) {
				od.getSimulation(i).getOptions().setWindTurbulenceIntensity(0);
				try { od.getSimulation(i).simulate(); } catch (Throwable t) { }
			}
			int k = 0; StringBuilder sb = new StringBuilder();
			for (FlightConfigurationId id : r.getIds()) {
				JsonObject b = before.get(k++), af = RefRunner.stability(r.getFlightConfiguration(id));
				for (String key : new String[] { "launchCgX", "burnoutCgX", "cpX", "launchMass", "burnoutMass" }) {
					double x = b.get(key).getAsDouble(), y = af.get(key).getAsDouble();
					if (x != y) sb.append(String.format(" cfg%d.%s %.9g->%.9g", k, key, x, y));
				}
			}
			System.out.println("STATE " + f.getName() + (sb.length() == 0 ? " UNCHANGED" : " CHANGED:" + sb));
		}
		System.exit(0);
	}
}
