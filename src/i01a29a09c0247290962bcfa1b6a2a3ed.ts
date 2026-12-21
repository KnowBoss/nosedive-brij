import type { ActionCall } from "nosedive-core";
import { i0d991674f560522cab4c49b313c36dfe } from "./i0d991674f560522cab4c49b313c36dfe.ts";
import { ie3beb811420454a4bab5371e6066ef40 } from "./ie3beb811420454a4bab5371e6066ef40.ts";
import { ie067a40e9a63523697d5135e52ea6645 } from "./ie067a40e9a63523697d5135e52ea6645.ts";

export async function i01a29a09c0247290962bcfa1b6a2a3ed(call: ActionCall): Promise<void> {
	switch (call.usage) {
		case "u0d991674f560522cab4c49b313c36dfe": // helm --login
			return i0d991674f560522cab4c49b313c36dfe(call.args, call.ctx);
		case "ue3beb811420454a4bab5371e6066ef40": // helm --status
			return ie3beb811420454a4bab5371e6066ef40(call.args, call.ctx);
		case "ue067a40e9a63523697d5135e52ea6645": // helm --revoke <device>
			return ie067a40e9a63523697d5135e52ea6645(call.args, call.ctx);
		default:
			throw new Error(`helm has no impl for ${call.usage}`);
	}
}
