/**
 * The Helm item in brij's header: shown when the hero turned `brij.helm` on, its dot the relay link's state; it opens a
 * dialog with the TOTP secret (QR code, base32 text, otpauth:// URI; asked for page-only, with the approver key) and the
 * paired devices, each with Revoke.
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
export const HELM_BUTTON = `<button type="button" class="glyph helmbtn" id="helmbtn" data-testid="helm" title="Helm" aria-label="Helm" hidden><span class="helmword">Helm</span><span class="dot" id="helmdot" data-testid="helm-status"></span></button>`;

export const HELM_CSS = String.raw`
#helmbtn{position:relative;flex:none;width:auto;padding:0 8px;gap:6px;font:inherit;font-size:12.5px}#helmbtn[hidden]{display:none}
dialog.helm{width:min(480px,calc(100vw - 32px))}
dialog.helm .row{display:flex;align-items:center;gap:8px;margin:0 0 10px;flex-wrap:wrap}
dialog.helm .qr{display:block;width:200px;height:200px;margin:4px 0 10px;background:#fff;border-radius:6px}
dialog.helm code{font:12.5px ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere}
dialog.helm .secret{font-size:15px;letter-spacing:.06em}
dialog.helm ul{list-style:none;margin:0 0 14px;padding:0}
dialog.helm li{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px solid var(--line)}
dialog.helm li .mute,dialog.helm .mute{color:var(--mute);font-size:12.5px}
`;

export const HELM_JS = String.raw`
function helmLabel(h) {
	if (!h || !h.enabled) return "off";
	return h.state === "connected" ? "connected" : h.state === "connecting" ? "connecting" : h.state === "signed-out" ? "signed out" : h.state === "error" ? "error" : "offline";
}
function renderHelm() {
	var b = $("helmbtn");
	if (!b) return;
	var h = S.brij && S.brij.helm;
	b.hidden = !(h && h.enabled);
	if (b.hidden) return;
	var label = helmLabel(h);
	$("helmdot").className = "dot " + (h.state === "connected" ? "ok" : h.state === "connecting" ? "warn" : "bad");
	b.title = "Helm: " + label + (h.text ? ". " + h.text : "");
	b.setAttribute("aria-label", "Helm (" + label + ")");
	var d = $("helmdlg");
	if (d && $("helmstate")) $("helmstate").textContent = "Relay: " + label + (h.text ? ". " + h.text : "");
}
function helmDevices(list, box) {
	box.textContent = "";
	if (!list.length) { box.appendChild(el("p", "mute", "No device has opened this brij through helm yet.")); return; }
	var ul = el("ul");
	list.forEach(function (dv) {
		var li = el("li");
		li.setAttribute("data-testid", "helm-device");
		var who = el("div");
		who.appendChild(el("div", "", dv.label));
		who.appendChild(el("div", "mute", dv.fp.slice(0, 23) + "... seen " + clock(dv.lastSeen) + ", until " + new Date(dv.expires).toLocaleDateString()));
		li.appendChild(who);
		var rv = el("button", "", "Revoke");
		rv.type = "button";
		rv.setAttribute("data-testid", "helm-revoke");
		rv.onclick = function () { helmRevoke(dv.fp, dv.label); };
		li.appendChild(rv);
		ul.appendChild(li);
	});
	box.appendChild(ul);
}
function helmLoad() {
	return fetch("/api/helm", { headers: { accept: "application/json" } }).then(function (r) { return r.json(); }).then(function (j) {
		var box = $("helmdevs");
		if (box) helmDevices(j.devices || [], box);
		var acc = $("helmacct");
		if (acc) acc.textContent = "Authenticator account: brij, " + (j.account || "");
		return j;
	});
}
function helmRevoke(fp, label) {
	askPilot({ title: "Revoke " + label + "?", text: "It will need this brij's TOTP again to open it through helm.", yes: "Revoke", danger: true }).then(function (yes) {
		if (!yes) return;
		api("/api/helm/revoke", { device: fp }).then(function (r) {
			if (!r.ok) { notify((r.body && r.body.error) || "not revoked"); return; }
			notify("Revoked " + label, "info");
			helmLoad();
		}).catch(function () { notify("brij isn't answering"); });
	});
}
function helmReveal(box, btn) {
	btn.disabled = true;
	api("/api/helm/secret", {}).then(function (r) {
		btn.disabled = false;
		if (!r.ok) { notify((r.body && r.body.error) || "brij didn't show the secret"); return; }
		var s = r.body;
		box.textContent = "";
		var img = document.createElement("img");
		img.className = "qr";
		img.alt = "QR code for this brij's TOTP";
		img.setAttribute("data-testid", "helm-qr");
		img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s.qr);
		box.appendChild(img);
		var sec = el("code", "secret", s.secret.replace(/(.{4})/g, "$1 ").trim());
		sec.setAttribute("data-testid", "helm-secret");
		box.appendChild(el("div", "mute", "Secret (base32, SHA-1, 6 digits, 30 s):"));
		box.appendChild(sec);
		box.appendChild(el("div", "mute", "otpauth URI:"));
		var uri = el("code", "", s.uri);
		uri.setAttribute("data-testid", "helm-uri");
		box.appendChild(uri);
		btn.textContent = "Hide secret";
		btn.onclick = function () { box.textContent = ""; btn.textContent = "Show TOTP secret"; btn.onclick = function () { helmReveal(box, btn); }; };
	}).catch(function () { btn.disabled = false; notify("brij isn't answering"); });
}
function openHelm() {
	var old = $("helmdlg");
	if (old) old.remove();
	var d = document.createElement("dialog");
	d.id = "helmdlg";
	d.className = "ask helm";
	d.setAttribute("data-testid", "helm-dialog");
	d.setAttribute("aria-labelledby", "helmdlg-title");
	var h = el("h2", "", "Helm");
	h.id = "helmdlg-title";
	d.appendChild(h);
	var st = el("p", "", "");
	st.id = "helmstate";
	d.appendChild(st);
	d.appendChild(el("p", "mute", "Open this brij from anywhere at your helm page: GitHub login, then this brij's TOTP once per device, then 30 days."));
	var acct = el("p", "mute", "");
	acct.id = "helmacct";
	d.appendChild(acct);
	var row = el("div", "row");
	var show = el("button", "", "Show TOTP secret");
	show.type = "button";
	show.setAttribute("data-testid", "helm-show-secret");
	row.appendChild(show);
	d.appendChild(row);
	var secretBox = el("div");
	d.appendChild(secretBox);
	show.onclick = function () { helmReveal(secretBox, show); };
	d.appendChild(el("h2", "", "Paired devices"));
	var devs = el("div");
	devs.id = "helmdevs";
	d.appendChild(devs);
	var acts = el("div", "acts");
	var close = el("button", "", "Close");
	close.type = "button";
	close.onclick = function () { d.close(); d.remove(); };
	acts.appendChild(close);
	d.appendChild(acts);
	d.addEventListener("close", function () { if (d.parentNode) d.remove(); });
	document.body.appendChild(d);
	if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", "");
	renderHelm();
	helmLoad().catch(function () { notify("brij isn't answering"); });
}
if ($("helmbtn")) $("helmbtn").addEventListener("click", openHelm);
`;
