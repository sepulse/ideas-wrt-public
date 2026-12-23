import { h, icon, badge, field, choice, toggle, modal, toast, redraw, fmtTime } from '../lib/ui.js';
import { call, maybe, uci, list, routerMode } from '../lib/rpc.js';
import { t, tr } from '../lib/i18n.js';
import { save } from '../lib/apply.js';
import { DIRECTOR_MODES, directorModeLabel, setClientDnsOps, validIpv4 } from '../lib/dns.js';

const BAND = { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' };

function deviceIcon(d) {
	if (d.blocked) return 'block';
	const n = (d.name || '').toLowerCase();
	if (/iphone|ipad|pixel|galaxy|android|phone|redmi|xiaomi|oppo|vivo|huawei|oneplus/.test(n)) return 'phone_dev';
	if (/tv|roku|chromecast|appletv|bravia|lgwebos|firetv|shield/.test(n)) return 'tv';
	if (/macbook|imac|laptop|desktop|thinkpad|pc|workstation|windows|ubuntu|linux/.test(n)) return 'laptop';
	return d.w ? 'wifi' : 'cable';
}

function signalBars(dbm) {
	if (dbm == null) return null;
	const level = dbm >= -58 ? 4 : dbm >= -68 ? 3 : dbm >= -76 ? 2 : 1;
	const tone = level >= 3 ? 'text-success' : level == 2 ? 'text-warning' : 'text-error';
	return h('span', { class: `sig-bars ${tone}`, title: `${dbm} dBm` },
		[ 1, 2, 3, 4 ].map(i => h('i', { class: i <= level ? 'on' : '' })));
}

export default {
	get title() { return t('nav_devices'); },

	async render(main, { advanced }) {
		await uci.load('wireless', 'dhcp', 'ideaswrt', 'firewall', 'dnsdirector');
		const bridge = uci.get('ideaswrt', 'setup', 'mode') == 'bridge';
		const canBlock = !bridge && uci.get('dhcp', 'lan', 'ignore') != '1';
		const head = h('h1', { class: 'text-2xl font-bold' }, t('nav_devices')), box = h('div');
		const label = tr('Search by name, IP or MAC', 'Cari nama, IP atau MAC');
		const search = h('input', { type: 'search', class: 'input w-full', 'aria-label': label, placeholder: label });
		const filtersEl = h('div', { class: 'chip-row' });
		let filter = 'all', devices = [], named = {};
		search.oninput = () => display();
		main.append(h('div', { class: 'device-toolbar' }, head,
			h('label', { class: 'device-search' }, icon('search'), search)), filtersEl, box);
		if (bridge)
			main.append(h('p', { class: 'text-sm opacity-70' }, tr('In bridge mode your devices are on your own router; only devices on this box’s other ports and Wi-Fi show here.',
				'Dalam mod bridge, peranti diuruskan oleh router utama; hanya peranti pada port dan Wi-Fi router ini dipaparkan.')));

		const toggleBlock = async (d, e) => {
			e.stopPropagation();
			const macs = list(uci.get('firewall', 'ideaswrt_blocked', 'mac')).filter(m => m.toUpperCase() != d.mac);
			const nextBlock = !d.blocked;
			if (nextBlock) macs.push(d.mac);
			const ops = [
				uci.get('firewall', 'ideaswrt_blocked')
					? macs.length ? [ 'set', 'firewall', 'ideaswrt_blocked', { mac: macs } ] : [ 'unset', 'firewall', 'ideaswrt_blocked', 'mac' ]
					: [ 'add', 'firewall', 'ideaswrt_block', { mac: macs }, 'ideaswrt_blocked' ]
			];
			if (!uci.get('firewall', 'ideaswrt_block'))
				ops.push([ 'add', 'firewall', 'include', { type: 'script', path: '/usr/libexec/ideaswrt-ui/block', fw4_compatible: '1' }, 'ideaswrt_block' ]);
			const r = await save(ops, { what: nextBlock ? tr('Pausing internet', 'Menyekat internet') : tr('Unblocking', 'Membuka sekatan') }).catch(err => { toast('bad', err.message); return null; });
			if (r) { toast('ok', nextBlock ? tr(`${d.name || d.mac} paused.`, `${d.name || d.mac} disekat.`) : tr(`${d.name || d.mac} unblocked.`, `${d.name || d.mac} dibuka semula.`)); redraw(); }
		};

		const tick = async () => {
			const [ leases, hints, wstatus ] = await Promise.all([
				maybe('luci-rpc', 'getDHCPLeases', { family: 4 }).then(r => r.dhcp_leases || []),
				maybe('luci-rpc', 'getHostHints'),
				maybe('luci-rpc', 'getWirelessDevices')
			]);
			const radioOf = {}, guestIf = {};
			for (const [ radio, r ] of Object.entries(wstatus))
				for (const i of r.interfaces || []) if (i.ifname) {
					radioOf[i.ifname] = radio;
					if (/^guest_/.test(i.section || '')) guestIf[i.ifname] = true;
				}
			const wifi = {};
			await Promise.all(Object.keys(radioOf).map(dev => maybe('iwinfo', 'assoclist', { device: dev }).then(r => {
				for (const a of r.results || []) wifi[a.mac.toUpperCase()] = { ...a, guest: !!guestIf[dev], band: BAND[uci.get('wireless', radioOf[dev], 'band')] || '' };
			})));

			named = Object.fromEntries(uci.sections('dhcp', 'host').flatMap(s => list(s.mac).map(m => [ m.toUpperCase(), s ])));
			const rows = new Map();
			for (const l of leases) rows.set(String(l.macaddr).toUpperCase(), { name: l.hostname, ip: l.ipaddr });
			const blocked = new Set(list(uci.get('firewall', 'ideaswrt_blocked', 'mac')).map(m => m.toUpperCase()));
			for (const mac of [ ...Object.keys(wifi), ...blocked ]) if (!rows.has(mac)) rows.set(mac, { name: hints[mac.toLowerCase()]?.name || hints[mac]?.name, ip: (hints[mac]?.ipaddrs || [])[0] });
			const dnsMap = Object.fromEntries(uci.sections('dnsdirector', 'client').map(c => [ String(c.mac || '').toUpperCase(), c ]));
			devices = [ ...rows ].map(([ mac, d ]) => ({ mac, ...d, name: named[mac]?.name || d.name, fixed: !!named[mac]?.ip, w: wifi[mac], blocked: blocked.has(mac), dnsRule: dnsMap[mac] }))
				.sort((a, b) => !a.name - !b.name || (a.name || '').localeCompare(b.name || ''));
			display();
		};

		const display = () => {
			const counts = {
				all: devices.length,
				wifi: devices.filter(d => d.w).length,
				wired: devices.filter(d => !d.w && !d.blocked).length,
				blocked: devices.filter(d => d.blocked).length
			};
			filtersEl.replaceChildren(...[
				[ 'all', tr('All', 'Semua') ],
				[ 'wifi', 'Wi-Fi' ],
				[ 'wired', tr('Wired', 'Kabel') ],
				[ 'blocked', tr('Blocked', 'Disekat') ]
			].map(([ id, lbl ]) => h('button', {
				type: 'button',
				class: `btn btn-xs ${filter == id ? 'btn-primary' : 'btn-ghost border border-base-300'}`,
				onclick: () => { filter = id; display(); }
			}, `${lbl} (${counts[id]})`)));

			const query = search.value.trim().toLowerCase();
			const devs = devices.filter(d => {
				if (filter == 'wifi' && !d.w) return false;
				if (filter == 'wired' && (d.w || d.blocked)) return false;
				if (filter == 'blocked' && !d.blocked) return false;
				return [ d.name, d.ip, d.mac ].join(' ').toLowerCase().includes(query);
			});
			head.replaceChildren(t('nav_devices') + ' ', h('span', { class: 'badge badge-neutral badge-soft align-middle' }, devs.length));
			box.replaceChildren(!devs.length ? h('p', { class: 'opacity-70 py-4' }, query ? tr('No matching devices.', 'Tiada peranti yang sepadan.') : tr('No devices found.', 'Tiada peranti ditemui.'))
				: h('ul', { class: 'device-list card bg-base-100 border border-base-300 divide-y divide-base-300' }, devs.map(d => {
					const rate = d.w?.rx?.rate ? ` · ${Math.round(d.w.rx.rate / 1000)} Mbps` : '';
					return h('li', { class: 'flex items-center hover:bg-base-200' },
						h('button', { type: 'button', class: 'flex-1 min-w-0 flex items-center gap-3 px-4 py-3 text-left cursor-pointer',
							onclick: () => this.rename(d, named[d.mac], bridge, advanced) },
							h('span', { class: `shrink-0 ${d.blocked ? 'text-error' : 'text-primary'}` }, icon(deviceIcon(d))),
							h('span', { class: 'flex-1 min-w-0' },
								h('span', { class: 'flex items-center gap-1.5 flex-wrap' },
									h('span', { class: 'font-medium truncate' }, d.name || tr('Unnamed device', 'Peranti tanpa nama')),
									d.fixed && h('span', { class: 'badge badge-soft badge-neutral badge-xs' }, tr('Static', 'Statik')),
									d.dnsRule && h('span', { class: 'badge badge-soft badge-primary badge-xs' }, 'DNS: ' + directorModeLabel(d.dnsRule.mode).split(' (')[0]),
									d.w?.guest && h('span', { class: 'badge badge-soft badge-warning badge-xs' }, tr('Guest', 'Tetamu')),
									d.blocked && badge('bad', tr('Blocked', 'Disekat'))),
								h('span', { class: 'flex items-center gap-2 text-xs opacity-70 truncate mt-0.5' },
									d.w && signalBars(d.w.signal),
									d.blocked && !d.ip && !d.w ? tr('Not connected', 'Tidak bersambung') : d.w
										? !advanced ? `Wi-Fi ${d.w.band}` : `Wi-Fi ${d.w.band} · ${d.w.signal} dBm${rate}${d.w.connected_time ? ` · ${fmtTime(d.w.connected_time)}` : ''}`
										: tr('Wired Ethernet', 'Kabel Ethernet'),
									d.ip && h('span', { class: 'sm:hidden font-mono' }, '· ' + d.ip))),
							h('span', { class: 'device-ip font-mono hidden sm:inline' }, d.ip || '')),
						canBlock && h('button', { type: 'button', class: `btn btn-xs mr-3 shrink-0 ${d.blocked ? 'btn-success btn-soft' : 'btn-ghost border border-base-300'}`,
							title: d.blocked ? tr('Unblock internet', 'Buka sekatan') : tr('Pause internet', 'Jeda internet'),
							onclick: e => toggleBlock(d, e) }, d.blocked ? tr('Unblock', 'Buka') : tr('Pause', 'Jeda')));
				})));
		};
		await tick();
		return tick;
	},

	async rename(d, host, bridge, advanced) {
		const routerOnly = !bridge && routerMode() != 'ap';
		const f = field(tr('Name', 'Nama'), { value: d.name || '', placeholder: 'LivingRoom-TV', maxlength: 63,
			hint: tr('Letters, digits and dashes. This box and your other devices then know it by this name.', 'Gunakan huruf, angka dan tanda sempang.') });
		const keep = routerOnly && toggle(tr('Always give it the same IP (Static Lease)', 'Tetapkan IP statik (Static Lease)'), !!host?.ip,
			tr('Handy for printers, NAS servers and port forwards.', 'Sesuai untuk pencetak, NAS dan pemajuan port.'));
		const ip = routerOnly && field(tr('IP Address', 'Alamat IP'), { value: host?.ip || d.ip || '', placeholder: '192.168.50.50' });
		if (keep && ip) {
			const syncIp = () => { ip.hidden = !keep.input.checked; };
			keep.input.addEventListener('change', syncIp);
			syncIp();
		}
		const block = routerOnly && uci.get('dhcp', 'lan', 'ignore') != '1' && toggle(tr('Block its Internet', 'Sekat internet'), d.blocked,
			tr('It stays connected to Wi-Fi and your network, but can’t reach the Internet until you unblock it.', 'Peranti kekal dalam rangkaian tetapi tidak boleh mengakses internet sehingga sekatan dibuka.'));
		const gDns = uci.get('dnsdirector', 'global') || {};
		const curDns = d.dnsRule?.mode || '';
		const dnsRule = routerOnly && choice(tr('DNS Director rule', 'Peraturan DNS Director'),
			[ [ '', tr('Global default', 'Lalai global') ], ...DIRECTOR_MODES(gDns) ], curDns);
		const wake = h('button', { type: 'button', class: 'btn btn-outline btn-sm mt-3', onclick: async () => {
			const r = await call('ideaswrt-homelab', 'wol', { mac: d.mac }).catch(e => ({ error: e.message }));
			toast(r.ok ? 'ok' : 'bad', r.ok ? tr('Wake-up packet sent.', 'Paket Wake-on-LAN dihantar.') : r.error || tr('Sending wake-up failed.', 'Gagal menghantar Wake-on-LAN.'));
		} }, icon('restart', 'size-4'), tr('Wake it up (Wake-on-LAN)', 'Hidupkan (Wake-on-LAN)'));

		const ok = await modal(d.name || tr('Device', 'Peranti'), h('div', {}, f,
			keep && h('div', { class: 'mt-3' }, keep), ip,
			dnsRule && h('div', { class: 'mt-3' }, dnsRule),
			block && h('div', { class: 'mt-3' }, block),
			h('p', { class: 'text-xs opacity-60 font-mono mt-2' }, `MAC ${d.mac}${d.ip ? ` · IP ${d.ip}` : ''}`),
			advanced && wake),
			[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Save', 'Simpan'), 'btn-primary', true ] ]);
		if (!ok) return;
		const name = f.input.value.trim().replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
		const addr = ip ? ip.input.value.trim() : '';
		const wantStatic = keep ? keep.input.checked : !!host?.ip;
		const ops = [], done = [];

		if (name != (d.name || '') || wantStatic != !!host?.ip || (keep && wantStatic && addr != host?.ip)) {
			if (!name) return toast('warn', tr('Use letters, digits or dashes.', 'Gunakan huruf, angka atau tanda sempang.'));
			if (keep && wantStatic && !validIpv4(addr)) return toast('warn', tr('Enter an address like 192.168.50.50.', 'Masukkan alamat seperti 192.168.50.50.'));
			const v = { name, mac: d.mac, ...(wantStatic ? { ip: addr || host?.ip } : {}) };
			ops.push(...(host ? [ [ 'set', 'dhcp', host['.name'], v ], !wantStatic && host.ip && [ 'unset', 'dhcp', host['.name'], 'ip' ] ].filter(Boolean)
				: [ [ 'add', 'dhcp', 'host', v ] ]));
			done.push(keep && wantStatic ? `${name} → ${addr}.` : tr('Device name saved.', 'Nama peranti disimpan.'));
		}
		if (block && block.input.checked != d.blocked) {
			const macs = list(uci.get('firewall', 'ideaswrt_blocked', 'mac')).filter(m => m.toUpperCase() != d.mac);
			if (block.input.checked) macs.push(d.mac);
			ops.push(uci.get('firewall', 'ideaswrt_blocked')
				? macs.length ? [ 'set', 'firewall', 'ideaswrt_blocked', { mac: macs } ] : [ 'unset', 'firewall', 'ideaswrt_blocked', 'mac' ]
				: [ 'add', 'firewall', 'ideaswrt_block', { mac: macs }, 'ideaswrt_blocked' ]);
			if (!uci.get('firewall', 'ideaswrt_block'))
				ops.push([ 'add', 'firewall', 'include', { type: 'script', path: '/usr/libexec/ideaswrt-ui/block', fw4_compatible: '1' }, 'ideaswrt_block' ]);
			done.push(block.input.checked ? `${name || d.mac} blocked.` : `${name || d.mac} unblocked.`);
		}
		if (dnsRule && dnsRule.input.value != curDns) {
			const nextMode = dnsRule.input.value;
			if (/^custom[123]$/.test(nextMode) && !gDns[nextMode])
				return toast('warn', tr(`Set ${nextMode} IPv4 in DNS Director first.`, `Tetapkan alamat IPv4 ${nextMode} dalam DNS Director dahulu.`));
			ops.push(...setClientDnsOps(d.mac, name || d.name || d.mac, nextMode));
			done.push(nextMode ? `DNS → ${directorModeLabel(nextMode, gDns)}.` : tr('DNS rule reset to global.', 'Peraturan DNS ditetapkan ke lalai global.'));
		}
		if (!ops.length) return;
		const r = await save(ops, { what: tr('Saving', 'Menyimpan') }).catch(e => { toast('bad', e.message); return null; });
		if (r === false) toast('warn', tr('The box didn’t confirm the change, so it was undone.', 'Perubahan dibatalkan kerana tidak disahkan.'));
		else if (r) toast('ok', done.join(' '));
		redraw();
	}
};
