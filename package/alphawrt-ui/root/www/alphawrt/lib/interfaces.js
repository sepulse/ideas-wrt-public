/* IPv4 settings shared by the connection wizard and the LAN / WAN pages. */
import { h, card, field, choice, rows, badge, modal, toast, redraw } from './ui.js';
import { tr, t } from './i18n.js';
import { uci, list } from './rpc.js';
import { save } from './apply.js';

const net = (section, opt) => uci.get('network', section, opt);
const ip = s => /^(?:(?:0|[1-9]\d{0,2})\.){3}(?:0|[1-9]\d{0,2})$/.test(s) && s.split('.').every(n => +n <= 255);
const num = s => s.split('.').reduce((v, n) => v * 256 + +n, 0);
const prefix = mask => {
	if (!ip(mask)) return 0;
	const bits = num(mask).toString(2).padStart(32, '0');
	return /^1+0*$/.test(bits) ? bits.indexOf('0') : 0;
};
export function overlaps(a, bits, b, other) {
	const block = 2 ** (32 - Math.min(bits, other));
	return ip(a) && ip(b) && Math.floor(num(a) / block) == Math.floor(num(b) / block);
}
const value = f => f.input.value.trim();
const cancel = () => [ tr('Cancel', 'Batal'), 'btn-ghost', false ];
const apply = () => tr('Save changes', 'Simpan perubahan');
const info = text => h('p', { class: 'settings-hint' }, text);
const button = (label, onclick) => h('button', { type: 'button', class: 'btn btn-primary', onclick }, label);
export const protocol = p => ({ dhcp: tr('Automatic IP (DHCP)', 'IP automatik (DHCP)'), static: tr('Static IP', 'IP statik'), pppoe: 'PPPoE' })[p] || p;
const getGateway = live => live?.route?.find(r => r.target == '0.0.0.0' && Number(r.mask) == 0)?.nexthop;

export function linkStatus(live, wan, ap, bridge) {
	const title = ap ? tr('Access point', 'Titik capaian') : wan ? 'WAN' : 'LAN';
	const addr = live?.['ipv4-address']?.[0];
	return card(wan ? 'globe' : 'cable', title,
		badge(live?.up ? 'ok' : 'off', live?.up ? t('st_connected') : t('st_disconnected')),
		rows([
			[ tr('Interface', 'Antara muka'), live?.device || net(wan && !ap ? 'wan' : 'lan', 'device') || '—' ],
			[ tr('IP address', 'Alamat IP'), addr ? addr.address + '/' + addr.mask : '—' ],
			[ 'Gateway', getGateway(live) || '—' ],
			[ 'DNS', live?.['dns-server']?.join(', ') || '—' ],
			ap && net('lan_mgmt', 'ipaddr') && [ tr('Recovery IP', 'IP kecemasan'), net('lan_mgmt', 'ipaddr') ],
			bridge && [ t('mode_prefix'), 'Bridge' ]
		], 'link-status'));
}

export function addressFields(config) {
	const [ addr, bits ] = (list(config.ipaddr)[0] || '').split('/');
	const mask = bits && +bits <= 32 ? [ 24, 16, 8, 0 ].map(n => ((-1 << (32 - bits)) >>> n) & 255).join('.') : config.netmask;
	const host = field(tr('IP address', 'Alamat IP'), { value: addr });
	const subnet = field(tr('Subnet mask', 'Topeng subnet'), { value: mask || '255.255.255.0' });
	const gateway = field('Gateway', { value: config.gateway });
	const dns = field(tr('WAN DNS (IPv4)', 'DNS WAN (IPv4)'), { value: list(config.dns).join(' '), hint: tr('Separate addresses with a space.', 'Pisahkan alamat dengan ruang.') });
	const el = h('div', { class: 'address-fields' }, host, subnet, gateway, dns);
	function read() {
		const ipaddr = value(host), netmask = value(subnet), gw = value(gateway), servers = value(dns).split(/\s+/);
		const n = prefix(netmask);
		const usable = a => ip(a) && +a.split('.')[0] > 0 && +a.split('.')[0] < 224 && +a.split('.')[0] != 127 &&
			num(a) % 2 ** (32 - n) > 0 && (num(a) + 1) % 2 ** (32 - n) != 0;
		if (!n || n > 30 || !usable(ipaddr)) throw Error(tr('Check the IP address and subnet mask.', 'Semak alamat IP dan topeng subnet.'));
		if (!usable(gw) || !overlaps(ipaddr, n, gw, n) || ipaddr == gw) throw Error(tr('Enter a different gateway in the same subnet.', 'Masukkan alamat gateway lain dalam subnet yang sama.'));
		if (!servers.every(ip)) throw Error(tr('Enter a valid IPv4 DNS server.', 'Masukkan alamat IPv4 pelayan DNS yang sah.'));
		return { ipaddr, netmask, gateway: gw, dns: servers };
	}
	return { el, read };
}

function mutations(section, old, next, remove) {
	const changed = Object.fromEntries(Object.entries(next).filter(([ k, v ]) => String(old[k]) != String(v)));
	const ops = Object.keys(changed).length ? [ [ 'set', 'network', section, changed ] ] : [];
	for (const key of remove) if (old[key] != null && !(key in next)) ops.push([ 'unset', 'network', section, key ]);
	return ops;
}
export const staticKeys = [ 'ipaddr', 'netmask', 'gateway', 'dns' ];

export function apSettings() {
	const lan = net('lan') || {}, recovery = net('lan_mgmt', 'ipaddr');
	const type = choice(tr('Management address', 'Alamat pengurusan'), [ 'dhcp', 'static' ].map(p => [ p, protocol(p) ]), lan.proto || 'dhcp');
	const manual = addressFields(lan);
	const sync = () => { manual.el.hidden = value(type) != 'static'; };
	type.input.onchange = sync;
	sync();
	async function submit() {
		try {
			const proto = value(type);
			const props = proto == 'static' ? manual.read() : {};
			if (props.ipaddr && (props.ipaddr == recovery || props.ipaddr == props.gateway))
				throw Error(tr('Choose a different IP from the recovery address.', 'Pilih IP yang berbeza daripada IP kecemasan.'));
			const ops = mutations('lan', lan, { proto, ...props }, proto != lan.proto ? staticKeys : []);
			if (!ops.length) return toast('off', tr('No changes.', 'Tiada perubahan.'));
			const next = props.ipaddr || recovery;
			if (!next || !ip(next)) throw Error(tr('Set a recovery address in LuCI first.', 'Tetapkan IP kecemasan dalam LuCI dahulu.'));
			if (!await modal(tr('Change management address?', 'Tukar alamat pengurusan?'),
				h('p', {}, tr('You may need to reconnect at ', 'Anda mungkin perlu menyambung semula di '), h('b', {}, next),
					tr('. Automatic rollback is unavailable when the address changes.', '. Tetapan tidak dipulihkan secara automatik apabila alamat berubah.')),
				[ cancel(), [ apply(), 'btn-primary', true ] ])) return;
			const moves = location.hostname != recovery && next != location.hostname;
			const ok = await save(ops, { rollback: !moves });
			if (ok && moves) setTimeout(() => location.replace(location.protocol + '//' + next + (location.port ? ':' + location.port : '') + '/#/lan'), 5000);
			else redraw();
			toast(ok ? 'ok' : 'warn', ok ? tr('Settings saved.', 'Tetapan disimpan.') : tr('Changes reverted.', 'Perubahan dibatalkan.'));
		} catch (e) { toast('warn', e.message); }
	}
	return card('cable', tr('Access point IP', 'IP titik capaian'), null, h('div', { class: 'settings-form' },
		info(tr('The main router assigns device addresses. Change only how this access point gets its IP.', 'Router utama memberikan IP kepada peranti. Pilih cara titik capaian ini mendapat alamat IP.')),
		type, manual.el, button(apply(), submit)));
}

export function readStaticWan(manual, lanAddress, mask) {
	const next = manual.read();
	const [ lan, bits ] = (list(lanAddress || net('lan', 'ipaddr'))[0] || '').split('/');
	if (overlaps(next.ipaddr, prefix(next.netmask), lan, +(bits || prefix(mask || net('lan', 'netmask')) || 24)))
		throw Error(tr('WAN and LAN must use separate subnets.', 'WAN dan LAN mesti menggunakan subnet yang berbeza.'));
	return next;
}

export function providerOptions(presets, ethernet, half = false) {
	const available = presets.filter(p => p.id != 'other' && !(ethernet ? p.gpon_only : p.ethernet_only)
		&& (!half || p.proto == 'pppoe'));
	return [ [ 'other', tr('Other / Manual', 'Lain-lain / Manual') ],
		...available.map(p => [ p.id, p.name ]) ];
}

export function providerHint(p) {
	if (!p || p.id == 'other') return tr('Choose your ISP and access network. If you have a username and password, select PPPoE.',
		'Pilih ISP dan rangkaian akses. Jika anda mempunyai nama pengguna dan kata laluan, pilih PPPoE.');
	const tag = p.vlan ? 'VLAN ' + p.vlan : tr('Untagged', 'Tanpa tag');
	const description = p.id == 'unifi' ? tr('For Unifi on TM.', 'Untuk Unifi di rangkaian TM.')
		: p.id == 'time' ? tr('Use only if the router must tag the traffic.', 'Gunakan hanya jika router perlu menambah tag VLAN.')
		: p.note_ms ? tr(p.note, p.note_ms) : tr('Check the settings with your provider.', 'Sahkan tetapan dengan pembekal anda.');
	return tr('Preset', 'Profil') + ' · ' + protocol(p.proto) + ' · ' + tag + '. ' + description;
}

export function connectionEditor(advanced, presets = []) {
	const wan = net('wan') || {};
	const half = uci.get('alphawrt', 'setup', 'mode') == 'halfbridge';
	const match = /^(pon0|lan\d+|wan)(?:\.(\d+))?$/.exec(wan.device || '');
	const options = half ? [ 'pppoe' ] : [ 'dhcp', 'pppoe', 'static' ];
	const type = choice(tr('Connection type', 'Jenis sambungan'), options.map(p => [ p, protocol(p) ]), wan.proto);
	const saved = uci.get('alphawrt', 'setup', 'isp') || 'other';
	const isp = choice(tr('Internet provider (ISP)', 'Pembekal internet (ISP)'), providerOptions(presets, match?.[1] != 'pon0', half), saved);
	const original = isp.input.value;
	const user = field(tr('PPPoE username', 'Nama pengguna PPPoE'), { value: wan.username, autocomplete: 'off' });
	const pass = field(tr('PPPoE password', 'Kata laluan PPPoE'), { value: wan.password, password: true, autocomplete: 'new-password' });
	const ppp = h('div', {}, user, pass);
	const manual = addressFields(wan);
	const automatic = info(tr('The modem supplies the address. No login is needed.', 'Modem memberikan alamat IP secara automatik. Tiada log masuk diperlukan.'));
	const tag = match && field('VLAN ID', { type: 'number', value: match[2] || '', hint: tr('Leave blank for untagged traffic.', 'Kosongkan jika pembekal tidak menggunakan VLAN.') });
	const help = info('');
	const sync = () => {
		help.textContent = providerHint(presets.find(p => p.id == value(isp)));
		automatic.hidden = value(type) != 'dhcp';
		ppp.hidden = value(type) != 'pppoe';
		manual.el.hidden = value(type) != 'static';
	};
	const drafts = new Map();
	let previous = original;
	isp.input.onchange = () => {
		drafts.set(previous, { proto: value(type), vlan: tag?.input.value, user: user.input.value, pass: pass.input.value });
		previous = value(isp);
		const draft = drafts.get(previous);
		const profile = presets.find(p => p.id == previous);
		type.input.value = half ? 'pppoe' : draft?.proto || profile?.proto || 'dhcp';
		if (tag) tag.input.value = draft?.vlan ?? String(profile?.vlan || '');
		user.input.value = draft?.user || '';
		pass.input.value = draft?.pass || '';
		sync();
	};
	type.input.onchange = sync;
	sync();
	const el = h('div', { class: 'settings-form' }, isp, help, type, automatic, ppp, manual.el, tag);
	function read() {
		const proto = value(type), next = { proto }, remove = [];
		const provider = isp.input.selectedOptions[0].textContent;
		if (!tag && value(isp) != original && value(isp) != 'other')
			throw Error(tr('Use Manual setup to assign the WAN port and VLAN for this ISP.', 'Gunakan persediaan Manual untuk menetapkan port WAN dan VLAN ISP ini.'));
		const result = ops => {
			if (value(isp) != original) ops.push([ 'set', 'alphawrt', 'setup', { isp: value(isp) } ]);
			return { ops, label: [ provider, protocol(proto), tag && (value(tag) ? 'VLAN ' + value(tag) : tr('Untagged', 'Tanpa tag')) ].filter(Boolean).join(' · ') };
		};
		if (value(isp) == original && proto == wan.proto && Array.from(el.querySelectorAll('input')).every(input => input.value == input.defaultValue && !input.validity.badInput))
			return result([]);
		if (proto == 'pppoe') {
			if (!value(user) || /\s/.test(value(user)) || !pass.input.value) throw Error(tr('Enter your provider’s username and password.', 'Masukkan nama pengguna dan kata laluan pembekal internet.'));
			Object.assign(next, { username: value(user), password: pass.input.value });
			if (wan.proto != proto) next.ipv6 = net('wan6') ? '1' : 'auto';
		} else if (wan.proto == 'pppoe') remove.push('username', 'password', 'ipv6');
		if (proto == 'static') {
			Object.assign(next, readStaticWan(manual));
		} else if (wan.proto == 'static') remove.push(...staticKeys);
		if (tag) {
			const id = value(tag);
			if (tag.input.validity.badInput || id && (!/^[1-9]\d{0,3}$/.test(id) || +id > 4094)) throw Error('VLAN ID 1–4094');
			next.device = match[1] + (id ? '.' + id : '');
			if (next.device != wan.device && uci.sections('network', 'device').some(d => list(d.ports).includes(next.device)))
				throw Error(tr('This interface already belongs to a bridge.', 'Antara muka ini sudah digunakan oleh jambatan rangkaian.'));
		}
		return result(mutations('wan', wan, next, remove));
	}
	return { el, read };
}

export function wanSettings({ ap, bridge, advanced, switchMode, presets }) {
	const disabled = net('wan', 'disabled') == '1' || net('wan', 'auto') == '0';
	const unsupported = ![ 'dhcp', 'pppoe', 'static' ].includes(net('wan', 'proto'));
	if (ap || bridge || disabled || unsupported) {
		const reason = ap ? tr('The main router manages internet access. To use this device as the router, set up a WAN port first.', 'Router utama mengurus internet. Untuk menggunakan peranti ini sebagai router, sediakan port WAN dahulu.')
			: bridge ? tr('Your other router manages the internet login in bridge mode.', 'Router lain mengurus log masuk internet dalam mod jambatan.')
			: tr('Set up the WAN interface before editing this connection.', 'Sediakan antara muka WAN sebelum mengubah sambungan ini.');
		return card('globe', tr('Internet connection', 'Sambungan internet'), null, h('div', { class: 'settings-form' }, info(reason),
			button(tr('Advanced / Manual', 'Lanjutan / Manual'), () => switchMode(true, 'manual'))));
	}
	const editor = connectionEditor(advanced, presets);
	async function submit() {
		try {
			const { ops, label } = editor.read();
			if (!ops.length) return toast('off', tr('No changes.', 'Tiada perubahan.'));
			if (!await modal(label, info(tr('Internet access may stop while the router reconnects. Check your provider details before saving.', 'Internet mungkin terputus semasa router menyambung semula. Semak butiran pembekal sebelum menyimpan.')),
				[ cancel(), [ apply(), 'btn-primary', true ] ])) return;
			const ok = await save(ops);
			toast(ok ? 'ok' : 'warn', ok ? tr('WAN saved. Check the connection status.', 'WAN disimpan. Semak status sambungan.') : tr('Changes reverted.', 'Perubahan dibatalkan.'));
			redraw();
		} catch (e) { toast('warn', e.message); }
	}
	return card('globe', tr('Internet connection', 'Sambungan internet'), null, h('div', { class: 'settings-form' }, editor.el, button(apply(), submit)));
}
