Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
// src-www/src/iobroker/backend.ts
/** Normalises a value to 0…1: booleans and on/off strings to 0/1, numbers relative to [min, max]. */
function normalizeValue(val, min = 0, max = 1) {
	if (val === null || val === void 0) return 0;
	if (typeof val === "boolean") return val ? 1 : 0;
	if (typeof val === "string") {
		const s = val.trim().toLowerCase();
		if ([
			"true",
			"on",
			"an",
			"ein",
			"open",
			"offen"
		].includes(s)) return 1;
		if ([
			"false",
			"off",
			"aus",
			"closed",
			"zu",
			""
		].includes(s)) return 0;
		const n = parseFloat(s.replace(",", "."));
		return Number.isFinite(n) ? clamp01((n - min) / (max - min || 1)) : 0;
	}
	return clamp01((val - min) / (max - min || 1));
}
var clamp01 = (v) => Math.min(1, Math.max(0, v));
function isTruthy(val) {
	return normalizeValue(val) > 0;
}
/** ioBroker names may be plain strings or translation objects. */
function objectName(name, fallback) {
	if (typeof name === "string") return name || fallback;
	if (name && typeof name === "object") {
		const n = name;
		return n.de || n.en || Object.values(n)[0] || fallback;
	}
	return fallback;
}
// src-www/src/iobroker/objectInfo.ts
/** Every state with its name, room/function enums and the device (or channel) above it. */
function datapointsFromObjects({ states, channels, devices, rooms, functions }) {
	const parentNames = {
		...channels,
		...devices
	};
	const membership = (enums) => {
		const map = /* @__PURE__ */ new Map();
		for (const e of Object.values(enums)) {
			const name = objectName(e.common?.name, e._id.split(".").pop());
			for (const m of e.common?.members ?? []) map.set(m, [...map.get(m) ?? [], name]);
		}
		return map;
	};
	const roomMap = membership(rooms);
	const fnMap = membership(functions);
	/** enums are usually assigned to a channel or device: walk up the id. */
	const lookup = (map, id) => {
		const parts = id.split(".");
		while (parts.length > 2) {
			const hit = map.get(parts.join("."));
			if (hit) return hit;
			parts.pop();
		}
		return [];
	};
	/** The nearest device above the datapoint, else the nearest channel. */
	const deviceOf = (id) => {
		const parts = id.split(".").slice(0, -1);
		let channel;
		for (let n = parts.length; n > 2; n--) {
			const pid = parts.slice(0, n).join(".");
			if (devices[pid]) return {
				deviceId: pid,
				device: objectName(devices[pid].common?.name, pid.split(".").pop())
			};
			if (!channel && channels[pid]) channel = pid;
		}
		return channel ? {
			deviceId: channel,
			device: objectName(channels[channel].common?.name, channel.split(".").pop())
		} : {};
	};
	return Object.values(states).map((o) => {
		const c = o.common ?? {};
		let name = objectName(c.name, "");
		if (!name) {
			const parent = parentNames[o._id.split(".").slice(0, -1).join(".")];
			name = parent ? `${objectName(parent.common?.name, "")} ${o._id.split(".").pop()}` : o._id.split(".").pop();
		}
		return {
			id: o._id,
			name,
			role: c.role,
			type: c.type,
			unit: c.unit,
			write: c.write !== false,
			min: c.min,
			max: c.max,
			rooms: lookup(roomMap, o._id),
			functions: lookup(fnMap, o._id),
			...deviceOf(o._id)
		};
	});
}
/** The adapter instances (system.adapter.*). */
function instancesFromObjects(objs) {
	return Object.values(objs).map((o) => ({
		id: o._id.replace(/^system\.adapter\./, ""),
		name: objectName(o.common?.titleLang ?? o.common?.title ?? o.common?.name, o._id.replace(/^system\.adapter\./, "")),
		enabled: !!o.common?.enabled,
		mode: String(o.common?.mode ?? "daemon"),
		...typeof o.common?.type === "string" ? { type: o.common.type } : {}
	}));
}
// src-www/src/model/robot.ts
/** The device a Dreame position datapoint belongs to: "dreame.0.123456.map.robot" → "dreame.0.123456". */
function dreameDevice(stateId) {
	const m = /^(dreame\.\d+\.[^.]+)\./.exec(stateId.trim());
	return m ? m[1] : null;
}
/** Dreame status numbers (status.status), as the robot reports them. */
var DREAME_STATUS = {
	0: "Bereit",
	1: "Pausiert",
	2: "Saugt",
	3: "Fährt zur Station",
	4: "Saugt Bereich",
	5: "Saugt Kanten",
	6: "Lädt",
	7: "Update",
	10: "Aus",
	12: "Fehler",
	13: "Fernsteuerung",
	14: "Schläft",
	17: "Bereit",
	18: "Saugt Räume",
	19: "Saugt Zone",
	20: "Saugt Stelle",
	21: "Kartiert",
	22: "Fährt Route",
	23: "Fährt zum Ziel",
	24: "Saugt"
};
/** The status as text: the datapoint's value list (common.states) first, then the Dreame list, else the value itself. */
function robotStatusText(v, states, dreame = false) {
	if (v === void 0 || v === null || v === "") return null;
	const named = states?.[String(v)];
	if (named) return named;
	const n = typeof v === "number" ? v : Number(v);
	if (dreame && Number.isFinite(n) && DREAME_STATUS[n]) return DREAME_STATUS[n];
	return String(v);
}
/** Dreame error codes (status.error, MIoT 2-2) with the Dreame adapter's German texts – for datapoints without a value list. */
var DREAME_ERRORS = {
	1: "Absturzsensor",
	2: "Absturzkante erkannt",
	3: "Stoßsensor",
	4: "Gestensensor",
	5: "Stoßsensor klemmt",
	6: "Absturzsensor klemmt",
	7: "Optischer Flusssensor",
	8: "Staubbehälter",
	9: "Wassertank / Staubbehälter",
	10: "Wassertank leer",
	11: "Staubbehälter voll",
	12: "Hauptbürste",
	13: "Seitenbürste",
	14: "Lüfter",
	15: "Motor linkes Rad",
	16: "Motor rechtes Rad",
	17: "Beim Drehen blockiert",
	18: "Beim Fahren blockiert",
	19: "Ladestation nicht gefunden",
	20: "Akku schwach",
	21: "Ladefehler",
	22: "Fehler Akkustand",
	23: "Interner Heartbeat-Fehler",
	24: "Kamera verdeckt",
	25: "Roboter wurde bewegt",
	26: "Optischer Flusssensor verdeckt",
	27: "Infrarotsensor verdeckt",
	28: "Keine Stromversorgung an der Station",
	29: "Akkufehler",
	30: "Fehler Lüfterdrehzahl",
	31: "Drehzahl linkes Rad",
	32: "Drehzahl rechtes Rad",
	33: "BMI055-Beschleunigungssensor",
	34: "BMI055-Gyroskop",
	35: "XV7001-Gyroskop",
	36: "Magnetsensor links",
	37: "Magnetsensor rechts",
	38: "Fehler optischer Fluss",
	39: "Fehler Infrarotsensor",
	40: "Kamerafehler",
	41: "Starkes Magnetfeld",
	42: "Wasserpumpe",
	43: "RTC-Uhrenfehler",
	44: "Taste klemmt",
	45: "Fehler Spannungsschiene P3V3",
	46: "Kamera inaktiv",
	47: "Roboter steckt fest",
	48: "Fehler LDS-Lasersensor",
	49: "LDS-Stoßsensor",
	50: "Wasserpumpe (2)",
	51: "Filter verstopft",
	54: "Kantensensor",
	55: "Teppicherkennung",
	56: "Lasersensor",
	57: "Kantensensor (2)",
	58: "Ultraschallsensor",
	59: "Sperrzone erreicht",
	61: "Weg blockiert",
	62: "Weg blockiert (2)",
	63: "Roboter steckt fest (2)",
	64: "Roboter steckt fest (3)",
	65: "Sperrbereich",
	66: "Sperrbereich (2)",
	67: "Sperrbereich (3)",
	68: "Wischpad entfernen",
	69: "Wischpad entfernt",
	70: "Wischpad entfernt (2)",
	71: "Wischpad dreht nicht",
	72: "Wischpad dreht nicht (2)",
	74: "Wischpad-Montage fehlgeschlagen",
	75: "Abgeschaltet: Akku leer",
	76: "Schmutzwassertank nicht eingesetzt",
	78: "Roboter in ausgeblendetem Raum",
	101: "Staubbeutel voll",
	102: "Staubbehälterklappe offen",
	103: "Staubbehälterklappe offen (2)",
	104: "Staubbeutel voll (2)",
	105: "Frischwassertank",
	106: "Schmutzwassertank",
	107: "Frischwassertank leer",
	108: "Schmutzwassertank (2)",
	109: "Schmutzwassertank verstopft",
	110: "Schmutzwasserpumpe",
	111: "Wischpad",
	112: "Wischpad nass",
	114: "Wischpad reinigen",
	116: "Frischwasserstand niedrig",
	117: "Station getrennt",
	118: "Schmutzwassertank voll",
	119: "Wasserstand Waschbrett",
	120: "Kein Wischpad in der Station",
	121: "Staubbeutel voll",
	122: "Unbekannte Warnung (2)",
	123: "Selbsttest fehlgeschlagen",
	124: "Waschbrett funktioniert nicht",
	1e3: "Rückkehr zur Ladestation fehlgeschlagen"
};
/** Dreame status numbers while the robot is actively cleaning (an error left in the error datapoint is over then). */
var DREAME_CLEANING = /* @__PURE__ */ new Set([
	2,
	4,
	5,
	18,
	19,
	20,
	22,
	23,
	24,
	25
]);
var NO_ERROR = /^(0|-1|no[\s_-]?error|noerror|kein(e)? fehler|none|ok|false|null)$/i;
/** A robot's error datapoint: the one set, else the Dreame adapter's status.error next to a Dreame status datapoint. */
function robotErrorId(b) {
	if (b.errorId) return b.errorId;
	const d = b.statusId ? dreameDevice(b.statusId) : null;
	return d ? `${d}.status.error` : void 0;
}
/**
* The robot's error as text, or null when there is none (0, "no error" …).
* The value list (common.states) names codes first, then the Dreame list; a text value is taken as it is.
* While the status says it is cleaning again, an error left in the datapoint is over.
*/
function robotFaultText(v, states, dreame = false, status) {
	if (v === void 0 || v === null || v === "" || v === false) return null;
	const s = String(v).trim();
	if (!s || NO_ERROR.test(s)) return null;
	if (dreame && DREAME_CLEANING.has(Number(status))) return null;
	const named = states?.[s];
	if (named) return NO_ERROR.test(named.trim()) ? null : named;
	const n = Number(s);
	if (Number.isFinite(n)) return dreame ? DREAME_ERRORS[n] ?? `Fehler ${n}` : `Fehler ${n}`;
	return s;
}
// src-www/src/model/unraid.ts
var DISK_GROUPS = {
	disks: "disk",
	parities: "parity",
	caches: "cache"
};
var COMMANDS = [
	"start",
	"stop",
	"restart",
	"pause",
	"resume",
	"update",
	"reboot",
	"forceStop",
	"reset"
];
/** The unraid adapter instances that have datapoints ("unraid.0", …). */
function unraidInstances(ids) {
	const out = /* @__PURE__ */ new Set();
	for (const id of ids) {
		const m = /^(unraid\.\d+)\./.exec(id);
		if (m) out.add(m[1]);
	}
	return [...out].sort();
}
/** The server of an instance from the ids of all datapoints. */
function unraidServer(ids, instance) {
	const pre = `${instance}.`;
	const disks = /* @__PURE__ */ new Map();
	const containers = /* @__PURE__ */ new Map();
	const vms = /* @__PURE__ */ new Map();
	const has = /* @__PURE__ */ new Set();
	for (const id of ids) {
		if (!id.startsWith(pre)) continue;
		const rest = id.slice(pre.length);
		has.add(rest);
		let m = /^array\.(disks|parities|caches)\.([^.]+)\.([^.]+)$/.exec(rest);
		if (m && m[2] !== "count") {
			const base = `${pre}array.${m[1]}.${m[2]}`;
			if (!disks.has(base)) disks.set(base, {
				base,
				kind: DISK_GROUPS[m[1]],
				idx: m[2]
			});
			continue;
		}
		m = /^docker\.containers\.([^.]+)\.(.+)$/.exec(rest);
		if (m) {
			const base = `${pre}docker.containers.${m[1]}`;
			const c = containers.get(base) ?? {
				base,
				key: m[1],
				commands: {}
			};
			containers.set(base, c);
			const cmd = /^commands\.(\w+)$/.exec(m[2])?.[1];
			if (cmd && COMMANDS.includes(cmd)) c.commands[cmd] = id;
			continue;
		}
		m = /^vms\.([^.]+)\.(.+)$/.exec(rest);
		if (m && m[1] !== "list") {
			const base = `${pre}vms.${m[1]}`;
			const v = vms.get(base) ?? {
				base,
				key: m[1],
				commands: {}
			};
			vms.set(base, v);
			const cmd = /^commands\.(\w+)$/.exec(m[2])?.[1];
			if (cmd && COMMANDS.includes(cmd)) v.commands[cmd] = id;
		}
	}
	const order = {
		parity: 0,
		disk: 1,
		cache: 2
	};
	const num = (s) => /^\d+$/.test(s) ? Number(s) : Number.MAX_SAFE_INTEGER;
	return {
		instance,
		disks: [...disks.values()].sort((a, b) => order[a.kind] - order[b.kind] || num(a.idx) - num(b.idx) || a.idx.localeCompare(b.idx)),
		containers: [...containers.values()].sort((a, b) => a.key.localeCompare(b.key, "de")),
		vms: [...vms.values()].sort((a, b) => a.key.localeCompare(b.key, "de")),
		has
	};
}
function num(v) {
	if (typeof v === "number") return Number.isFinite(v) ? v : void 0;
	if (typeof v === "string" && v.trim() !== "") {
		const n = Number(v.replace(",", "."));
		return Number.isFinite(n) ? n : void 0;
	}
}
/** A disk's name: the adapter's ("disk1", "parity", "cache") or one from kind and index. */
function diskName(d, name) {
	if (typeof name === "string" && name.trim()) return name.trim();
	return d.kind === "parity" ? `Parität ${Number(d.idx) + 1 || d.idx}` : d.kind === "cache" ? `Cache ${d.idx}` : `Disk ${d.idx}`;
}
/** DISK_OK = fine, DISK_NP (not present) = no disk in the slot, the rest (DISK_DSBL, DISK_INVALID, DISK_WRONG …) is a fault. */
function diskStatusHealth(status) {
	const s = typeof status === "string" ? status.trim().toUpperCase() : "";
	if (!s || s === "DISK_OK") return "ok";
	if (s === "DISK_NP" || s === "DISK_NP_DSBL") return "missing";
	if (s === "DISK_NEW" || s === "DISK_NP_MISSING") return "warn";
	return "bad";
}
/** German text of a disk status. */
function diskStatusText(status) {
	const s = typeof status === "string" ? status.trim().toUpperCase() : "";
	return {
		DISK_OK: "in Ordnung",
		DISK_NP: "nicht vorhanden",
		DISK_NP_DSBL: "nicht vorhanden (deaktiviert)",
		DISK_NP_MISSING: "fehlt",
		DISK_DSBL: "deaktiviert (emuliert)",
		DISK_DSBL_NEW: "deaktiviert, neue Platte",
		DISK_INVALID: "ungültig",
		DISK_WRONG: "falsche Platte",
		DISK_NEW: "neue Platte"
	}[s] ?? (s ? s.replace(/^DISK_/, "").toLowerCase() : "–");
}
/** Disk temperature against its limits (Unraid's defaults 45 / 55 °C for spinning disks when the adapter has none). */
function diskTempLevel(temp, warning, critical) {
	if (temp === void 0 || temp <= 0) return "ok";
	return temp >= (critical && critical > 0 ? critical : 55) ? "hot" : temp >= (warning && warning > 0 ? warning : 45) ? "warn" : "ok";
}
/** "STARTED" → läuft; the rest (STOPPED, NEW_ARRAY, DISABLE_DISK …) as text. */
function arrayStateText(v) {
	const s = typeof v === "string" ? v.trim().toUpperCase() : "";
	if (!s) return {
		ok: true,
		text: "–"
	};
	if (s === "STARTED") return {
		ok: true,
		text: "gestartet"
	};
	return {
		ok: false,
		text: {
			STOPPED: "gestoppt",
			NEW_ARRAY: "neues Array",
			RECON_DISK: "Platte wird wiederhergestellt",
			DISABLE_DISK: "Platte deaktiviert",
			SWAP_DSBL: "Tausch einer deaktivierten Platte",
			INVALID_EXPANSION: "ungültige Erweiterung",
			PARITY_NOT_BIGGEST: "Parität nicht die größte Platte",
			TOO_MANY_MISSING_DISKS: "zu viele fehlende Platten",
			NEW_DISK_TOO_SMALL: "neue Platte zu klein",
			NO_DATA_DISKS: "keine Datenplatten"
		}[s] ?? s.toLowerCase().replace(/_/g, " ")
	};
}
/** What is wrong: faulty disks, hot disks, disk errors, parity errors, an array not started, unread alerts. */
function unraidProblems(s, values, serverName) {
	const pre = `${s.instance}.`;
	const get = (path) => values[pre + path];
	const title = (what) => `${serverName || "Unraid"}: ${what}`;
	const out = [];
	const arr = arrayStateText(get("array.state"));
	if (!arr.ok) out.push({
		key: `unraid:${s.instance}:array`,
		title: title("Array"),
		detail: `Array ${arr.text}`
	});
	for (const d of s.disks) {
		const name = diskName(d, values[`${d.base}.name`]);
		const st = values[`${d.base}.status`];
		const h = diskStatusHealth(st);
		if (h === "bad" || h === "warn") out.push({
			key: `unraid:${d.base}:status`,
			title: title(name),
			detail: `Platte ${diskStatusText(st)}`
		});
		const temp = num(values[`${d.base}.temp`]);
		if (diskTempLevel(temp, num(values[`${d.base}.warning`]), num(values[`${d.base}.critical`])) === "hot") out.push({
			key: `unraid:${d.base}:temp`,
			title: title(name),
			detail: `Zu heiß: ${Math.round(temp)} °C`
		});
		const errors = num(values[`${d.base}.numErrors`]);
		if (errors && errors > 0) out.push({
			key: `unraid:${d.base}:errors`,
			title: title(name),
			detail: `${errors} Lese-/Schreibfehler`
		});
	}
	const pErr = num(get("array.parityCheck.errors"));
	if (pErr && pErr > 0) out.push({
		key: `unraid:${s.instance}:parity`,
		title: title("Paritätsprüfung"),
		detail: `${pErr} Fehler gefunden`
	});
	const alerts = num(get("notifications.unread.alert"));
	if (alerts && alerts > 0) out.push({
		key: `unraid:${s.instance}:alerts`,
		title: title("Meldungen"),
		detail: `${alerts} ungelesene Warnung${alerts === 1 ? "" : "en"} (Alert)`
	});
	return out;
}
/** The datapoint a problem comes from (for "since when" and the system plan). */
function unraidProblemSource(key, instance) {
	const m = /^unraid:(.+):(\w+)$/.exec(key);
	if (!m) return `${instance}.array.state`;
	const [, where, what] = m;
	if (where === instance) return `${instance}.${what === "array" ? "array.state" : what === "parity" ? "array.parityCheck.errors" : "notifications.unread.alert"}`;
	return `${where}.${what === "temp" ? "temp" : what === "errors" ? "numErrors" : "status"}`;
}
// src-www/src/model/energy.ts
/** The power datapoints: the free list, or those of the single fields of older projects. */
function energyPoints(c) {
	if (!c) return [];
	if (c.points) return c.points;
	const out = [];
	if (c.pvPower) out.push({
		id: "pv",
		kind: "pv",
		stateId: c.pvPower
	});
	if (c.gridPower) out.push({
		id: "grid",
		kind: "grid",
		stateId: c.gridPower,
		invert: c.invertGrid || void 0
	});
	if (c.batteryPower || c.batterySoc) out.push({
		id: "battery",
		kind: "battery",
		stateId: c.batteryPower,
		socId: c.batterySoc,
		invert: c.invertBattery || void 0
	});
	if (c.housePower) out.push({
		id: "house",
		kind: "house",
		stateId: c.housePower
	});
	return out;
}
/** State-of-charge datapoints (not device batteries for the system status). */
var energySocIds = (c) => energyPoints(c).flatMap((p) => p.kind === "battery" && p.socId ? [p.socId] : []);
// src-www/src/model/health.ts
/**
* Status datapoints entered by hand at the system plan's device and host nodes:
* reported like the ones found automatically (unless one of those reads the same datapoint).
*/
function planSources(nodes, auto) {
	const taken = new Set(auto.map((s) => s.id));
	const out = [];
	for (const n of nodes) {
		if (n.kind !== "device" && n.kind !== "host" || !n.stateId || n.noReport || taken.has(n.stateId)) continue;
		taken.add(n.stateId);
		out.push({
			id: n.stateId,
			kind: "plan",
			title: n.label?.trim() || (n.kind === "host" ? "Host" : "Gerät"),
			...n.invert ? { invert: true } : {}
		});
	}
	return out;
}
/**
* Marks acknowledged problems. An acknowledgement holds for the occurrence it was
* given for: when the problem goes away and comes back, it is open again.
*/
function applyAcks(problems, acks) {
	return problems.map((p) => {
		const a = acks[p.key];
		return a && (p.since ?? 0) <= a.since ? {
			...p,
			acked: true
		} : p;
	});
}
/** Acknowledgements without the old ones. */
function pruneAcks(acks, now = Date.now()) {
	return Object.fromEntries(Object.entries(acks).filter(([, a]) => a && typeof a.at === "number" && now - a.at < 2592e6));
}
/** A problem must last this long before it is reported. */
var HEALTH_GRACE = 12e4;
/** Longest waiting time that can be set (minutes): one week. */
var MAX_DELAY_MIN = 10080;
/** How long (ms) a problem of this kind must last before it is reported. */
function kindDelay(settings, kind) {
	const min = settings.delay?.[kind];
	return typeof min === "number" && Number.isFinite(min) ? Math.max(0, Math.min(MAX_DELAY_MIN, min)) * 6e4 : HEALTH_GRACE;
}
var DW = /^device-watcher\.\d+\./;
var INSTANCE_CONNECTION = /^([^.]+\.\d+)\.info\.connection$/;
var lastPart = (id) => id.split(".").pop() ?? id;
/** The device name without the datapoint's own words ("Stehlampe erreichbar" → device name when known). */
function titleOf(dp) {
	return dp.device || dp.name || lastPart(dp.id);
}
/** Classifies a datapoint as a problem source (null when it tells nothing about problems). */
function sourceKind(dp) {
	const role = (dp.role ?? "").toLowerCase();
	const last = lastPart(dp.id).toUpperCase();
	if (dp.id.startsWith("system.")) return null;
	if (last.includes("STICKY") || role.includes("sticky")) return null;
	if (role === "indicator.unreach" || role === "indicator.maintenance.unreach" || last === "UNREACH") return "unreach";
	if (role === "indicator.lowbat" || role === "indicator.maintenance.lowbat" || last === "LOWBAT" || last === "LOW_BAT") return "lowbat";
	if ((role === "indicator.reachable" || role === "indicator.connected") && !INSTANCE_CONNECTION.test(dp.id)) return "reachable";
	if (role === "value.battery" && (!dp.unit || dp.unit === "%") && dp.type !== "boolean") return "battery";
	return null;
}
/**
* Whether an instance's info.connection says "connected". Usually true/false;
* the MQTT broker (and a few others) write the list of connected clients as
* text instead – any such text means connected.
*/
function connectionOk(v) {
	if (typeof v !== "string") return isTruthy(v);
	const s = v.trim().toLowerCase();
	if ([
		"",
		"false",
		"0",
		"off",
		"aus",
		"no",
		"none",
		"disconnected",
		"not connected"
	].includes(s)) return false;
	return true;
}
/** All problem sources among the datapoints and adapter instances. */
function healthSources(datapoints, instances, opts = {}) {
	const exclude = new Set(opts.exclude ?? []);
	const ids = new Set(datapoints.map((d) => d.id));
	const out = [];
	for (const i of instances) {
		if (!i.enabled || i.mode !== "daemon") continue;
		out.push({
			id: `system.adapter.${i.id}.alive`,
			kind: "alive",
			title: i.name || i.id,
			instance: i.id
		});
		const conn = `${i.id}.info.connection`;
		if (ids.has(conn)) out.push({
			id: conn,
			kind: "connection",
			title: i.name || i.id,
			instance: i.id
		});
	}
	const watcher = datapoints.filter((d) => DW.test(d.id));
	const dwOffline = watcher.find((d) => lastPart(d.id) === "offlineList");
	const dwBattery = watcher.find((d) => lastPart(d.id) === "lowBatteryList");
	if (dwOffline) out.push({
		id: dwOffline.id,
		kind: "dwOffline",
		title: "Device-Watcher"
	});
	if (dwBattery) out.push({
		id: dwBattery.id,
		kind: "dwBattery",
		title: "Device-Watcher"
	});
	for (const dp of datapoints) {
		if (exclude.has(dp.id) || DW.test(dp.id)) continue;
		const kind = sourceKind(dp);
		if (!kind) continue;
		if (dwOffline && (kind === "unreach" || kind === "reachable")) continue;
		if (dwBattery && (kind === "lowbat" || kind === "battery")) continue;
		out.push({
			id: dp.id,
			kind,
			title: titleOf(dp),
			room: dp.rooms[0],
			deviceId: dp.deviceId
		});
	}
	const allIds = datapoints.map((d) => d.id);
	for (const inst of unraidInstances(allIds)) {
		const server = unraidServer(allIds, inst);
		const pre = `${inst}.`;
		const extra = [...[
			"server.name",
			"array.state",
			"array.parityCheck.errors",
			"notifications.unread.alert"
		].filter((f) => server.has.has(f)).map((f) => pre + f), ...server.disks.flatMap((d) => [
			"name",
			"status",
			"temp",
			"warning",
			"critical",
			"numErrors"
		].map((f) => `${d.base}.${f}`)).filter((id) => ids.has(id))];
		if (extra.length) out.push({
			id: extra[0],
			kind: "unraid",
			title: "Unraid",
			instance: inst,
			extraIds: extra
		});
	}
	for (const r of opts.robots ?? []) {
		if (r.errorId) out.push({
			id: r.errorId,
			kind: "robotError",
			title: r.title,
			room: r.room,
			dreame: r.dreame,
			statusId: r.statusId
		});
		out.push({
			id: r.statusId,
			kind: "robot",
			title: r.title,
			room: r.room,
			dreame: r.dreame
		});
	}
	return out;
}
/** Which problem kind a source reports. */
var SOURCE_PROBLEM = {
	plan: "offline",
	alive: "adapter",
	connection: "adapter",
	unreach: "offline",
	reachable: "offline",
	dwOffline: "offline",
	lowbat: "battery",
	battery: "battery",
	dwBattery: "battery",
	robot: "error",
	robotError: "error",
	unraid: "error"
};
/** Whether a problem kind is reported with these settings. */
var kindEnabled = (settings, kind) => !settings.kinds || settings.kinds.includes(kind);
var OK_WORDS = /* @__PURE__ */ new Set([
	"true",
	"on",
	"an",
	"ein",
	"ok",
	"online",
	"connected",
	"verbunden",
	"up",
	"running",
	"läuft",
	"alive",
	"ready",
	"reachable",
	"erreichbar",
	"started",
	"active",
	"aktiv"
]);
var FAULT_WORDS = /* @__PURE__ */ new Set([
	"false",
	"off",
	"aus",
	"offline",
	"disconnected",
	"getrennt",
	"down",
	"error",
	"fehler",
	"failed",
	"fault",
	"stopped",
	"dead",
	"unreachable",
	"nicht erreichbar",
	"inactive",
	"inaktiv",
	"unknown",
	"n/a"
]);
/** A status datapoint: truthy = fine (unless inverted); the value shown when it is not a plain yes/no. */
function datapointStatus(v, invert) {
	if (!v || v.val === null || v.val === void 0) return {
		status: "unknown",
		text: "kein Wert"
	};
	const val = v.val;
	let good;
	let plain = true;
	if (typeof val === "string") {
		const s = val.trim().toLowerCase();
		if (FAULT_WORDS.has(s)) good = false;
		else if (OK_WORDS.has(s)) good = true;
		else if (s !== "" && Number.isFinite(Number(s.replace(",", ".")))) good = Number(s.replace(",", ".")) > 0;
		else good = s !== "";
		plain = s === "true" || s === "false";
	} else good = isTruthy(val);
	const ok = good !== !!invert;
	return {
		status: ok ? "ok" : "error",
		text: plain ? ok ? "ok" : "gestört" : String(val)
	};
}
/** Words of a status text that tell the device is not reachable (else it is reported as a device fault). */
var OFFLINE_WORDS = /^(false|off|aus|offline|disconnected|getrennt|down|dead|unreachable|nicht erreichbar|inactive|inaktiv|gestört)$/i;
var KIND_ORDER = {
	adapter: 0,
	offline: 1,
	battery: 2,
	error: 3
};
/** The current problems, from the sources' values. */
function healthProblems(sources, values, settings = {}, now = Date.now()) {
	const limit = settings.battery ?? 20;
	const ignore = new Set(settings.ignore ?? []);
	const found = /* @__PURE__ */ new Map();
	const add = (p, s) => {
		const since = p.since ?? s.lc ?? s.ts;
		if (since && now - since < kindDelay(settings, p.kind)) return;
		if (ignore.has(p.key) || found.has(p.key)) return;
		found.set(p.key, {
			...p,
			since
		});
	};
	const stopped = /* @__PURE__ */ new Set();
	const ordered = [...sources].sort((a, b) => Number(b.kind === "alive") - Number(a.kind === "alive"));
	for (const src of ordered) {
		if (src.kind !== "plan" && !kindEnabled(settings, SOURCE_PROBLEM[src.kind])) continue;
		const s = values[src.id];
		if (!s) continue;
		const v = s.val;
		const device = src.deviceId ?? src.id;
		const base = {
			title: src.title,
			room: src.room,
			deviceId: src.deviceId,
			sourceId: src.id
		};
		switch (src.kind) {
			case "plan": {
				const st = datapointStatus(s, src.invert);
				if (st.status !== "error") break;
				const kind = OFFLINE_WORDS.test(st.text) ? "offline" : "error";
				if (!kindEnabled(settings, kind)) break;
				const detail = st.text === "gestört" ? kind === "offline" ? "Nicht erreichbar" : "Meldet eine Störung" : kind === "offline" ? "Nicht erreichbar" : `Status: ${st.text}`;
				add({
					...base,
					key: `${kind}:plan:${src.id}`,
					kind,
					detail
				}, s);
				break;
			}
			case "alive":
				if (v === null || isTruthy(v)) break;
				stopped.add(src.instance);
				add({
					...base,
					key: `adapter:${src.instance}`,
					kind: "adapter",
					title: `${src.title} (${src.instance})`,
					detail: "Adapter läuft nicht"
				}, s);
				break;
			case "connection":
				if (v === null || connectionOk(v) || stopped.has(src.instance)) break;
				add({
					...base,
					key: `connection:${src.instance}`,
					kind: "adapter",
					title: `${src.title} (${src.instance})`,
					detail: "Keine Verbindung zum Gerät/Dienst"
				}, s);
				break;
			case "unreach":
				if (isTruthy(v)) add({
					...base,
					key: `offline:${device}`,
					kind: "offline",
					detail: "Nicht erreichbar"
				}, s);
				break;
			case "reachable":
				if (v !== null && !isTruthy(v)) add({
					...base,
					key: `offline:${device}`,
					kind: "offline",
					detail: "Nicht erreichbar"
				}, s);
				break;
			case "lowbat":
				if (isTruthy(v)) add({
					...base,
					key: `battery:${device}`,
					kind: "battery",
					detail: "Batterie schwach"
				}, s);
				break;
			case "battery": {
				const n = typeof v === "number" ? v : typeof v === "string" ? parseFloat(v) : NaN;
				if (Number.isFinite(n) && n < limit) add({
					...base,
					key: `battery:${device}`,
					kind: "battery",
					detail: `Batterie ${Math.round(n)} %`
				}, s);
				break;
			}
			case "robot": {
				const text = robotError(v, src.dreame);
				if (text) add({
					...base,
					key: robotKey(src.id),
					kind: "error",
					detail: text
				}, s);
				break;
			}
			case "robotError": {
				const text = robotFaultText(v, null, src.dreame, src.statusId ? values[src.statusId]?.val : void 0);
				if (text) add({
					...base,
					key: robotKey(src.statusId ?? src.id),
					kind: "error",
					detail: text
				}, s);
				break;
			}
			case "unraid": {
				const ids = src.extraIds ?? [src.id];
				const server = unraidServer(ids, src.instance);
				const vals = {};
				for (const id of ids) vals[id] = values[id]?.val;
				const name = vals[`${src.instance}.server.name`];
				for (const p of unraidProblems(server, vals, typeof name === "string" ? name : void 0)) {
					const at = unraidProblemSource(p.key, src.instance);
					add({
						key: p.key,
						kind: "error",
						title: p.title,
						detail: p.detail,
						sourceId: at
					}, values[at] ?? s);
				}
				break;
			}
			case "dwOffline":
				for (const e of watcherList(v)) add({
					key: `offline:dw:${e.name}`,
					kind: "offline",
					title: e.name,
					detail: e.detail || "Nicht erreichbar",
					room: e.room,
					sourceId: src.id
				}, {
					...s,
					ts: 0,
					lc: 0
				});
				break;
			case "dwBattery": for (const e of watcherList(v)) add({
				key: `battery:dw:${e.name}`,
				kind: "battery",
				title: e.name,
				detail: e.detail ? `Batterie ${e.detail}` : "Batterie schwach",
				room: e.room,
				sourceId: src.id
			}, {
				...s,
				ts: 0,
				lc: 0
			});
		}
	}
	return [...found.values()].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.title.localeCompare(b.title, "de"));
}
/** One problem per robot: keyed by the Dreame device (several objects may show the same robot), else by its status datapoint. */
var robotKey = (statusId) => `error:${dreameDevice(statusId) ?? statusId}`;
/** The robot's status as an error text, or null when it is fine. */
function robotError(v, dreame) {
	if (v === void 0 || v === null || v === "") return null;
	if (dreame && Number(v) === 12) return "Meldet einen Fehler";
	const text = robotStatusText(v, null, dreame) ?? "";
	return /fehler|error|stuck|festgefahren/i.test(text) ? text : null;
}
/** Entries of a Device-Watcher list (JSON array of objects). */
function watcherList(v) {
	if (typeof v !== "string" || !v.trim()) return [];
	let arr;
	try {
		arr = JSON.parse(v);
	} catch {
		return [];
	}
	if (!Array.isArray(arr)) return [];
	const out = [];
	for (const e of arr) {
		if (!e || typeof e !== "object") continue;
		const o = e;
		const name = String(o.Device ?? o.device ?? o.Name ?? o.name ?? "").trim();
		if (!name || name === "--none--") continue;
		const detail = o.Battery ?? o.battery ?? o["Last contact"] ?? o.lastContact;
		const adapter = o.Adapter ?? o.adapter;
		out.push({
			name: adapter ? `${name} (${adapter})` : name,
			...detail !== void 0 && detail !== "" ? { detail: String(detail) } : {},
			...typeof o.Room === "string" && o.Room ? { room: o.Room } : {}
		});
	}
	return out;
}
/** Robots and batteries of the project that are not device batteries (energy storage, robots). */
function healthOptions(p) {
	const robots = [];
	const exclude = [];
	exclude.push(...energySocIds(p.style?.energy));
	for (const f of p.floors ?? []) for (const o of Object.values(f.objects ?? {})) for (const b of o.behaviors ?? []) {
		if (b.type !== "robot") continue;
		if (b.statusId) robots.push({
			statusId: b.statusId,
			errorId: robotErrorId(b),
			title: o.name || "Saugroboter",
			dreame: !!dreameDevice(b.statusId)
		});
		if (b.batteryId) exclude.push(b.batteryId);
	}
	return {
		robots,
		exclude
	};
}
// src-www/src/model/notifications.ts
var STATUS_LOOK = {
	adapter: {
		icon: "🧩",
		level: "alarm"
	},
	offline: {
		icon: "📡",
		level: "warn"
	},
	battery: {
		icon: "🪫",
		level: "warn"
	},
	error: {
		icon: "⚠️",
		level: "alarm"
	}
};
function statusNotification(p, solved = false) {
	const occurrence = `${p.key}:${p.since ?? 0}`;
	if (solved) return {
		title: p.title,
		text: `Wieder in Ordnung (war: ${p.detail})`,
		level: "info",
		icon: "✅",
		dedupe: `status-solved:${occurrence}`
	};
	return {
		title: p.title,
		text: [p.detail, p.room].filter(Boolean).join(" · "),
		level: STATUS_LOOK[p.kind].level,
		icon: STATUS_LOOK[p.kind].icon,
		dedupe: `status:${occurrence}`,
		...p.since ? { since: p.since } : {}
	};
}
var NODE_KINDS = {
	host: {
		label: "Host / Gateway",
		icon: "🖥",
		w: 8,
		h: 3
	},
	adapter: {
		label: "Adapter-Instanz",
		icon: "🧩",
		w: 8,
		h: 3
	},
	device: {
		label: "Gerät",
		icon: "📟",
		w: 8,
		h: 3
	},
	group: {
		label: "Gerätegruppe",
		icon: "🗂",
		w: 8,
		h: 3
	},
	widget: {
		label: "Widget",
		icon: "🔲",
		w: 5,
		h: 4
	},
	label: {
		label: "Beschriftung",
		icon: "T",
		w: 8,
		h: 2
	}
};
var under = (id, prefix) => !!id && (id === prefix || id.startsWith(`${prefix}.`));
/** Node kinds whose problems come from the system status. */
var REPORTING_KINDS = /* @__PURE__ */ new Set([
	"adapter",
	"device",
	"group"
]);
/** The unraid instance an Unraid widget in the plan watches (null for other nodes). */
function unraidWidgetInstance(n) {
	return n.kind === "widget" && n.item?.kind === "unraid" ? n.item.unraidInstance || "unraid.0" : null;
}
/**
* Nodes whose problems are reported and counted: adapter, device and group nodes, and
* Unraid widgets (their server's problems, like a group node of the instance).
*/
function reportsProblems(n) {
	return REPORTING_KINDS.has(n.kind) || !!unraidWidgetInstance(n);
}
/** Whether a problem belongs to a node (the problems the node shows). */
function nodeCovers(n, p) {
	switch (n.kind) {
		case "adapter":
			if (p.kind !== "adapter") return false;
			return !n.instance || n.instance === "*" || p.key.split(":")[1] === n.instance;
		case "host": return !!n.stateId && p.sourceId === n.stateId;
		case "device": return !!n.stateId && p.sourceId === n.stateId || !!n.deviceId && (p.deviceId === n.deviceId || under(p.sourceId, n.deviceId));
		case "group": return !!n.prefix && p.kind !== "adapter" && (under(p.deviceId, n.prefix) || under(p.sourceId, n.prefix));
		case "widget": {
			const inst = unraidWidgetInstance(n);
			if (!inst) return false;
			if (p.kind === "adapter") return p.key.split(":")[1] === inst;
			return under(p.deviceId, inst) || under(p.sourceId, inst);
		}
		default: return false;
	}
}
/**
* "Only what the plan covers": whether a problem is reported – it belongs to
* a node on any page that has reporting on.
*/
function planCovers(plan, p) {
	return !!plan?.pages.some((pg) => pg.nodes.some((n) => (reportsProblems(n) || n.kind === "host") && !n.noReport && nodeCovers(n, p)));
}
/** Reads a stored plan (tolerant: anything broken becomes an empty plan). */
function parsePlan(text) {
	if (!text) return null;
	try {
		const v = JSON.parse(text);
		if (!v || !Array.isArray(v.pages)) return null;
		return {
			version: 1,
			pages: v.pages.filter((p) => p && typeof p.id === "string").map((p) => ({
				id: p.id,
				title: String(p.title ?? "Seite"),
				nodes: (Array.isArray(p.nodes) ? p.nodes : []).filter((n) => n && typeof n.id === "string" && n.kind in NODE_KINDS),
				links: (Array.isArray(p.links) ? p.links : []).filter((l) => l && typeof l.from === "string" && typeof l.to === "string")
			}))
		};
	} catch {
		return null;
	}
}
/** Whether a node of the plan has notifications switched off for this problem. */
function planMutes(plan, p) {
	return !!plan?.pages.some((pg) => pg.nodes.some((n) => n.noNotify && nodeCovers(n, p)));
}
// src-www/src/server/statusCore.ts
var healthSettingsOf = (p) => p?.style?.health ?? {};
/** Whether the adapter watches at all: the system status and its notifications on. */
function statusWatched(p) {
	const s = healthSettingsOf(p);
	return !!p && s.enabled !== false && s.notify !== false;
}
/** The datapoints telling about problems, as the browser finds them (plus status datapoints entered at plan nodes). */
function statusSources(datapoints, instances, project, plan) {
	const auto = healthSources(datapoints, instances, healthOptions(project));
	const nodes = (plan?.pages ?? []).flatMap((pg) => pg.nodes);
	return [...auto, ...planSources(nodes, auto)];
}
/** Datapoints to subscribe for these sources and settings. */
function watchedIds(sources, settings) {
	return [...new Set(sources.filter((s) => s.kind === "plan" || kindEnabled(settings, SOURCE_PROBLEM[s.kind])).flatMap((s) => [s.id, ...s.extraIds ?? []]))];
}
function statusProblems(sources, values, settings, acks, plan, now = Date.now()) {
	const all = applyAcks(healthProblems(sources, values, settings, now), acks);
	return {
		all,
		problems: settings.planOnly ? all.filter((p) => planCovers(plan, p)) : all
	};
}
/**
* The notifications for a new look at the problems: each open problem that no plan
* node mutes (the adapter sends each occurrence once), and – with "notify when solved" –
* those that went away since the previous look.
*/
function statusMessages(prev, cur, settings, plan) {
	const out = [];
	for (const p of cur.problems) if (!p.acked && !planMutes(plan, p)) out.push(statusNotification(p));
	if (prev && settings.notifySolved) {
		const now = new Set(cur.all.map((p) => p.key));
		const ignored = new Set(settings.ignore ?? []);
		const reported = new Set(prev.problems.map((p) => p.key));
		for (const p of prev.all) if (!now.has(p.key) && reported.has(p.key) && !ignored.has(p.key) && !p.acked && !planMutes(plan, p)) out.push(statusNotification(p, true));
	}
	return out;
}
exports.datapointsFromObjects = datapointsFromObjects;
exports.healthSettingsOf = healthSettingsOf;
exports.instancesFromObjects = instancesFromObjects;
exports.parsePlan = parsePlan;
exports.pruneAcks = pruneAcks;
exports.statusMessages = statusMessages;
exports.statusNotification = statusNotification;
exports.statusProblems = statusProblems;
exports.statusSources = statusSources;
exports.statusWatched = statusWatched;
exports.watchedIds = watchedIds;
