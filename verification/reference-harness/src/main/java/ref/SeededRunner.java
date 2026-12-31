package ref;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.models.wind.PinkNoiseWindModel;
import info.openrocket.core.simulation.SimulationOptions;
import info.openrocket.core.document.Simulation;

import java.io.File;
import java.io.Writer;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * Oracle for the engine's "same randomSeed => bit-identical turbulent flight" claim. Independent code: builds a PinkNoiseWindModel(seed)
 * with the stored wind parameters, swaps it into SimulationOptions by reflection, sets the stepper seed and simulates sim 0 with the
 * AS-STORED turbulent wind. Usage: SeededRunner OUTDIR files...
 */
public final class SeededRunner {
	static void seed(SimulationOptions o, int s) throws Exception {
		PinkNoiseWindModel old = o.getAverageWindModel();
		PinkNoiseWindModel fresh = new PinkNoiseWindModel(s);
		fresh.setAverage(old.getAverage());
		fresh.setStandardDeviation(old.getStandardDeviation());
		fresh.setDirection(old.getDirection());
		Field f = SimulationOptions.class.getDeclaredField("averageWindModel");
		f.setAccessible(true);
		f.set(o, fresh);
		o.setRandomSeed(s);
	}

	public static void main(String[] a) throws Exception {
		RefRunner.boot();
		File out = new File(a[0]);
		out.mkdirs();
		for (int n = 1; n < a.length; n++) {
			File f = new File(a[n]);
			JsonObject res = new JsonObject();
			res.addProperty("file", f.getName());
			int[][] plan = { { 4242 }, { 4243 }, { 4242 } };
			String[] names = { "seed4242", "seed4243", "seed4242_again" };
			for (int k = 0; k < plan.length; k++) {
				OpenRocketDocument od = RefRunner.load(f, null);
				Simulation sim = od.getSimulation(0);
				seed(sim.getOptions(), plan[k][0]);
				res.add(names[k], RefRunner.runOne(sim, true));
			}
			try (Writer w = Files.newBufferedWriter(new File(out, f.getName().replaceAll("\\.ork$", "") + ".json").toPath(), StandardCharsets.UTF_8)) {
				new Gson().toJson(res, w);
			}
			System.out.println("seeded " + f.getName());
		}
		System.exit(0);
	}
}
