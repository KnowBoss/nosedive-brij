import type { ActionCall } from "nosedive-core";
import { ifa4a98b0498e56908b6db2168a85ae3e } from "./ifa4a98b0498e56908b6db2168a85ae3e.ts";

export async function i01a26577b13f74d980f37d4157a8e0c6(call: ActionCall): Promise<void> {
	switch (call.usage) {
		case "ufa4a98b0498e56908b6db2168a85ae3e": // restart [--checkout <dir>] [--port <n>] [--timeout <seconds>] [--dry-run] [--pilot]
			return ifa4a98b0498e56908b6db2168a85ae3e(call.args, call.ctx);
		default:
			throw new Error(`restart has no impl for ${call.usage}`);
	}
}
