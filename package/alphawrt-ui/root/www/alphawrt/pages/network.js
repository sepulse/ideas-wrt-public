/*
 * Network: everything about the home network in one place. This box's
 * address and the DHCP range, where names are looked up (DNS), local names
 * IPv6, local names and port forwards. Moved here from Devices, System and
 * Home lab.
 */
import { dnsSettings } from '../lib/dns.js';
import { sqmSettings } from '../lib/sqm.js';
import { wanSettings, apSettings, linkStatus, overlaps } from '../lib/interfaces.js';
import { t, tr } from '../lib/i18n.js';
import { h, sections, icon, card, badge, field, choice, toggle, modal, busy, toast, redraw, fmtTime } from '../lib/ui.js';
import { routerMode, uci, list, call, maybe } from '../lib/rpc.js';
import { save } from '../lib/apply.js';

const IP4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const net3 = ip => ip.split('.').slice(0, 3).join('.');
const ROUTER_ONLY = () => h('p', { class: 'text-sm opacity-70' }, tr('Only in router mode. In bridge mode your own router does this.', 'Hanya tersedia dalam mod router. Dalam mod jambatan, gunakan router utama.'));
const PROTO = [ [ 'tcp', 'TCP' ], [ 'udp', 'UDP' ], [ 'tcp udp', 'TCP and UDP' ] ];
const ipOk = ip => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split('.').every(n => +n < 256);
const portOk = p => /^\d{1,5}(-\d{1,5})?$/.test(p) && p.split('-').every(n => +n > 0 && +n < 65536);

export default {
	get title() { return t('nav_network'); },

	async render(main, { page, advanced, switchMode }) {
		await uci.load('network', 'dhcp', 'dnsproxy', 'firewall', 'alphawrt', 'sqm');
		const ap = routerMode() == 'ap', bridge = routerMode() == 'bridge';
		const ifaces = (await maybe('network.interface', 'dump')).interface || [];
		const wan = page == 'wan', title = wan ? 'Internet (WAN)' : tr('Local network (LAN)', 'Rangkaian setempat (LAN)');
		const live = ifaces.find(i => i.interface == (wan && !ap ? 'wan' : 'lan'));
		main.append(h('h1', {}, title));
		const presets = wan ? (await maybe('alphawrt', 'presets')).presets || [] : [];
		const config = wan ? wanSettings({ ap, bridge, advanced, switchMode, live, presets })
			: ap ? apSettings() : this.lan(ifaces.find(i => i.interface == 'wan'));
		const basic = h('div', { class: 'interface-layout' }, config, linkStatus(live, wan, ap, bridge));
		if (!wan && (!advanced || ap)) return main.append(basic);
		if (wan) {
			const pi = await maybe('alphawrt-pihole', 'status', {}, null);
			const dnsCards = [ dnsSettings({ ap, bridge, live }) ];
			if (pi?.available) {
				dnsCards.push(card('shield', 'Pi-hole Ad-Blocking',
					pi.enabled && pi.running ? badge('ok', pi.blocking == 'disabled' ? tr('Paused', 'Dijeda') : tr('Blocking', 'Menyekat')) : badge('off', tr('Off', 'Mati')),
					h('p', { class: 'text-sm opacity-80' }, tr('Manage Pi-hole Hagezi blocklists, 24h query analytics, and temporary pause controls.',
						'Urus senarai sekat Pi-hole Hagezi, statistik 24 jam dan jeda sementara.')),
					[ tr('Open Pi-hole', 'Buka Pi-hole'), '#/pihole' ]));
			}
			const groups = [
				[ tr('Connection', 'Sambungan'), basic ],
				[ tr('DNS & Ad-Block', 'DNS & Sekatan'), ...dnsCards ]
			];
			if (advanced && !ap && !bridge) {
				const flood = await maybe('alphawrt-synproxy', 'status', {}, null);
				groups.push(
					[ 'QoS / SQM', sqmSettings({ ap, bridge, live }) ],
					[ 'IPv6', this.ipv6(bridge, ifaces) ],
					[ tr('Port forwarding', 'Pemajuan port'), this.forwards(bridge, flood) ]
				);
			}
			main.append(sections(title, groups));
		} else {
			main.append(sections(title, [
				[ 'LAN & DHCP', basic ],
				[ tr('Local names', 'Nama setempat'), this.names(bridge) ]
			]));
		}
	},

	/*
	 * network.lan ipaddr and dhcp.lan start/limit. The range is shown as host
	 * numbers on the router's /24; start and limit stay offsets as OpenWrt keeps them.
	 * Limit: assumes a /24 LAN (the default); other masks keep working, the
	 * range fields just read as offsets.
	 */
	lan(wan) {
		const raw = list(uci.get('network', 'lan', 'ipaddr'))[0] || '192.168.1.1', [ cur, cidr ] = raw.split('/');
		const start = +(uci.get('dhcp', 'lan', 'start') || 100), limit = +(uci.get('dhcp', 'lan', 'limit') || 150);
		const ip = field(tr('Router IP address', 'Alamat IP router'), { value: cur, placeholder: '192.168.1.1',
			hint: tr('Use this address to open the router settings.', 'Gunakan alamat ini untuk membuka halaman tetapan router.') });
		const dhcpOn = uci.get('dhcp', 'lan', 'ignore') != '1';
		const server = toggle(tr('DHCP server', 'Pelayan DHCP'), dhcpOn, tr('Assign addresses to devices automatically.', 'Berikan alamat IP kepada peranti secara automatik.'));
		const first = field(tr('First address', 'Alamat mula'), { type: 'number', value: start }), last = field(tr('Last address', 'Alamat akhir'), { type: 'number', value: start + limit - 1 });
		const pool = h('div', { class: 'dhcp-range' });
		const showPool = () => { pool.hidden = !server.input.checked; };
		server.input.addEventListener('change', showPool);
		showPool();
		const pre = h('span', { class: 'text-sm opacity-70 pb-3' });
		const showPre = () => { pre.textContent = IP4.test(ip.input.value.trim()) ? `${net3(ip.input.value.trim())}.` : ''; };
		ip.input.addEventListener('input', showPre);
		showPre();

		const go = async () => {
			const addr = ip.input.value.trim(), a = +first.input.value, b = +last.input.value, last8 = +addr.split('.')[3];
			if (cidr && cidr != '24' || !cidr && ![ undefined, '255.255.255.0' ].includes(uci.get('network', 'lan', 'netmask')))
				return toast('warn', tr('Use LuCI for LAN subnets other than /24.', 'Gunakan LuCI untuk subnet LAN selain /24.'));
			if (!IP4.test(addr) || last8 < 1 || last8 > 254) return toast('warn', tr('Enter an address like 192.168.1.1.', 'Masukkan alamat seperti 192.168.1.1.'));
			if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(addr)) return toast('warn', 'Use a private address: 192.168.x.x, 10.x.x.x or 172.16–31.x.x.');
			const mgmt = uci.get('network', 'gnmgmt', 'ipaddr');
			if (mgmt && net3(mgmt) == net3(addr)) return toast('warn', `${net3(mgmt)}.x is the fibre management network. Pick another.`);
			if (addr != cur && (wan?.['ipv4-address'] || []).some(w => overlaps(addr, 24, w.address, w.mask)))
				return toast('warn', tr('Choose a LAN outside the WAN subnet.', 'Pilih rangkaian LAN yang berbeza daripada WAN.'));
			const on = server.input.checked;
			if (on && !(Number.isInteger(a) && Number.isInteger(b) && a >= 2 && b <= 254 && a <= b)) return toast('warn', tr('Enter an ordered range from 2 to 254.', 'Masukkan julat menaik antara 2 hingga 254.'));
			if (on && last8 >= a && last8 <= b) return toast('warn', `The box’s own address (.${last8}) is inside the range. Move one of them.`);

			const moved = addr != cur, ops = [];
			if (on != dhcpOn || on && (a != start || b - a + 1 != limit)) {
				const values = { ignore: on ? '0' : '1' };
				if (on) Object.assign(values, { start: String(a), limit: String(b - a + 1) });
				ops.push([ 'set', 'dhcp', 'lan', values ]);
			}
			if (!moved && !ops.length) return toast('off', tr('No changes.', 'Tiada perubahan.'));
			if (on != dhcpOn && !await modal(on ? tr('Enable DHCP?', 'Hidupkan DHCP?') : tr('Disable DHCP?', 'Matikan DHCP?'),
				h('p', {}, on ? tr('Only enable this if there is no other DHCP server on this LAN.', 'Pastikan tiada pelayan DHCP lain pada LAN ini.')
					: tr('Devices will need a manual address or another DHCP server.', 'Peranti memerlukan IP manual atau pelayan DHCP lain.')),
				[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Continue', 'Teruskan'), 'btn-primary', true ] ])) return;
			if (moved) {
				ops.push([ 'set', 'network', 'lan', { ipaddr: cidr ? `${addr}/${cidr}` : addr } ]);
				/* fixed addresses and port forwards follow to the new network */
				const was = net3(cur), now = net3(addr), swap = v => v.replace(was + '.', now + '.');
				if (was != now) {
					for (const s of uci.sections('dhcp', 'host')) if (String(s.ip || '').startsWith(was + '.')) ops.push([ 'set', 'dhcp', s['.name'], { ip: swap(s.ip) } ]);
					for (const s of uci.sections('firewall', 'redirect')) if (String(s.dest_ip || '').startsWith(was + '.')) ops.push([ 'set', 'firewall', s['.name'], { dest_ip: swap(s.dest_ip) } ]);
				}
				if (!await modal(tr('Change the router IP?', 'Tukar IP router?'), h('div', { class: 'space-y-2 text-sm' },
					h('p', {}, tr('Reconnect at the new IP. This change cannot roll back automatically.', 'Sambung semula pada IP baharu. Perubahan ini tidak boleh dibatalkan secara automatik.')),
					was != now && h('p', {}, tr('Reservations and port forwards will move too.', 'Tempahan IP dan pemajuan port juga akan berubah.')),
					h('p', {}, `${location.protocol}//${addr}/`)),
					[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Change address', 'Tukar alamat'), 'btn-warning', true ] ])) return;
			}
			/* a browser on the old address can never confirm a move, so no rollback for it */
			const ok = await save(ops, moved ? { rollback: false, what: 'Changing the address' } : { what: 'Saving' }).catch(e => { toast('bad', e.message); return null; });
			if (!ok) return ok === false && toast('warn', 'The box didn’t confirm the change, so it was undone.');
			if (!moved) { toast('ok', 'Saved.'); return redraw(); }
			busy('Moving to the new address', `Opening http://${addr}/ in a few seconds…`);
			setTimeout(() => { location.href = `${location.protocol}//${addr}/`; }, 8000);
		};

		pool.append(h('p', { class: 'text-sm font-medium mt-3' }, tr('Address range', 'Julat alamat')),
			h('div', { class: 'flex items-end gap-2' }, pre, first, h('span', { class: 'pb-3' }, '–'), last));
		return card('cable', tr('Router address and DHCP', 'Alamat router dan DHCP'), null, h('div', {},
			ip, h('div', { class: 'mt-4' }, server), pool,
			h('div', { class: 'card-actions justify-end mt-4' }, h('button', { class: 'btn btn-primary', onclick: go }, tr('Save changes', 'Simpan perubahan')))));
	},

	/*
	 * Internet side: the wan6 DHCPv6 client on @wan, for every protocol, as
	 * Quick Setup writes it. PPPoE also needs wan.ipv6=1 (IPv6CP), not auto:
	 * auto's own wan_6 gets no IPv6 on Unifi (issue 0035).
	 * Home side: odhcpd hands out addresses (SLAAC and DHCPv6) from the
	 * provider's prefix, network.lan ip6assign.
	 */
	ipv6(bridge, ifaces) {
		if (bridge) return card('globe', 'IPv6', null, ROUTER_ONLY());
		const pppoe = uci.get('network', 'wan', 'proto') == 'pppoe', w6 = uci.get('network', 'wan6');
		const wanOn = pppoe ? uci.get('network', 'wan', 'ipv6') != '0' : !!w6 && w6.disabled != '1';
		const lanOn = !!uci.get('network', 'lan', 'ip6assign') && /^(server|relay|hybrid)$/.test(uci.get('dhcp', 'lan', 'ra') || '');
		const wan = toggle(tr('IPv6 on the internet connection', 'IPv6 untuk sambungan internet'), wanOn, tr('Asks your provider for IPv6, if it gives it.', 'Minta IPv6 daripada pembekal internet.'));
		const lan = toggle(tr('Give my devices IPv6', 'Aktifkan IPv6 untuk peranti'), lanOn, tr('Phones and computers here get IPv6 addresses from your provider’s range.', 'Peranti akan menerima alamat IPv6 daripada pembekal internet.'));

		const pfx = ifaces.flatMap(i => /^wan/.test(i.interface) ? (i['ipv6-prefix'] || []).map(p => `${p.address}/${p.mask}`) : [])[0];
		const addr = ifaces.flatMap(i => /^wan/.test(i.interface) ? (i['ipv6-address'] || []).map(a => a.address) : [])[0];
		const now = !wanOn ? null : pfx ? `Your provider gave ${pfx}.` : addr ? `This box has ${addr}, but no range for your devices yet.` : 'No IPv6 from your provider yet.';

		const go = async () => {
			const ops = [];
			if (pppoe) ops.push([ 'set', 'network', 'wan', { ipv6: wan.input.checked ? '1' : '0' } ]);
			if (wan.input.checked) {
				ops.push(w6 ? [ 'set', 'network', 'wan6', { proto: 'dhcpv6', device: '@wan' } ] : [ 'add', 'network', 'interface', { proto: 'dhcpv6', device: '@wan' }, 'wan6' ]);
				if (w6?.disabled) ops.push([ 'unset', 'network', 'wan6', 'disabled' ]);
			}
			else if (w6) ops.push([ 'set', 'network', 'wan6', { disabled: '1' } ]);
			if (lan.input.checked) {
				if (!uci.get('network', 'lan', 'ip6assign')) ops.push([ 'set', 'network', 'lan', { ip6assign: '60' } ]);
				ops.push([ 'set', 'dhcp', 'lan', { ra: 'server', dhcpv6: 'server' } ]);
			}
			else ops.push([ 'set', 'dhcp', 'lan', { ra: 'disabled', dhcpv6: 'disabled' } ]);
			/* no IPv6 outside: AAAA answers only point devices at addresses they can't reach */
			const dm = uci.get('dhcp', '@dnsmasq[0]');
			if (dm) ops.push(wan.input.checked ? [ 'unset', 'dhcp', dm['.name'], 'filter_aaaa' ] : [ 'set', 'dhcp', dm['.name'], { filter_aaaa: '1' } ]);
			await this.apply(ops, 'IPv6 saved.');
		};
		return card('globe', 'IPv6', null, h('div', {},
			now && h('p', { class: 'text-sm opacity-80 mb-2' }, now),
			wan, h('div', { class: 'mt-3' }, lan),
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, tr('Save', 'Simpan')))));
	},

	forwards(bridge, flood) {
		if (bridge) return card('globe', tr('Port forwards', 'Pemajuan port'), null, ROUTER_ONLY());
		const fwds = uci.sections('firewall', 'redirect').filter(r => (r.target || 'DNAT') == 'DNAT' && (r.src || 'wan') == 'wan');
		const add = async () => {
			const name = field('Name', { placeholder: 'e.g. Minecraft' }), proto = choice('Protocol', PROTO, 'tcp'),
			      ext = field('Outside port', { placeholder: '25565', hint: 'A port or a range like 6000-6010.' }),
			      ip = field('To device address', { placeholder: '192.168.1.50' }), port = field('Device port', { placeholder: 'Same as outside' });
			if (!await modal('Add a port forward', h('div', {}, name, proto, ext, ip, port), [ [ 'Cancel', 'btn-ghost', false ], [ 'Add', 'btn-primary', true ] ])) return;
			const v = { name: name.input.value.trim() || 'Forward', proto: proto.input.value, src: 'wan', src_dport: ext.input.value.trim(),
				dest: 'lan', dest_ip: ip.input.value.trim(), dest_port: port.input.value.trim() || ext.input.value.trim(), target: 'DNAT' };
			if (!portOk(v.src_dport) || !portOk(v.dest_port)) return toast('warn', 'Ports are numbers from 1 to 65535.');
			if (!ipOk(v.dest_ip)) return toast('warn', 'Enter the device’s address, like 192.168.1.50.');
			await this.apply([ [ 'add', 'firewall', 'redirect', v ] ], 'Port forward added.');
		};
		return card('globe', tr('Port forwards', 'Pemajuan port'), null, h('div', { class: 'space-y-3' },
			h('div', { role: 'status', class: 'alert alert-soft alert-warning text-sm' }, icon('warn'),
				'Needs a public IPv4 address. TIME home plans are behind CGNAT unless you ask TIME for a public IP; Unifi usually gives one.'),
			this.listOf(fwds, r => `${r.name || 'Forward'}`, r => `${(list(r.proto).join('+') || 'tcp+udp').toUpperCase()} ${r.src_dport} → ${r.dest_ip}:${r.dest_port || r.src_dport}`, 'firewall', 'port forward'),
			h('div', { class: 'card-actions justify-end' }, h('button', { class: 'btn btn-sm btn-primary', onclick: add }, 'Add')),
			this.flood(flood)));
	},

	/*
	 * SYN flood protection for the TCP forwards above (alphawrt-synproxy):
	 * during a flood, or always, the box answers new connections itself with
	 * syncookies and passes only completed handshakes to the device. Hidden on
	 * builds without the package.
	 */
	flood(st) {
		if (!st?.mode) return null;
		const p = st.ports || [], n = v => Number(v || 0).toLocaleString();
		const ports = `${p.length > 1 ? 'ports' : 'port'} ${p.join(', ')}`, Ports = ports[0].toUpperCase() + ports.slice(1);
		const [ level, word, text ] =
			st.mode == 'off' ? [ 'off', 'Off', 'A flood of fake connection attempts against a forwarded port goes straight to your device.' ]
			: !st.installed ? [ 'warn', 'Unavailable', 'This build lacks the kernel module for it. Port forwards work, without flood protection.' ]
			: st.state == 'no-forwards' ? [ 'off', 'Nothing to guard', 'It covers TCP port forwards, and there are none yet.' ]
			: st.state == 'skipped' ? [ 'off', 'Left to the firewall', 'Your TCP port forwards are limited by source, schedule or a block rule, so the firewall handles them as before. The system log says which.' ]
			: st.state == 'no-wan' ? [ 'off', 'Waiting', 'It starts once the internet connection is up.' ]
			: st.state != 'on' ? [ 'bad', 'Not running', 'Its rules didn’t load; the system log says why. Port forwards still work.' ]
			: st.mode == 'auto' && st.active ? [ 'warn', 'Flood', `A SYN flood is hitting ${ports}. The box answers new connections itself, so only real clients reach your device. Back to normal ${fmtTime(st.expires)} after it stops.` ]
			: st.mode == 'auto' ? [ 'ok', 'Watching', `${Ports}: if a flood of fake connection attempts starts, the box answers new connections itself and only real clients reach your device.` ]
			: [ 'ok', 'On', `${Ports}: the box answers every new connection itself and only real clients reach your device.` ];
		/* applies on change, like the Home lab switches: the card already has its primary button */
		const mode = choice('Mode', [ [ 'auto', 'Automatic (recommended)' ], [ 'always', 'Always on' ], [ 'off', 'Off' ] ], st.mode);
		mode.input.addEventListener('change', async () => {
			mode.input.disabled = true;
			const r = await call('alphawrt-synproxy', 'set', { mode: mode.input.value }).catch(e => ({ error: e.message }));
			mode.input.disabled = false;
			if (r.error) { mode.input.value = st.mode; return toast('bad', r.error); }
			toast('ok', `Flood protection: ${mode.input.selectedOptions[0].textContent.replace(/ \(.*\)$/, '').toLowerCase()}.`);
			redraw();
		});
		return h('div', { class: 'space-y-2 border-t border-base-300 pt-4' },
			h('div', { class: 'flex items-center gap-2' }, h('span', { class: 'font-medium flex-1' }, 'Flood protection'), badge(level, word)),
			h('p', { class: 'text-sm opacity-80' }, text),
			st.answered > 0 && h('p', { class: 'text-sm opacity-70' }, `Since the box started: ${n(st.answered)} connection attempts answered, ${n(st.completed)} completed by real clients.`),
			mode,
			h('p', { class: 'text-sm opacity-70' }, 'Automatic turns on within a second of a flood and off after 10 quiet minutes. Always on also covers that first second, but those connections skip hardware offload, and Windows browsers may download a little slower through it.'));
	},

	names(bridge) {
		if (bridge) return card('devices', tr('Local names', 'Nama setempat'), null, ROUTER_ONLY());
		const list = uci.sections('dhcp', 'domain');
		const add = async () => {
			const name = field('Name', { placeholder: 'nas', hint: 'Devices on your network can then use nas.lan.' }), ip = field('Address', { placeholder: '192.168.1.20' });
			if (!await modal('Add a local name', h('div', {}, name, ip), [ [ 'Cancel', 'btn-ghost', false ], [ 'Add', 'btn-primary', true ] ])) return;
			const n = name.input.value.trim().toLowerCase().replace(/\.lan$/, '');
			if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(n)) return toast('warn', 'Use letters, digits and dashes.');
			if (!ipOk(ip.input.value.trim())) return toast('warn', 'Enter an address like 192.168.1.20.');
			await this.apply([ [ 'add', 'dhcp', 'domain', { name: n, ip: ip.input.value.trim() } ] ], `${n}.lan added.`);
		};
		return card('devices', tr('Local names', 'Nama setempat'), null, h('div', { class: 'space-y-3' },
			this.listOf(list, d => `${d.name}.lan`, d => d.ip, 'dhcp', 'local name'),
			h('div', { class: 'card-actions justify-end' }, h('button', { class: 'btn btn-sm btn-primary', onclick: add }, 'Add'))));
	},

	/* a list of uci sections with a Remove button each */
	listOf(sections, title, sub, config, what) {
		if (!sections.length) return h('p', { class: 'text-sm opacity-70' }, 'None yet.');
		return h('ul', { class: 'divide-y divide-base-300' }, sections.map(s => h('li', { class: 'flex items-center gap-3 py-2' },
			h('span', { class: 'flex-1 min-w-0' }, h('span', { class: 'block font-medium truncate' }, title(s)), h('span', { class: 'block text-sm opacity-70 truncate' }, sub(s))),
			h('button', { class: 'btn btn-ghost btn-xs', onclick: async () => {
				if (await modal(`Remove this ${what}?`, null, [ [ 'Cancel', 'btn-ghost', false ], [ 'Remove', 'btn-error', true ] ])) this.apply([ [ 'remove', config, s['.name'] ] ], 'Removed.');
			} }, 'Remove'))));
	},

	async apply(ops, done) {
		const ok = await save(ops).catch(e => { toast('bad', e.message); return null; });
		if (ok != null) toast(ok ? 'ok' : 'warn', ok ? done : 'The box didn’t confirm the change, so it was undone.');
		redraw();
	}
};
