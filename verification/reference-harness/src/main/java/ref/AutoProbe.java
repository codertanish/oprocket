package ref;

import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.rocketcomponent.*;

/** Core-only repro (no bridge): toggling NoseCone aftRadiusAutomatic on and off when the next body tube has an AUTOMATIC radius. */
public final class AutoProbe {
	public static void main(String[] a) throws Exception {
		RefRunner.boot();
		for (boolean pinBody : new boolean[] { false, true }) {
			OpenRocketDocument od = info.openrocket.core.document.OpenRocketDocumentFactory.createNewRocket();
			Rocket r = od.getRocket();
			AxialStage st = r.getChild(0) instanceof AxialStage ? (AxialStage) r.getChild(0) : null;
			NoseCone nc = new NoseCone(); nc.setLength(0.15); nc.setAftRadius(0.025);
			BodyTube bt = new BodyTube(); bt.setLength(0.3);
			st.addChild(nc); st.addChild(bt);
			if (pinBody) bt.setOuterRadiusAutomatic(false);
			System.out.printf("body tube outerRadiusAutomatic=%b  nose aftRadius=%s%n", bt.isOuterRadiusAutomatic(), nc.getAftRadius());
			nc.setAftRadiusAutomatic(true);
			System.out.printf("  after nose.setAftRadiusAutomatic(true):  nose.getAftRadius()=%s%n", nc.getAftRadius());
			nc.setAftRadiusAutomatic(false);
			System.out.printf("  after nose.setAftRadiusAutomatic(false): nose.getAftRadius()=%s  (was 0.025 before the toggle)%n", nc.getAftRadius());
		}
		System.exit(0);
	}
}
