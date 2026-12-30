package app.oprocket.engine;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;

/**
 * OPRocket engine sidecar. Newline-delimited JSON-RPC over stdio, backed by the
 * real OpenRocket core (release-24.12). See docs/PROTOCOL.md.
 *
 * stdout carries ONLY protocol messages. Everything else (logging) goes to stderr.
 */
public final class Main {
	private Main() {}

	public static void main(String[] args) throws Exception {
		final PrintStream rpcOut = new PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.out), false, "UTF-8");
		System.setOut(System.err); // keep stray prints / logback off the protocol channel

		final Gson gson = new GsonBuilder().serializeSpecialFloatingPointValues().create();
		final Bridge bridge = new Bridge();
		bridge.boot();

		BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
		String line;
		while ((line = in.readLine()) != null) {
			line = line.trim();
			if (line.isEmpty()) continue;
			JsonObject resp = new JsonObject();
			JsonElement id = null;
			try {
				JsonObject req = JsonParser.parseString(line).getAsJsonObject();
				id = req.get("id");
				String method = req.get("method").getAsString();
				JsonObject params = req.has("params") && req.get("params").isJsonObject()
						? req.getAsJsonObject("params") : new JsonObject();
				if ("engine.shutdown".equals(method)) {
					resp.add("id", id);
					resp.add("result", new JsonObject());
					rpcOut.println(gson.toJson(resp));
					rpcOut.flush();
					break;
				}
				JsonElement result = bridge.call(method, params);
				resp.add("id", id);
				resp.add("result", result == null ? new JsonObject() : result);
			} catch (RpcException e) {
				resp.add("id", id);
				resp.add("error", err(e.code, e.getMessage()));
			} catch (Throwable t) {
				t.printStackTrace();
				resp.add("id", id);
				Throwable root = t;
				while (root.getCause() != null && root.getCause() != root) root = root.getCause();
				String msg = root.getMessage() != null ? root.getMessage() : root.getClass().getSimpleName();
				resp.add("error", err(-32000, msg));
			}
			rpcOut.println(gson.toJson(resp));
			rpcOut.flush();
		}
		System.exit(0);
	}

	private static JsonObject err(int code, String message) {
		JsonObject e = new JsonObject();
		e.addProperty("code", code);
		e.addProperty("message", message);
		return e;
	}

	static final class RpcException extends RuntimeException {
		final int code;
		RpcException(int code, String msg) {
			super(msg);
			this.code = code;
		}
	}
}
