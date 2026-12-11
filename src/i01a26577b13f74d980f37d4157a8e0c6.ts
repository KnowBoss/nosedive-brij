import type { ActionCall } from "nosedive-core";
import { id95b6e83c6425d2ba88bf99672e30514 } from "./id95b6e83c6425d2ba88bf99672e30514.ts";

export async function i01a26577b13f74d980f37d4157a8e0c6(call: ActionCall): Promise<void> {
	switch (call.usage) {
		case "ud95b6e83c6425d2ba88bf99672e30514": // restart [--checkout <dir>] [--port <n>] [--timeout <seconds>] [--dry-run]
			return id95b6e83c6425d2ba88bf99672e30514(call.args, call.ctx);
		default:
			throw new Error(`restart has no impl for ${call.usage}`);
	}
}
