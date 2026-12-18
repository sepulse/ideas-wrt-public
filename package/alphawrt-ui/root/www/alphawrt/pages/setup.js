/*
 * Manual Quick Setup follows the cable chosen by the user.
 * Port of luci-app-alphawrt's alphawrt/quicksetup.js: the same uci writes,
 * the password and fibre identity applied at their own steps (Finish saves
 * the identity if that step's button wasn't used), the rest staged and
 * applied at the end with rollback. If the computer's connection
 * moves with the new mode, the box undoes the change and the page offers to
 * apply without the check and names the address to open, as LuCI did.
 */
import { h, icon, rows, field, toggle, choice, modal, busy, toast } from '../lib/ui.js';
import { t, tr } from '../lib/i18n.js';
import { routerMode, call, factorySession, maybe, uci, list } from '../lib/rpc.js';
import { save, awaitReconnect } from '../lib/apply.js';
import { bandLabel, wifiEditor } from '../lib/smart-connect.js';
import { networkArt } from '../lib/art.js';
import { dnsSettings } from '../lib/dns.js';
import { addressFields, providerHint, providerOptions, protocol, readStaticWan, staticKeys } from '../lib/interfaces.js';
import line from '../lib/line.js';

const IDENTITY = [ 'serial', 'password', 'equipment_id', 'hardware_version', 'software_version_0', 'software_version_1', 'omcc_version', 'traffic_management_option' ];
/* fields an ONT-model preset fills; serial and PLOAM password always come from the user */
const ONT_FIELDS = [ 'equipment_id', 'hardware_version', 'software_version_0', 'software_version_1', 'traffic_management_option' ];
/* the board's LAN ports, read from its devices at load (the SK-G7220 Black has lan1-lan5) */
let LAN_PORTS = [ 'lan1', 'lan2', 'lan3', 'lan4' ];
const PORT_LABEL = p => [ p, p.replace(/^lan/, 'LAN ') ];
let PORTS = LAN_PORTS.map(PORT_LABEL);
/* combo mode can give this port to the ISP's IPTV box (br-iptv), as stock does for Unifi */
const IPTV_PORT = 'lan4';
/* the modes where this box dials the Internet over the fibre */
const routed = () => d.mode == 'combo' || d.mode == 'halfbridge';
/* boards with a WAN port on the fibre's SerDes: Router only uses that port, after a restart */
const wanPort = () => d.mode == 'router' && wanSwitch.supported;
/* the countries in wireless-regdb, which sets the channels and power Wi-Fi may use */
const COUNTRIES = 'AD AE AF AI AL AM AR AS AT AU AW AZ BA BB BD BE BF BG BH BL BM BN BO BR BS BT BW BY BZ CA CF CH CI CL CN CO CR CU CX CY CZ DE DK DM DO DZ EC EE EG ES ET FI FM FO FR GB GD GE GF GH GI GL GP GR GT GU GY HK HN HR HT HU ID IE IL IM IN IR IS IT JM JO JP KE KH KN KP KR KW KY KZ LB LC LI LK LS LT LU LV MA MC MD ME MF MH MK MN MO MP MQ MR MT MU MV MW MX MY NA NG NI NL NO NP NZ OM PA PE PF PG PH PK PL PM PR PT PW PY QA RE RO RS RU RW SA SE SG SI SK SM SN SR SV SX SY TC TD TG TH TN TR TT TW TZ UA UG US UY UZ VA VC VE VI VN VU WF WS YE YT ZA ZW'.split(' ');
/* where 5 GHz can't reach 160 MHz, and auto channel then fails: widest it can use, from the same list */
const MAX80 = 'BD BH BO BZ CU NG PK'.split(' '), MAX40 = 'CF GU KP SV WS'.split(' ');
const fitWidth = (mode, c) => {
	const max = MAX40.includes(c) ? 40 : MAX80.includes(c) ? 80 : 320, [ , gen, w ] = /^([A-Z]+)(\d+)$/.exec(mode || '') || [];
	return w > max ? gen + max : mode;
};
const regions = {};
const countryName = c => {
	const lang = tr('en', 'ms');
	regions[lang] ||= new Intl.DisplayNames([ lang ], { type: 'region' });
	return regions[lang].of(c);
};
const wifiRadios = () => uci.sections('wireless', 'wifi-device');
const SETUP_TIMEOUT = 90;   // seconds the box waits for this page to confirm a new mode

/* "48575443xxxxxxxx" (vendor as hex, as some ISPs print it) -> "HWTCxxxxxxxx" */
function normalizeSerial(v) {
	v = (v || '').trim();
	if (/^[0-9A-Fa-f]{16}$/.test(v)) {
		const vendor = v.slice(0, 8).match(/../g).map(x => String.fromCharCode(parseInt(x, 16))).join('');
		if (/^[A-Z0-9]{4}$/.test(vendor)) return vendor + v.slice(8).toUpperCase();
	}
	return /^[A-Za-z0-9]{4}[0-9A-Fa-f]{8}$/.test(v) ? v.toUpperCase() : v;
}

/* A preset with stock_prefill (Converge) fills the GPON serial and the Internet VLAN from the
 * stock firmware's romfile, when it is still in the other bank (rpcd stock_identity and
 * stock_wan). Only the serial is taken from stock_identity, not the OMCI identity it reports
 * for TM's units. The serial only when empty; the VLAN replaces the preset's default, except
 * in Router only, where the provider's box handles it. Returns what it filled. */
export function stockPrefill(d, id, wan) {
	const got = [], serial = normalizeSerial(id?.serial || '');
	if (!d.serial && /^[A-Z0-9]{4}[0-9A-F]{8}$/.test(serial)) { d.serial = serial; got.push('serial number'); }
	const vlan = +wan?.vlan || 0;
	if (d.mode != 'router' && vlan >= 1 && vlan <= 4094) { d.vlan = String(vlan); got.push(`Internet VLAN (${vlan})`); }
	return got;
}
async function prefillFromStock() {
	const draft = d, isp = d.isp, vlan = d.vlan;
	const [ id, wan ] = await Promise.all([ maybe('alphawrt', 'stock_identity', {}, null), maybe('alphawrt', 'stock_wan', {}, null) ]);
	if (draft != d || isp != d.isp || vlan != d.vlan || cur != 'identity') return;
	d.prefilled = stockPrefill(d, id?.error ? null : id, wan?.error ? null : wan);
	draw();
}

let wanSwitch = {};
let d, presets, onts, phStatus, phPresets, first, noPassword, lowMem, cur, err, fibre, root;

const preset = () => presets.find(p => p.id == d.isp);
/* bridge mode: the main router's address next to the box's 192.168.100.1 (issues/0008) */
const gwError = v => /^192\.168\.100\.(\d{1,3})$/.test(v) && +v.split('.')[3] > 1 && +v.split('.')[3] < 255 ? null
	: tr('Enter an IP from 192.168.100.2 to 192.168.100.254.', 'Masukkan IP antara 192.168.100.2 hingga 192.168.100.254.');
/* bridge mode with the box's Wi-Fi kept on: its devices reach the internet through the router (issues/0033) */
const wifiPath = () => d.mode == 'bridge' && hasWireless() && d.wifi_keep && !!d.pihole_gw && !gwError(d.pihole_gw);

/* Bind inputs to the draft. Repaint only when a choice affects other fields. */
function refresh(key) {
	err = null;
	draw();
	root.querySelector(key == 'cable' ? 'input[name=cable]:checked' : '[name="' + key + '"]')?.focus({ preventScroll: true });
}
function bound(el, key, change) {
	const input = el.input;
	input.name = key;
	input.addEventListener(input.type == 'checkbox' || input.tagName == 'SELECT' ? 'change' : 'input', () => {
		d[key] = input.type == 'checkbox' ? input.checked : input.value;
		if (change) { change(d[key]); refresh(key); }
	});
	return el;
}
const text = (label, key, o = {}) => bound(field(label, { value: d[key] || '', ...o }), key);
const sw = (label, key, hint, change = () => {}) => bound(toggle(label, !!d[key], hint), key, change);
const pick = (label, key, options, change) => bound(choice(label, options, d[key]), key, change);
function portPicker() {
	return h('fieldset', { class: 'manual-ports' },
		h('legend', {}, isEthernet() ? tr('Port for the modem', 'Port untuk modem') : tr('Port for the external router', 'Port untuk router luaran')),
		h('div', {}, PORTS.map(([ id, label ]) =>
			h('label', {}, h('input', { type: 'radio', name: 'port', checked: d.port == id, value: id, onchange: () => { d.port = id; } }),
				h('span', { 'aria-hidden': 'true' }, icon('socket', 'size-7')), label))));
}
const hint = (...kids) => h('p', { class: 'settings-hint' }, kids);
const note = (cls, ic, kids) => h('div', { role: 'status', class: 'alert alert-soft items-start text-sm ' + cls }, icon(ic, 'size-5 shrink-0'), h('div', {}, kids));
const pair = (...kids) => h('div', { class: 'manual-pair' }, kids);
function more(key, label, ...kids) {
	return h('details', { class: 'manual-more', open: !!d[key], ontoggle: e => {
		if (e.target.isConnected) d[key] = e.target.open;
	} }, h('summary', {}, label, icon('chevron', 'size-4')), h('div', { class: 'manual-fields' }, kids));
}

const roles = () => ({
	router: tr('Ethernet router', 'Router Ethernet'),
	combo: tr('Fibre router', 'Router gentian'),
	bridge: tr('Bridge • external router', 'Bridge • router luaran'),
	halfbridge: tr('Half-bridge • IP passthrough', 'Half-bridge • serahan IP')
});
const portName = () => wanPort() ? '2.5G WAN' : PORT_LABEL(d.port)[1];
const isEthernet = () => d.mode == 'router';
const isBridge = () => d.mode == 'bridge';
const keepsWifi = () => !isBridge() || d.wifi_keep;
const hasWireless = () => d.wifi.networks.length > 0;

// Match the primary interfaces used by alphawrt.wifi. Radio indices do not identify bands.
function manualWifi() {
	const bands = uci.sections('wireless', 'wifi-iface').filter(w => w.device && w['.name'] == 'default_' + w.device)
		.map(w => ({ ...w, band: uci.get('wireless', w.device, 'band') }))
		.filter(w => [ '2g', '5g', '6g' ].includes(w.band))
		.sort((a, b) => a.band.localeCompare(b.band));
	const same = bands.every(b => b.ssid == bands[0].ssid && b.key == bands[0].key);
	const editor = wifiEditor(bands, same);
	if (editor.shared) {
		editor.shared.input.name = 'same';
		editor.shared.input.addEventListener('change', () => refresh('same'));
	}
	return editor;
}
const withPi = () => !!phStatus && d.pihole;

/* Keep separate WAN drafts so a fibre VLAN never follows the user to Ethernet. */
function cable(kind, label, description) {
	const ethernet = kind == 'ethernet';
	const radio = h('input', { type: 'radio', name: 'cable', value: kind, checked: ethernet == isEthernet(),
		class: 'radio radio-primary radio-sm', onchange: () => {
			const { mode, proto, vlan, isp, username, ppp_password, address, port, logins } = d;
			const next = d.alternate || { mode: ethernet ? 'router' : 'combo', proto: 'dhcp', vlan: '', isp: 'other', logins: new Map(), username: '', ppp_password: '', address: addressFields({}), port };
			d.alternate = { mode, proto, vlan, isp, username, ppp_password, address, port, logins };
			Object.assign(d, next);
			refresh('cable');
		} });
	return h('label', { class: 'manual-cable' }, networkArt(kind), h('span', {}, h('strong', {}, label), h('span', {}, description)), radio);
}

function provider() {
	const previous = d.isp;
	return pick(tr('Internet provider (ISP)', 'Pembekal internet (ISP)'), 'isp', providerOptions(presets, isEthernet(), d.mode == 'halfbridge'), id => {
		const p = preset() || {};
		d.logins.set(previous, { username: d.username, ppp_password: d.ppp_password, vlan: d.vlan, proto: d.proto });
		const draft = d.logins.get(id);
		d.username = draft?.username || '';
		d.ppp_password = draft?.ppp_password || '';
		const vlan = draft?.vlan ?? String(p.vlan || '');
		const proto = draft?.proto || p.proto || 'dhcp';
		if (isEthernet()) {
			d.proto = proto;
			d.vlan = vlan;
			d.showVlan = true;
			return;
		}
		Object.assign(d, { proto: d.mode == 'halfbridge' ? 'pppoe' : proto, vlan,
			omcc_version: p.omcc_version || d.omcc_version, olt_profile: p.olt_profile || '', ont: '',
			trunk: !!p.bridge_trunk, iptv_vlan: String(p.iptv_vlan || ''), prefilled: [] });
		if (!p.iptv_vlan) d.iptv = false;
		if (d.mode == 'halfbridge') d.previousProto = p.proto == 'pppoe' ? 'pppoe' : 'dhcp';
		if (p.stock_prefill) prefillFromStock();
	});
}

function piFields() {
	if (!phStatus) return null;
	const options = phPresets.length ? phPresets.map(p => [ p.id, p.name ]) : [ [ 'multi', 'Normal' ], [ 'light', 'Light' ], [ 'pro', 'Pro' ] ];
	return [
		sw(tr('Block ads with Pi-hole', 'Sekat iklan dengan Pi-hole'), 'pihole',
			lowMem ? tr('Memory is limited on this device.', 'Memori peranti ini terhad.') : null),
		withPi() && [
			pick(tr('Blocklist', 'Senarai sekatan'), 'pihole_preset', options),
			sw(tr('Block phishing and malware sites', 'Sekat laman pancingan data dan perisian hasad'), 'pihole_tif', null, null),
			!phStatus.password_set && text(tr('Pi-hole admin password', 'Kata laluan pentadbir Pi-hole'), 'pihole_pw', { password: true, autocomplete: 'new-password',
				hint: d.root_password ? tr('Leave blank to use the new router password.', 'Kosongkan untuk menggunakan kata laluan baharu router.') : minPassword() }),
			isBridge() && hint(tr('Set your other router’s DNS to 192.168.100.1.', 'Tetapkan DNS router luaran kepada 192.168.100.1.'))
		]
	];
}
const minPassword = () => tr('At least 8 characters.', 'Sekurang-kurangnya 8 aksara.');
const STEPS = {
	password: {
		skip: () => !noPassword,
		rail: () => tr('Admin', 'Pentadbir'),
		title: () => tr('Create an admin password', 'Cipta kata laluan pentadbir'),
		body: () => [
			hint(tr('This password protects the router settings and SSH. Next saves it immediately.',
				'Kata laluan ini melindungi tetapan router dan SSH. Tekan Seterusnya untuk terus menyimpannya.')),
			text(tr('New password', 'Kata laluan baharu'), 'pw1', { password: true, autocomplete: 'new-password', hint: minPassword() }),
			text(tr('Confirm password', 'Sahkan kata laluan'), 'pw2', { password: true, autocomplete: 'new-password' })
		],
		async check() {
			if (d.pw1.length < 8) return minPassword();
			if (d.pw1 != d.pw2) return tr('Passwords do not match.', 'Kata laluan tidak sepadan.');
			const r = await call('luci', 'setPassword', { username: 'root', password: d.pw1 }).catch(() => ({}));
			if (!r.result) return tr('Could not save the password.', 'Gagal menyimpan kata laluan.');
			d.root_password = d.pw1;
			d.pw1 = d.pw2 = '';
			noPassword = false;
		}
	},
	mode: {
		rail: () => tr('Connection', 'Sambungan'),
		title: () => tr('Choose your internet cable', 'Pilih kabel internet anda'),
		body: () => [
			h('div', { class: 'manual-cables' },
				cable('ethernet', tr('Ethernet cable', 'Kabel Ethernet'), tr('From a modem or a network wall socket.', 'Dari modem atau soket rangkaian.')),
				cable('optic', tr('Optical fibre (GPON)', 'Gentian optik (GPON)'), tr('Directly to the PON port on this router.', 'Terus ke port PON router.'))),
			!isEthernet() && [
				pick(tr('Operating mode', 'Mod operasi'), 'mode', Object.entries(roles()).slice(1), mode => {
					if (mode == 'halfbridge') {
						if (preset()?.proto != 'pppoe') {
							d.isp = 'other';
							d.vlan = '';
						}
						d.previousProto = d.proto;
						d.proto = 'pppoe';
					} else if (d.previousProto) {
						d.proto = d.previousProto;
						delete d.previousProto;
					}
				}),
				hint(isBridge() ? tr('Your other router handles the internet login and Wi-Fi.', 'Router luaran mengurus log masuk internet dan Wi-Fi.')
					: d.mode == 'halfbridge' ? tr('IDEAS WRT signs in with PPPoE and passes the public IP to your other router.', 'IDEAS WRT menggunakan PPPoE dan menyerahkan IP awam kepada router luaran.')
					: tr('IDEAS WRT handles the internet login and Wi-Fi.', 'Router ini mengurus internet dan Wi-Fi.')),
				note('alert-warning', 'warn', tr('Connect the fibre only after saving the GPON identity.', 'Simpan identiti GPON dahulu sebelum menyambung gentian.'))
			],

		]
	},
	identity: {
		rail: () => 'GPON',
		skip: isEthernet,
		title: () => tr('Fibre connection details', 'Maklumat sambungan gentian'),
		body() {
			const p = preset() || {};
			const models = onts.filter(t => !t.isps || t.isps.includes(p.id) || d.isp == 'other');
			const model = models.length > 0 && pick(tr('Original ONT model', 'Model ONT asal'), 'ont',
				[ [ '', tr('Manual', 'Manual') ], ...models.map(t => [ t.id, t.name ]) ], id => {
					const model = onts.find(t => t.id == id);
					if (model) {
						for (const k of ONT_FIELDS) d[k] = model[k] || '';
						if (model.omcc_version) d.omcc_version = model.omcc_version;
					}
				});
			return [
				model ? pair(provider(), model) : provider(),
				hint(providerHint(p)),
				p.note && ['unifi', 'time', 'converge'].includes(p.id) && hint(tr(p.note, p.note_ms || p.note)),
				!!d.prefilled?.length && hint(tr('Check the values read from the original firmware.', 'Semak nilai daripada perisian tegar asal.')),
				p.stock_identity && h('button', { type: 'button', class: 'btn btn-outline btn-primary', onclick: async () => {
					const draft = d, id = d.isp;
					const r = await maybe('alphawrt', 'stock_identity');
					if (draft != d || d.isp != id || cur != 'identity') return;
					if (!r || r.error) return toast('warn', r?.error || tr('Cannot read original settings.', 'Gagal membaca tetapan asal.'));
					for (const k of IDENTITY) if (r[k]) d[k] = r[k];
					draw();
				} }, tr('Use this device’s original GPON identity', 'Guna identiti GPON asal peranti ini')),
				text(tr('Serial number (GPON SN)', 'Nombor siri (GPON SN)'), 'serial', { placeholder: 'ABCD12345678',
					hint: tr('Look for GPON SN or ONT SN on the original modem label.', 'Cari GPON SN atau ONT SN pada label modem asal.') }),
				text(tr('PLOAM password', 'Kata laluan PLOAM'), 'password', { password: true,
					hint: p.id == 'time' ? tr('Use your TIME PPPoE password.', 'Gunakan kata laluan PPPoE TIME.')
						: tr('Leave blank if your provider does not require one.', 'Kosongkan jika pembekal tidak memerlukannya.') }),
				more('showOnt', tr('ONT model details', 'Butiran model ONT'),
					pair(text('Equipment ID', 'equipment_id'), text(tr('Hardware version', 'Versi perkakasan'), 'hardware_version')),
					pair(text('Software 0', 'software_version_0'), text('Software 1', 'software_version_1')),
					text(tr('OMCC version', 'Versi OMCC'), 'omcc_version'))
			];
		},
		check() {
			d.serial = normalizeSerial(d.serial);
			if (!/^[A-Z0-9]{4}[0-9A-F]{8}$/.test(d.serial)) return tr('Enter a serial like ABCD1234ABCD or 16 hexadecimal digits.', 'Masukkan nombor siri seperti ABCD1234ABCD atau 16 digit heksadesimal.');
			if (d.password && !(d.password.length <= 10 || /^[0-9A-Fa-f]{20}$/.test(d.password))) return tr('Use up to 10 characters or 20 hexadecimal digits for PLOAM.', 'Gunakan sehingga 10 aksara atau 20 digit heksadesimal untuk PLOAM.');
		}
	},
	login: {
		rail: () => isBridge() ? 'Bridge' : 'Internet',
		title: () => isBridge() ? tr('Connect your external router', 'Sambungkan router luaran') : tr('Internet settings', 'Tetapan internet'),
		body() {
			const half = d.mode == 'halfbridge';
			const port = d.mode != 'combo' && !wanPort() && portPicker();
			const portHint = port && hint(LAN_PORTS.length == 1 ? tr('Connect the cable after setup.', 'Sambungkan kabel selepas persediaan.')
				: tr('Choose a different port from the one this computer uses.', 'Pilih port selain port yang digunakan komputer ini.'));
			const vlan = text('Internet VLAN ID', 'vlan', { maxlength: 4,
				hint: tr('Leave blank unless your provider supplies a VLAN ID.', 'Kosongkan jika pembekal tidak memberikan ID VLAN.') });
			const tagLabel = routed() && d.iptv_vlan ? 'VLAN / IPTV' : 'VLAN';
			const tagSummary = h('span');
			const showTag = () => { tagSummary.textContent = tagLabel + (d.vlan ? ' · ' + d.vlan : ''); };
			vlan.input.addEventListener('input', showTag);
			showTag();
			if (isBridge()) return [
				port, portHint,
				hint(tr('Use the WAN port on the other router and set up the internet login there.', 'Gunakan port WAN pada router luaran dan tetapkan log masuk internet di sana.')),
				sw(tr('Pass all VLANs to the router (trunk)', 'Hantar semua VLAN ke router (trunk)'), 'trunk',
					tr('The external router handles internet, IPTV and voice.', 'Router luaran mengurus internet, IPTV dan suara.')),
				!d.trunk && vlan
			];
			const type = !half && pick(tr('Connection type', 'Jenis sambungan'), 'proto',
				[ 'dhcp', 'pppoe', 'static' ].map(p => [ p, protocol(p) ]), () => {});
			return [
				wanPort() && hint(tr('Connect your modem to the 2.5G WAN port. The router will restart after setup.', 'Sambungkan modem ke port WAN 2.5G. Router akan dimulakan semula selepas persediaan.')),
				port, portHint, isEthernet() && [ provider(), hint(providerHint(preset())) ], type,
				half && hint(tr('Set the external router’s WAN to DHCP. Enter your PPPoE details here.', 'Tetapkan WAN router luaran kepada DHCP. Masukkan maklumat PPPoE di sini.')),
				d.proto == 'dhcp' && hint(tr('The network assigns an IP address automatically. No login is needed.', 'Rangkaian memberikan alamat IP secara automatik. Tiada log masuk diperlukan.')),
				d.proto == 'pppoe' && pair(
					text(tr('PPPoE username', 'Nama pengguna PPPoE'), 'username', { placeholder: 'name@unifi', autocomplete: 'off' }),
					text(tr('PPPoE password', 'Kata laluan PPPoE'), 'ppp_password', { password: true, autocomplete: 'new-password' })
				),
				d.proto == 'static' && d.address.el,
				d.dns?.el,
				more('showVlan', tagSummary, vlan,
					routed() && !!d.iptv_vlan && sw('IPTV · LAN 4 (VLAN ' + d.iptv_vlan + ')', 'iptv',
						tr('Reserve LAN 4 for the TV box.', 'Khususkan LAN 4 untuk dekoder TV.'), null))
			];
		},
		check() {
			if (!(isBridge() && d.trunk) && d.vlan && (!/^[1-9]\d{0,3}$/.test(d.vlan) || +d.vlan > 4094)) {
				d.showVlan = true;
				return tr('Enter a VLAN ID from 1 to 4094 or leave it blank.', 'Masukkan ID VLAN antara 1 hingga 4094 atau kosongkan.');
			}
			if (isBridge()) return;
			try { d.resolver = d.dns?.read(); } catch (e) { return e.message; }
			if (d.proto == 'pppoe' && (!d.username.trim() || /\s/.test(d.username) || !d.ppp_password))
				return tr('Enter the PPPoE username and password from your provider.', 'Masukkan nama pengguna dan kata laluan PPPoE daripada pembekal.');
			if (d.proto == 'static') {
				try { d.static = leavingAP() ? readStaticWan(d.address, routerAddress(), '255.255.255.0') : readStaticWan(d.address); }
				catch (e) { return e.message; }
			}
			if (d.mode == 'halfbridge' && d.iptv && d.iptv_vlan && d.port == IPTV_PORT)
				return tr('LAN 4 is reserved for IPTV. Choose another port.', 'LAN 4 dikhaskan untuk IPTV. Pilih port lain.');
		}
	},
	wifi: {
		rail: () => hasWireless() ? 'Wi-Fi' : 'DNS',
		skip: () => !hasWireless() && !phStatus,
		title: () => hasWireless() ? tr('Wi-Fi settings', 'Tetapan Wi-Fi') : tr('DNS settings', 'Tetapan DNS'),
		body() {
			const { shared, note, activeNetworks } = d.wifi;
			const fields = activeNetworks().map(n => n.el);
			const wifi = hasWireless() && keepsWifi();
			return [
				isBridge() && hasWireless() && sw(tr('Keep Wi-Fi on this device', 'Aktifkan Wi-Fi pada peranti ini'), 'wifi_keep',
					tr('Use a separate network from the external router.', 'Gunakan rangkaian berasingan daripada router luaran.')),
				wifi && [ shared, note, fields.length > 1 ? pair(...fields) : fields ],
				hasWireless() && more('showRegion', tr('Region', 'Wilayah') + ' · ' + countryName(d.country),
					pick(tr('Country', 'Negara'), 'country', COUNTRIES.map(c => [ c, countryName(c) ]).sort((a, b) => a[1].localeCompare(b[1])), () => {}),
					d.country != d.country_saved && hint(tr('Changing region resets channels to automatic. Wi-Fi may take two minutes to restart.', 'Pertukaran wilayah menetapkan saluran automatik. Wi-Fi mungkin mengambil masa dua minit untuk kembali.')),
					d.country == 'MY' && sw(tr('Malaysia time (UTC+8)', 'Waktu Malaysia (UTC+8)'), 'tz', null, null)),
				piFields(),
				isBridge() && (wifi || withPi()) && text(tr('External router IP', 'IP router luaran'), 'pihole_gw', { placeholder: '192.168.100.2',
					hint: tr('Add this second WAN address to your router and allow forwarding.' , 'Tambah alamat WAN kedua ini pada router luaran dan benarkan pemajuan trafik.') +
						(withPi() ? '' : tr(' Leave blank for local Wi-Fi only.', ' Kosongkan untuk Wi-Fi setempat sahaja.')) })
			];
		},
		check() {
			if (withPi() && !phStatus.password_set && (d.pihole_pw || d.root_password).length < 8)
				return tr('Use at least 8 characters for Pi-hole.', 'Gunakan sekurang-kurangnya 8 aksara untuk Pi-hole.');
			if (isBridge() && (withPi() || d.wifi_keep && d.pihole_gw) && gwError(d.pihole_gw)) return gwError(d.pihole_gw);
			if (!hasWireless() || !keepsWifi()) return;
			try { d.wifi.validateNames(); } catch (e) { return e.message; }
			for (const n of d.wifi.activeNetworks()) {
				const ssid = n.name.input.value, key = n.password.input.value;
				if (!ssid.trim() || new TextEncoder().encode(ssid).length > 32) return tr('Enter a Wi-Fi name up to 32 bytes.', 'Masukkan nama Wi-Fi sehingga 32 bait.');
				if (!/^[\x20-\x7e]{8,63}$/.test(key) && !/^[0-9a-fA-F]{64}$/.test(key)) return tr('Use 8 to 63 characters for Wi-Fi.', 'Gunakan 8 hingga 63 aksara untuk kata laluan Wi-Fi.');
			}
		}
	},
	fibre: {
		rail: () => tr('Test', 'Uji'),
		title: () => tr('Test the fibre connection', 'Uji sambungan gentian'),
		skip: isEthernet,
		body() {
			const stages = [ tr('No signal', 'Tiada isyarat'), tr('Signal detected', 'Isyarat dikesan'), tr('Registering', 'Mendaftar'), tr('Registered', 'Berdaftar') ];
			if (!saved()) return [
				hint(tr('Unplug the fibre before saving. The GPON identity is saved immediately and will not roll back.', 'Cabut kabel gentian sebelum menyimpan. Identiti GPON disimpan serta-merta dan tidak akan dipulihkan secara automatik.')),
				h('button', { type: 'button', class: 'btn btn-outline btn-primary', onclick: saveIdentity }, tr('Save GPON identity and test', 'Simpan identiti GPON dan uji')),
				hint(tr('To test later, leave the fibre unplugged until setup finishes.', 'Untuk menguji kemudian, biarkan kabel gentian tercabut sehingga persediaan selesai.'))
			];
			return [
				hint(tr('The identity is saved. Connect the fibre to the PON port.', 'Identiti sudah disimpan. Sambungkan kabel gentian ke port PON.')),
				h('div', { role: 'status' }, rows([ [ 'GPON', stages[fibre.stage] || tr('Checking…', 'Menyemak…') ], fibre.light && [ 'RX', fibre.light ] ]), fibre.extra),
				hint(tr('You can also check the signal later on the home page.', 'Anda juga boleh menyemak isyarat kemudian di halaman utama.'))
			];
		}
	},
	finish: {
		rail: () => tr('Review', 'Semak'),
		title: () => tr('Review your settings', 'Semak tetapan anda'),
		body() {
			const review = (id, label, ...values) => h('div', { class: 'manual-review' },
				h('strong', {}, label), h('div', {}, values.filter(Boolean).map(v => h('div', {}, v))),
				h('button', { type: 'button', class: 'link link-primary', 'aria-label': tr('Edit ', 'Ubah ') + label, onclick: () => go(id) }, tr('Edit', 'Ubah')));
			const tag = isBridge() && d.trunk ? tr('All VLANs', 'Semua VLAN') : d.vlan ? 'VLAN ' + d.vlan : tr('Untagged', 'Tanpa tag');
			return [
				h('div', {},
					review('mode', STEPS.mode.rail(), roles()[d.mode], leavingAP() && 'LAN · ' + routerAddress()),
					!isEthernet() && review('identity', 'GPON', d.isp != 'other' && preset()?.name, d.serial),
					review('login', STEPS.login.rail(), [ isEthernet() && preset()?.name, !isBridge() && protocol(d.proto), d.mode != 'combo' && portName(), tag ].filter(Boolean).join(' · '),
						!isBridge() && d.proto == 'static' && d.static.ipaddr, routed() && d.iptv && 'IPTV · LAN 4 · VLAN ' + d.iptv_vlan),
					!isBridge() && d.resolver && review('login', 'DNS', d.resolver.label),
					!STEPS.wifi.skip() && review('wifi', STEPS.wifi.rail(), ...(hasWireless() && keepsWifi()
						? d.wifi.activeNetworks().map(n => (d.wifi.sharing() ? 'Smart Connect · ' + d.wifi.bands : bandLabel(n.b)) + ' · ' + n.name.input.value)
						: [ hasWireless() && tr('Off', 'Dimatikan') ]),
						isBridge() && d.wifi_keep && !wifiPath() && tr('Local network only', 'Rangkaian setempat sahaja'),
						hasWireless() && countryName(d.country), phStatus && (withPi() ? 'Pi-hole' : tr('Standard DNS', 'DNS biasa')))),
				!hasWireless() && d.country == 'MY' && sw(tr('Malaysia time (UTC+8)', 'Waktu Malaysia (UTC+8)'), 'tz', null, null),
				!isEthernet() && !saved() && note('alert-warning', 'warn', tr('Keep the fibre unplugged until setup finishes. The GPON identity will be saved permanently.', 'Biarkan kabel gentian tercabut sehingga selesai. Identiti GPON akan disimpan secara kekal.')),
				wanSwitch.supported && (wanPort() || wanSwitch.mode != 'fibre') && hint(tr('The router will restart.', 'Router akan dimulakan semula.')),
				hasWireless() && hint(tr('Use a LAN cable while applying changes. If Wi-Fi disconnects, reconnect with the new name and password before the rollback timer expires.',
					'Gunakan kabel LAN semasa menyimpan. Jika Wi-Fi terputus, sambung semula dengan nama dan kata laluan baharu sebelum tempoh pemulihan tamat.')),
				hint(tr('If the router cannot reconnect, network settings will revert within ', 'Jika sambungan gagal, tetapan rangkaian akan dipulihkan dalam masa '), SETUP_TIMEOUT, tr(' seconds.', ' saat.'))
			];
		}
	}
};
const visible = () => Object.keys(STEPS).filter(id => !STEPS[id].skip?.());

/* --- the fibre step: save the identity, then watch it register --- */
const identityArgs = () => ({ ...Object.fromEntries(IDENTITY.map(k => [ k, d[k] || '' ])), olt_profile: d.olt_profile || preset()?.olt_profile || '' });
/* fibre.saved: the identity the box has, so an edit after saving counts as unsaved */
const saved = () => fibre.saved == JSON.stringify(identityArgs());

async function writeIdentity() {
	const args = identityArgs(), state = fibre;
	await call('alphawrt', 'set_identity', args);
	state.saved = JSON.stringify(args);
}

async function saveIdentity() {
	const panel = root;
	panel.inert = true;
	try { await writeIdentity(); }
	catch (e) { return toast('bad', e.message); }
	finally { panel.inert = false; }
	if (!panel.isConnected || panel != root || cur != 'fibre') return;
	Object.assign(fibre, { stage: -1, since: null, light: null, extra: null });
	draw();
	pollFibre();
}

function pollFibre() {
	clearInterval(fibre.timer);
	const state = fibre;
	const tick = async () => {
		if (state != fibre || !root?.isConnected || cur != 'fibre') return clearInterval(state.timer);
		const [ st, pon ] = await Promise.all([ maybe('alphawrt.fibre', 'status').then(r => r.status || {}), maybe('alphawrt', 'pon_info') ]);
		if (state != fibre || !root?.isConnected || cur != 'fibre' || !saved()) return;
		const rx = line.dbm(st.bosa_rx_power_nw);
		fibre.stage = st.state == 5 ? 3 : rx != null && rx > -32 ? (st.state >= 2 && st.state <= 4 ? 2 : 1) : 0;
		fibre.light = rx != null ? `${rx.toFixed(1).replace('-', '−')} dBm` : null;
		if (fibre.stage >= 1 && !fibre.since) fibre.since = Date.now();
		fibre.extra = null;
		if (st.state == 5) {
			fibre.extra = pon.vlan ? hint(tr('Detected internet VLAN ', 'VLAN internet dikesan ') + pon.vlan) : null;
			if (pon.vlan && +pon.vlan != +d.vlan && !(isBridge() && d.trunk))
				fibre.extra = note('alert-warning', 'warn', tr('Detected VLAN ', 'VLAN dikesan ') + pon.vlan +
					tr('. Go back to Internet to change the selected VLAN if needed.', '. Kembali ke Internet untuk menukar VLAN pilihan jika perlu.'));
		} else if (st.state == 7)
			fibre.extra = note('alert-error', 'bad', tr('Registration refused. Disconnect the fibre and check the serial number.', 'Pendaftaran ditolak. Cabut kabel gentian dan semak nombor siri.'));
		else if (fibre.since && Date.now() - fibre.since > 180000)
			fibre.extra = note('alert-error', 'bad', [
				tr('No registration after 3 minutes. Disconnect the fibre. ', 'Pendaftaran gagal selepas 3 minit. Cabut kabel gentian. '),
				rx != null && rx < line.RX_MIN ? tr('Weak signal. Check the connector and cable.', 'Isyarat lemah. Semak penyambung dan kabel.')
					: tr('Check the serial number and PLOAM password.', 'Semak nombor siri dan kata laluan PLOAM.') ]);
		const panel = root.querySelector('.manual-fields');
		if (panel) panel.replaceChildren(...STEPS.fibre.body());
	};
	tick();
	fibre.timer = setInterval(tick, 2000);
}

/* --- writing the configuration (quicksetup.js writeNetwork / apply) --- */
function networkOps() {
	const ops = [], vlan = +d.vlan || 0, iptv = routed() && d.iptv && +d.iptv_vlan;
	const devices = uci.sections('network', 'device'), has = s => !!uci.get('network', s);
	const setOrAdd = (config, section, type, values) => ops.push(uci.get(config, section) ? [ 'set', config, section, values ] : [ 'add', config, type, values, section ]);

	/* an earlier bridge mode: the pon0 bridge and the interfaces on it. Reused in
	 * bridge mode (removing and re-adding the same names in one save isn't safe),
	 * removed otherwise. */
	const br = devices.find(s => s.type == 'bridge' && s.name != 'br-iptv' && list(s.ports).some(p => /^pon\d/.test(p)));
	if (d.mode != 'bridge') {
		if (br) for (const i of uci.sections('network', 'interface').filter(i => i.device == br.name)) ops.push([ 'remove', 'network', i['.name'] ]);
		if (br) ops.push([ 'remove', 'network', br['.name'] ]);
		for (const z of uci.sections('firewall', 'zone').filter(z => z.name == 'gnmgmt')) ops.push([ 'remove', 'firewall', z['.name'] ]);
	}
	/* Wi-Fi to the router in bridge mode: lan -> gnmgmt, NATed to 192.168.100.1 (MSS clamp: 30-alphawrt-bridge) */
	const fwd = uci.sections('firewall', 'forwarding').filter(f => f.src == 'lan' && f.dest == 'gnmgmt');
	if (wifiPath() && !fwd.length) ops.push([ 'add', 'firewall', 'forwarding', { src: 'lan', dest: 'gnmgmt' } ]);
	if (!wifiPath()) for (const f of fwd) ops.push([ 'remove', 'firewall', f['.name'] ]);

	/* combo mode's IPTV port, with no address on the box (no IPv6 link-local either) */
	const tv = devices.find(s => s.name == 'br-iptv');
	if (iptv) {
		const v = { type: 'bridge', name: 'br-iptv', ports: [ IPTV_PORT, `pon0.${iptv}` ], ipv6: '0' };
		ops.push(tv ? [ 'set', 'network', tv['.name'], v ] : [ 'add', 'network', 'device', v, 'br_iptv' ]);
		setOrAdd('network', 'iptv', 'interface', { proto: 'none', device: 'br-iptv' });
	}
	else {
		if (has('iptv')) ops.push([ 'remove', 'network', 'iptv' ]);
		if (tv) ops.push([ 'remove', 'network', tv['.name'] ]);
	}

	/* LAN bridge: every port except the one this mode takes */
	const lanBr = devices.find(s => s.name == 'br-lan');
	/* bridge_empty: on a one-port box (GN630E) the bridge keeps its addresses with
	 * no port left, so the router side still reaches this box at 192.168.100.1 */
	if (lanBr) {
		const ports = LAN_PORTS.filter(p => !(iptv && p == IPTV_PORT) && (d.mode == 'combo' || wanPort() || p != d.port));
		/* uci.set refuses an empty list: no port left is an unset */
		ops.push([ 'set', 'network', lanBr['.name'], ports.length ? { ports, bridge_empty: '1' } : { bridge_empty: '1' } ]);
		if (!ports.length) ops.push([ 'unset', 'network', lanBr['.name'], 'ports' ]);
	}

	if (d.mode == 'bridge') {
		/* trunk: pon0 itself passes every ISP VLAN tagged; else only the Internet VLAN, untagged */
		const bv = { type: 'bridge', name: 'br-wan', ports: [ d.port, vlan && !d.trunk ? `pon0.${vlan}` : 'pon0' ] };
		ops.push(br ? [ 'set', 'network', br['.name'], bv ] : [ 'add', 'network', 'device', bv, 'br_wan' ]);
		setOrAdd('network', 'ontbridge', 'interface', { proto: 'none', device: 'br-wan' });
		/* reachable from the router's side, like an ISP ONT: 192.168.100.1 */
		setOrAdd('network', 'gnmgmt', 'interface', { proto: 'static', device: 'br-wan', ipaddr: '192.168.100.1', netmask: '255.255.255.0',
			...((withPi() || wifiPath()) && d.pihole_gw ? { gateway: d.pihole_gw } : {}),
			/* the router answers the Wi-Fi devices' names, as an ISP's DNS would */
			...(wifiPath() ? { dns: [ d.pihole_gw ] } : {}) });
		if (!wifiPath() && uci.get('network', 'gnmgmt', 'dns')) ops.push([ 'unset', 'network', 'gnmgmt', 'dns' ]);
		const zone = uci.sections('firewall', 'zone').find(z => z.name == 'gnmgmt'), zv = { name: 'gnmgmt', network: [ 'gnmgmt' ], input: 'ACCEPT', output: 'ACCEPT', forward: 'REJECT', masq: wifiPath() ? '1' : '0' };
		ops.push(zone ? [ 'set', 'firewall', zone['.name'], zv ] : [ 'add', 'firewall', 'zone', zv ]);
		setOrAdd('network', 'wan', 'interface', { device: 'pon0', disabled: '1' });
		if (has('wan6')) ops.push([ 'set', 'network', 'wan6', { disabled: '1' } ]);
		return ops;
	}

	const wv = { device: (wanPort() ? 'wan' : d.mode == 'router' ? d.port : 'pon0') + (vlan ? `.${vlan}` : ''), proto: d.proto || 'dhcp' };
	/* IPv6 from the wan6 DHCPv6 client for every protocol; PPPoE adds IPv6CP
	 * only (ipv6=1): its auto wan_6 gets no IPv6 on Unifi (issue 0035) */
	if (d.proto == 'pppoe') Object.assign(wv, { username: d.username, password: d.ppp_password, ipv6: '1' });
	if (d.proto == 'static') Object.assign(wv, d.static);
	else if (uci.get('network', 'wan', 'proto') == 'static')
		for (const key of staticKeys) if (uci.get('network', 'wan', key) != null) ops.push([ 'unset', 'network', 'wan', key ]);
	setOrAdd('network', 'wan', 'interface', wv);
	ops.push([ 'unset', 'network', 'wan', 'disabled' ]);
	if (d.proto != 'pppoe')
		for (const o of [ 'username', 'password', 'ipv6' ]) ops.push([ 'unset', 'network', 'wan', o ]);
	setOrAdd('network', 'wan6', 'interface', { proto: 'dhcpv6', device: '@wan' });
	ops.push([ 'unset', 'network', 'wan6', 'disabled' ]);
	/* IPv6 is back on: AAAA answers again (the Network page's IPv6 card filters them when off) */
	const dm = uci.get('dhcp', '@dnsmasq[0]');
	if (dm?.filter_aaaa) ops.push([ 'unset', 'dhcp', dm['.name'], 'filter_aaaa' ]);

	/* half-bridge: the router's port. 32-alphawrt-halfbridge gives it the PPPoE
	 * address over DHCP and SNATs the box's own traffic, so the wan zone's
	 * masquerade is off. IPv6: a /64 on the port, and odhcpd delegates what is
	 * left of the provider's prefix to the router (DHCPv6-PD). */
	const hbZone = uci.sections('firewall', 'zone').find(z => z.name == 'halfbridge'), wanZone = uci.sections('firewall', 'zone').find(z => z.name == 'wan');
	const hbRules = [ ...uci.sections('firewall', 'forwarding').filter(f => f.src == 'halfbridge' && f.dest == 'wan'),
		...uci.sections('firewall', 'rule').filter(r => r.src == 'wan' && r.dest == 'halfbridge') ];
	if (d.mode == 'halfbridge') {
		setOrAdd('network', 'halfbridge', 'interface', { proto: 'static', device: d.port, ip6assign: '64' });
		setOrAdd('dhcp', 'halfbridge', 'dhcp', { interface: 'halfbridge', dhcpv4: 'disabled', dhcpv6: 'server', ra: 'server' });
		const zv = { name: 'halfbridge', network: [ 'halfbridge' ], input: 'ACCEPT', output: 'ACCEPT', forward: 'REJECT' };
		ops.push(hbZone ? [ 'set', 'firewall', hbZone['.name'], zv ] : [ 'add', 'firewall', 'zone', zv ]);
		if (!hbRules.length) {
			ops.push([ 'add', 'firewall', 'forwarding', { src: 'halfbridge', dest: 'wan' } ]);
			/* the router is the firewall for its address and prefix */
			ops.push([ 'add', 'firewall', 'rule', { name: 'Allow-Halfbridge-Router', src: 'wan', dest: 'halfbridge', target: 'ACCEPT' } ]);
		}
		if (wanZone) ops.push([ 'set', 'firewall', wanZone['.name'], { masq: '0' } ]);
		/* one port: nothing is on the LAN bridge, and an ISP /64 (TIME) would
		 * go to it, not to the router. Limit: on boxes with more ports a /64
		 * stays on the LAN; a /56 or bigger serves both. */
		if (LAN_PORTS.length == 1 && has('lan')) ops.push([ 'set', 'network', 'lan', { ip6class: [ 'local' ] } ]);
	}
	else {
		if (has('halfbridge')) ops.push([ 'remove', 'network', 'halfbridge' ]);
		if (uci.get('dhcp', 'halfbridge')) ops.push([ 'remove', 'dhcp', 'halfbridge' ]);
		if (hbZone) ops.push([ 'remove', 'firewall', hbZone['.name'] ]);
		for (const x of hbRules) ops.push([ 'remove', 'firewall', x['.name'] ]);
		if (hbZone && wanZone) ops.push([ 'set', 'firewall', wanZone['.name'], { masq: '1' } ]);
		if (String(uci.get('network', 'lan', 'ip6class')) == 'local') ops.push([ 'unset', 'network', 'lan', 'ip6class' ]);
	}
	return ops;
}

function allOps() {
	const ops = networkOps();
	if (!isBridge() && d.resolver) ops.push(...d.resolver.ops);
	/* Existing access points may disable WAN at boot. Only manual router setup
	 * changes the LAN role, after consent and within the existing apply transaction. */
	if (d.mode != 'bridge') {
		for (const iface of [ 'wan', 'wan6' ]) {
			if (uci.get('network', iface, 'auto') == '0') ops.push([ 'set', 'network', iface, { auto: '1' } ]);
		}
		if (leavingAP()) {
			ops.push([ 'set', 'network', 'lan', { proto: 'static', ipaddr: routerAddress(), netmask: '255.255.255.0', ip6assign: '60' } ]);
			for (const opt of [ 'gateway', 'dns' ]) if (uci.get('network', 'lan', opt)) ops.push([ 'unset', 'network', 'lan', opt ]);
			if (uci.get('network', 'lan_mgmt')) ops.push([ 'remove', 'network', 'lan_mgmt' ]);
			ops.push([ 'set', 'dhcp', 'lan', { ignore: '0', start: '100', limit: '150', leasetime: '12h', ra: 'server', dhcpv6: 'server' } ]);
		}
	}
	for (const network of d.wifi.networks) {
		const w = network.b, sid = w['.name'];
		if (d.mode == 'bridge' && !d.wifi_keep) { ops.push([ 'set', 'wireless', sid, { disabled: '1' } ]); continue; }
		const source = d.wifi.sharing() ? d.wifi.activeNetworks()[0] : network;
		const ssid = source.name.input.value, key = source.password.input.value;
		// Editing a name on an existing router must not turn a disabled radio back on.
		const enable = first || isBridge() || routerMode() == 'bridge';
		if (!enable && ssid == w.ssid && key == w.key) continue;
		const security = /^(sae|sae-mixed|psk2|psk-mixed)([+]|$)/.test(w.encryption) ? w.encryption : 'sae-mixed';
		ops.push([ 'set', 'wireless', sid, { ...(enable && { disabled: '0' }), ...(ssid ? { ssid } : {}), ...(key ? { key, encryption: security } : {}) } ]);
		/* the radio too: a fresh config can leave it off */
		if (enable) ops.push([ 'unset', 'wireless', w.device, 'disabled' ]);
	}
	/* a saved fixed channel may not exist in the new country, and that radio then stays off */
	for (const r of wifiRadios())
		ops.push([ 'set', 'wireless', r['.name'], { country: d.country, ...(d.country != d.country_saved && { channel: 'auto', htmode: fitWidth(r.htmode, d.country) }) } ]);
	const sys = uci.sections('system', 'system')[0];
	if (d.tz && d.country == 'MY' && sys) ops.push([ 'set', 'system', sys['.name'], { zonename: 'Asia/Kuala_Lumpur', timezone: '<+08>-8' } ]);
	if (phStatus && uci.get('pihole', 'main')) {
		ops.push([ 'set', 'pihole', 'main', {
			enabled: withPi() ? '1' : '0',
			preset: d.pihole_preset || 'multi',
			tif: d.pihole_tif ? '1' : '0'
		} ]);
	}
	ops.push([ 'set', 'alphawrt', 'setup', { isp: d.isp || '', mode: d.mode, port: wanPort() ? '' : d.port || '', done: '1' } ]);
	return ops;
}

/* the address to open afterwards, when the computer's connection moves with the mode */
const leavingAP = () => routerMode() == 'ap' && d.mode != 'bridge';
const routerAddress = () => uci.get('network', 'lan_mgmt', 'ipaddr') || '192.168.1.1';
const newAddress = () => leavingAP() ? routerAddress() : d.mode == 'bridge' ? tr('192.168.100.1 from your external router', '192.168.100.1 dari router luaran') : String(uci.get('network', 'lan', 'ipaddr') || '192.168.1.1').split('/')[0];

async function finish() {
	clearInterval(fibre.timer);
	if (leavingAP()) {
		if (!uci.sections('network', 'device').some(s => s.name == 'br-lan'))
			return toast('warn', tr('Check the LAN bridge in LuCI first.', 'Semak jambatan LAN di LuCI dahulu.'));
		const uplink = d.mode == 'router' ? (wanPort() ? 'WAN' : d.port.toUpperCase()) : 'GPON';
		const ok = await modal(tr('Switch from access point to router?', 'Tukar daripada titik capaian kepada router?'),
			h('div', { class: 'space-y-3' },
				h('p', {}, tr('Disconnect the existing uplink from the LAN before applying. This device will start assigning IP addresses.',
					'Cabut kabel router utama daripada LAN sebelum menyimpan. Peranti ini akan mula memberikan alamat IP.')),
				rows([ [ 'WAN', uplink ], [ 'LAN', routerAddress() + '/24' ], [ 'DHCP', '.100 – .249' ] ])),
			[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Switch mode', 'Tukar mod'), 'btn-warning', true ] ]);
		if (!ok) return;
	}
	/* Apply the VLAN reviewed by the user, even if the OLT reports another tag. */
	if (d.mode != 'router') {
		/* the fibre step's button is optional (issues/0014) */
		if (!saved()) {
			try { await writeIdentity(); }
			catch (e) { return toast('bad', e.message); }
		}
	}
	const ops = allOps();
	let ok = await save(ops, { timeout: SETUP_TIMEOUT, what: tr('Applying settings', 'Menggunakan tetapan') }).catch(e => { toast('bad', e.message); return null; });
	if (ok == null) return;
	if (!ok) {
		const again = await modal(tr('Previous settings restored', 'Tetapan asal dipulihkan'), h('div', { class: 'space-y-2 text-sm' },
			h('p', {}, tr('The router could not reconnect after the change.', 'Sambungan ke router terputus selepas perubahan.')),
			h('p', {}, tr('If you apply without automatic rollback, reconnect at ', 'Jika anda teruskan tanpa pemulihan automatik, sambung semula di '), h('b', {}, newAddress()), '.')),
			[ [ tr('Keep previous settings', 'Kekalkan tetapan asal'), 'btn-ghost', false ], [ tr('Apply anyway', 'Teruskan juga'), 'btn-warning', true ] ]);
		if (!again) return draw();
		ok = await save(ops, { rollback: false, what: tr('Applying settings', 'Menggunakan tetapan') }).catch(e => { toast('bad', e.message); return null; });
		if (ok == null) return;
	}
	if (phStatus) {
		const pw = withPi() && !phStatus.password_set ? d.pihole_pw || d.root_password || undefined : undefined;
		await call('alphawrt-pihole', 'set', {
			enabled: withPi(),
			preset: d.pihole_preset || 'multi',
			tif: !!d.pihole_tif,
			password: pw
		}).catch(e => console.warn('Pi-hole setup error:', e));
	}
	/* the driver picks fibre or the WAN port at boot; Router only always restarts */
	const want = d.mode == 'router' ? 'ethernet' : 'fibre';
	if (wanPort() || (wanSwitch.supported && wanSwitch.mode != want)) {
		const r = await call('alphawrt', 'set_wan_mode', { mode: want }).catch(e => ({ ok: false, message: e.message }));
		if (!r.ok) return toast('bad', r.message || tr('Could not switch the internet port.', 'Gagal menukar port internet.'));
		await call('system', 'reboot').catch(() => {});
		history.replaceState(null, '', '#/home');   // setup is done: come back to Home
		return awaitReconnect(busy(tr('Restarting the router', 'Memulakan semula router'), tr('Internet and Wi-Fi will return in about two minutes.', 'Internet dan Wi-Fi akan kembali dalam kira-kira dua minit.')));
	}
	cur = 'done';
	delete root.closest('main')?.dataset.edited;
	draw();
}

/* First-time and returning users follow the same conditional steps. */
function draw() {
	if (!root?.isConnected) return;
	if (cur == 'done')
		return root.replaceChildren(h('div', { class: 'quick-panel text-center' },
			icon('ok', 'size-10 mx-auto text-success'),
			h('h2', { class: 'my-3' }, tr('All set', 'Persediaan selesai')),
			hint(isBridge() ? tr('Connect your router to ', 'Sambungkan router luaran ke ') + portName() + '. ' + newAddress()
				: tr('Check your internet connection on the home page.', 'Semak sambungan internet di halaman utama.')),
			h('a', { href: '#/home', class: 'btn btn-primary mt-6' }, tr('Go to Home', 'Ke halaman utama'))));

	const steps = visible(), current = steps.indexOf(cur), step = STEPS[cur];
	const progress = h('ol', { class: 'setup-progress' }, steps.map((id, i) => {
		const done = i < current;
		return h('li', { class: done ? 'completed' : '', 'aria-current': i == current && 'step' },
			h(done ? 'button' : 'div', done ? { type: 'button', onclick: () => go(id) } : {},
				h('span', {}, done ? icon('ok', 'size-4') : i + 1), h('b', {}, STEPS[id].rail())));
	}));
	const next = h('button', { type: 'submit', class: 'btn btn-primary' },
		cur == 'finish' ? tr('Save and apply', 'Simpan dan guna') : cur == 'fibre' ? tr('Review settings', 'Semak tetapan') : tr('Next', 'Seterusnya'),
		cur != 'finish' && icon('chevron', 'size-4'));
	const back = current > 0 ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => go(steps[current - 1]) }, tr('Back', 'Kembali'))
		: first && !noPassword ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: skip }, tr('Skip setup', 'Langkau persediaan')) : h('span');
	const submit = async e => {
		e.preventDefault();
		if (next.disabled) return;
		next.disabled = true;
		try {
			err = await step.check?.();
			if (err) {
				draw();
				root.querySelector('[role=alert]')?.focus();
			} else if (cur == 'finish') await finish();
			else go(steps[current + 1]);
		} finally { next.disabled = false; }
	};
	root.replaceChildren(...(cur == 'password' ? [] : [ progress ]),
		h('div', { class: 'quick-panel' }, h('form', { onsubmit: submit, oninput: e => {
			if (err) {
				err = null;
				e.currentTarget.querySelector('[role=alert]')?.remove();
			}
		} },
			h('h2', { tabindex: '-1' }, step.title()),
			h('div', { class: 'manual-fields' }, step.body()),
			err && h('div', { role: 'alert', tabindex: '-1', class: 'alert alert-soft alert-error text-sm' }, icon('bad', 'size-5'), err),
			h('div', { class: 'form-actions' }, back, next))));
}

function go(id) {
	clearInterval(fibre.timer);
	err = null;
	cur = id;
	draw();
	root.querySelector('h2')?.focus({ preventScroll: true });
	scrollTo(0, 0);
	if (cur == 'fibre' && saved()) pollFibre();
}

/* first run only: mark setup done without changing anything else */
async function skip() {
	if (!await modal(tr('Skip setup?', 'Langkau persediaan?'), h('p', {}, tr('Keep the current network settings.', 'Kekalkan tetapan rangkaian semasa.')),
		[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Skip', 'Langkau'), 'btn-primary', true ] ])) return;
	if (await save([ [ 'set', 'alphawrt', 'setup', { done: '1' } ] ], { what: tr('Saving', 'Menyimpan') })) location.hash = '#/home';
}

export default {
	get title() { return tr('Manual setup', 'Persediaan manual'); },

	async render(main, { switchMode }) {
		const [ pr, phSt, phPr, ws ] = await Promise.all([
			maybe('alphawrt', 'presets'),
			maybe('alphawrt-pihole', 'status', {}, null),
			maybe('alphawrt-pihole', 'presets', {}, { presets: [] }),
			maybe('alphawrt', 'wan_mode'),
			maybe('luci-rpc', 'getNetworkDevices').then(devs => {
				const lan = Object.keys(devs || {}).filter(n => /^lan\d+$/.test(n)).sort((a, b) => a.slice(3) - b.slice(3));
				if (lan.length) LAN_PORTS = lan;
				PORTS = LAN_PORTS.map(PORT_LABEL);
			}),
			uci.load('alphawrt', 'dhcp', 'firewall', 'network', 'omci', 'xpon', 'system', 'wireless', 'pihole', 'dnsproxy')
		]);
		wanSwitch = ws;
		presets = pr.presets || [];
		onts = pr.onts || [];
		phStatus = phSt && Object.keys(phSt).length ? phSt : null;
		phPresets = phPr.presets || [];
		first = uci.get('alphawrt', 'setup', 'done') != '1';
		/* an empty-password login only works while root has no password */
		noPassword = await factorySession();
		const [ mode, port ] = line.mode(), wan = uci.get('network', 'wan', 'device') || '', m = /^(pon0|wan|lan\d)(?:\.(\d+))?$/.exec(wan);

		/* each agent reads its own file: omci-agent omci, xpon-agent xpon */
		const conf = uci.get('xpon', 'main') ? 'xpon' : 'omci';
		d = Object.fromEntries(IDENTITY.map(k => [ k, uci.get(conf, 'main', k) || '' ]));
		d.wifi = manualWifi();
		d.dns = dnsSettings({ compact: true });
		d.logins = new Map();
		const piholeOn = uci.get('pihole', 'main', 'enabled') == '1';
		/* Pi-hole's lists take tens of MB: on a small box (the GN630E: 188 MB for
		 * Linux) it is offered, not turned on by default */
		lowMem = ((await maybe('system', 'info', {}, null))?.memory?.total || Infinity) < 300e6;
		Object.assign(d, {
			isp: uci.get('alphawrt', 'setup', 'isp') || '', mode, port: /^lan/.test(port) ? port : 'lan1',
			proto: uci.get('network', 'wan', 'proto') || 'dhcp', vlan: m?.[2] || '',
			username: uci.get('network', 'wan', 'username') || '', ppp_password: uci.get('network', 'wan', 'password') || '',
			country_saved: wifiRadios().find(r => r.country && r.country != '00')?.country,
			country: wifiRadios().find(r => r.country && r.country != '00')?.country || 'MY',
			wifi_keep: mode == 'bridge' && d.wifi.networks.some(({ b }) => b.disabled != '1' && uci.get('wireless', b.device, 'disabled') != '1'), tz: true, pw1: '', pw2: '', root_password: '',
			pihole: piholeOn,
			pihole_preset: uci.get('pihole', 'main', 'preset') || 'multi',
			pihole_tif: uci.get('pihole', 'main', 'tif') == '1',
			pihole_pw: '',
			pihole_gw: uci.get('network', 'gnmgmt', 'gateway') || ''
		});
		/* the VLAN is on the WAN device (combo/router) or on the bridge's pon0 port (bridge) */
		for (const s of uci.sections('network', 'device'))
			for (const p of list(s.ports)) {
				const v = /^pon0\.(\d+)$/.exec(p);
				if (v && s.name == 'br-iptv') Object.assign(d, { iptv: true, iptv_vlan: v[1] });
				else if (v && !d.vlan && mode != 'router') d.vlan = v[1];
			}
		const p = preset();
		if (!d.iptv_vlan && p?.iptv_vlan) d.iptv_vlan = String(p.iptv_vlan);
		d.trunk = uci.sections('network', 'device').some(s => s.type == 'bridge' && list(s.ports).includes('pon0')) || !!p?.bridge_trunk;
		d.address = addressFields(uci.get('network', 'wan') || {});
		if (!providerOptions(presets, isEthernet(), d.mode == 'halfbridge').some(([ id ]) => id == d.isp)) d.isp = 'other';
		if (!LAN_PORTS.includes(d.port)) d.port = LAN_PORTS[0];
		if (![ 'pppoe', 'dhcp', 'static' ].includes(d.proto)) d.proto = 'dhcp';
		if (d.mode == 'halfbridge') d.proto = 'pppoe';
		if (!COUNTRIES.includes(d.country)) d.country = 'MY';
		cur = visible()[0];
		err = null;
		fibre = { stage: -1, saved: d.serial ? JSON.stringify(identityArgs()) : null };
		root = h('section', { class: 'quick-setup manual-setup' });
		main.append(h('div', { class: 'quick-title manual-heading' },
			h('h1', {}, this.title),
			h('button', { type: 'button', class: 'manual-link', onclick: () => switchMode(false, 'setup') },
				icon('chevron', 'size-4 rotate-180'), t('nav_setup'))), root);
		draw();
	}
};
