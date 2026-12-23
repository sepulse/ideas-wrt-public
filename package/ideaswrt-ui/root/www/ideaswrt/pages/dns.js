/* DNS Director: global redirection, Custom DNS 1-3, anti-bypass, per-MAC rules, DoH/DoT. */
import { h, icon, badge, card, sections, field, choice, toggle, modal, toast, redraw } from '../lib/ui.js';
import { t, tr } from '../lib/i18n.js';
import { routerMode, maybe, uci } from '../lib/rpc.js';
import { save } from '../lib/apply.js';
import { DIRECTOR_MODES, directorModeLabel, dnsDirectorSummary, dnsSettings, setClientDnsOps, validIpv4, validMac } from '../lib/dns.js';

export default {
	get title() { return t('nav_dns'); },

	async render(main) {
		const [ ifaces, leases ] = await Promise.all([
			maybe('network.interface', 'dump').then(r => r.interface || []),
			maybe('luci-rpc', 'getDHCPLeases', { family: 4 }).then(r => r.dhcp_leases || []),
			uci.load('dnsdirector', 'dnsproxy', 'dhcp', 'network', 'ideaswrt')
		]);
		const ap = routerMode() == 'ap', bridge = routerMode() == 'bridge';
		const ds = dnsDirectorSummary();
		main.append(h('div', { class: 'flex flex-wrap items-center justify-between gap-2' },
			h('h1', {}, this.title),
			badge(ds.enabled ? 'ok' : 'off', ds.enabled ? `${tr('Active', 'Aktif')} · ${ds.modeLabel}` : tr('Off', 'Mati'))));
		if (ap || bridge)
			return main.append(card('shield', this.title, badge('off', tr('Unavailable', 'Tidak tersedia')),
				h('p', { class: 'settings-hint' }, tr('DNS Director runs in Router mode only.', 'DNS Director hanya berfungsi dalam mod Router.'))));

		main.append(sections(this.title, [
			[ t('nav_dns'), this.engineCard(), this.clientsCard(leases) ],
			[ t('dns_upstream'), dnsSettings({ ap, bridge, live: ifaces.find(i => i.interface == 'wan'), showRebind: true }) ]
		]));
	},

	engineCard() {
		const g = uci.get('dnsdirector', 'global') || {};
		const enabled = toggle(tr('Enable DNS Director', 'Aktifkan DNS Director'), g.enabled == '1',
			tr('Redirects LAN & Guest Port 53 (TCP/UDP) via nftables before WAN forwarding.', 'Melencongkan DNS Port 53 LAN & Tetamu melalui nftables.'));
		const mode = choice(t('dns_global'), DIRECTOR_MODES(g), g.mode || 'router');
		const c = [ 1, 2, 3 ].map(i => field(`Custom DNS ${i}`, { value: g['custom' + i] || '', placeholder: [ '94.140.14.14', '1.1.1.3', '192.168.50.10' ][i - 1] }));
		const strictDot = toggle(tr('Block Port 853 (DoT / DoQ)', 'Sekat Port 853 (DoT / DoQ)'), g.strict_dot == '1',
			tr('Blocks Android Private DNS & DoT bypass.', 'Menghalang pintasan Private DNS & DoT.'));
		const blockDoh = toggle(tr('Block DoH & Private Relay', 'Sekat DoH & Private Relay'), g.block_doh == '1',
			tr('Blocks Firefox canary, iCloud Private Relay & DoH domains.', 'Menyekat kanari Firefox, iCloud Private Relay & domain DoH.'));

		const go = async () => {
			const v = c.map(x => x.input.value.trim());
			for (let i = 0; i < 3; i++)
				if (v[i] && !validIpv4(v[i])) return toast('warn', `Custom DNS ${i + 1}: ${tr('Invalid IPv4.', 'IPv4 tidak sah.')}`);
			const m = mode.input.value, ci = /^custom([123])$/.exec(m)?.[1];
			if (enabled.input.checked && ci && !v[ci - 1])
				return toast('warn', tr(`Set Custom DNS ${ci} IPv4 first.`, `Tetapkan IPv4 Custom DNS ${ci} dahulu.`));
			const vals = {
				enabled: enabled.input.checked ? '1' : '0', mode: m,
				strict_dot: strictDot.input.checked ? '1' : '0', block_doh: blockDoh.input.checked ? '1' : '0',
				custom1: v[0], custom2: v[1], custom3: v[2]
			};
			const ok = await save([ [ 'set', 'dnsdirector', 'global', vals, 'global' ] ], { what: tr('Saving DNS Director', 'Menyimpan DNS Director') }).catch(e => { toast('bad', e.message); return null; });
			if (ok != null) toast(ok ? 'ok' : 'warn', ok ? tr('Saved.', 'Disimpan.') : tr('Reverted.', 'Dibatalkan.'));
			redraw();
		};

		const el = card('shield', tr('DNS Director Engine', 'Enjin DNS Director'),
			g.enabled == '1' ? badge('ok', tr('Enabled', 'Aktif')) : badge('off', tr('Off', 'Mati')),
			h('div', { class: 'space-y-4' }, enabled, mode,
				h('div', { class: 'grid grid-cols-1 sm:grid-cols-3 gap-3' }, ...c),
				h('div', { class: 'border-t border-base-300 pt-3 space-y-2' }, strictDot, blockDoh),
				h('div', { class: 'card-actions justify-end' },
					h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: go }, tr('Save', 'Simpan')))));
		el.classList.add('full-span');
		return el;
	},

	clientsCard(leases) {
		const g = uci.get('dnsdirector', 'global') || {}, clients = uci.sections('dnsdirector', 'client');
		const known = new Map();
		for (const s of uci.sections('dhcp', 'host')) if (s.mac) known.set(String(s.mac).toUpperCase(), s.name || s.ip || s.mac);
		for (const l of leases) if (l.macaddr) known.set(String(l.macaddr).toUpperCase(), l.hostname || l.ipaddr || l.macaddr);

		const openForm = async ex => {
			const pick = !ex && choice(tr('Connected device', 'Peranti bersambung'),
				[ [ '', tr('Select DHCP device or enter MAC…', 'Pilih peranti DHCP atau taip MAC…') ], ...[ ...known ].map(([ m, n ]) => [ m, `${n} (${m})` ]) ], '');
			const macF = field('MAC', { value: ex?.mac || '', placeholder: 'AA:BB:CC:DD:EE:FF' });
			const nameF = field(tr('Name', 'Nama'), { value: ex?.name || '', placeholder: 'Kids-iPad' });
			const modeF = choice(tr('DNS rule', 'Peraturan DNS'), DIRECTOR_MODES(g), ex?.mode || 'adguard_family');
			if (pick) pick.input.onchange = () => { const m = pick.input.value; if (m) { macF.input.value = m; if (!nameF.input.value) nameF.input.value = known.get(m) || ''; } };
			if (!await modal(ex ? tr('Edit rule', 'Ubah peraturan') : tr('Add device rule', 'Tambah peraturan'),
				h('div', { class: 'space-y-3' }, pick, macF, nameF, modeF),
				[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Save', 'Simpan'), 'btn-primary', true ] ])) return;
			const mac = macF.input.value.trim().toUpperCase(), name = nameF.input.value.trim() || known.get(mac) || mac, mode = modeF.input.value;
			if (!validMac(mac)) return toast('warn', tr('Invalid MAC.', 'MAC tidak sah.'));
			if (/^custom[123]$/.test(mode) && !g[mode]) return toast('warn', tr(`Set ${mode} IPv4 first.`, `Tetapkan IPv4 ${mode} dahulu.`));
			const ops = ex && ex.mac?.toUpperCase() != mac ? [ [ 'remove', 'dnsdirector', ex['.name'] ], ...setClientDnsOps(mac, name, mode) ] : setClientDnsOps(mac, name, mode);
			if (await save(ops, { what: tr('Saving', 'Menyimpan') }).catch(e => { toast('bad', e.message); return null; })) { toast('ok', tr('Saved.', 'Disimpan.')); redraw(); }
		};

		const del = async c => {
			if (!await modal(tr(`Remove ${c.name || c.mac}?`, `Buang ${c.name || c.mac}?`), null, [ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Remove', 'Buang'), 'btn-error', true ] ])) return;
			if (await save([ [ 'remove', 'dnsdirector', c['.name'] ] ], { what: tr('Removing', 'Membuang') }).catch(e => { toast('bad', e.message); return null; })) { toast('ok', tr('Removed.', 'Dibuang.')); redraw(); }
		};

		const el = card('devices', t('dns_clients'), h('span', { class: 'badge badge-soft badge-neutral text-xs' }, String(clients.length)),
			h('div', { class: 'space-y-3' },
				clients.length ? h('div', { class: 'overflow-x-auto' }, h('table', { class: 'data-tbl' },
					h('thead', {}, h('tr', {}, h('th', {}, tr('Device', 'Peranti')), h('th', {}, 'MAC'), h('th', {}, tr('Rule', 'Peraturan')), h('th', {}))),
					h('tbody', {}, clients.map(c => h('tr', {},
						h('td', { class: 'font-medium min-w-28' }, c.name || '—'),
						h('td', { class: 'font-mono text-xs whitespace-nowrap' }, c.mac),
						h('td', { class: 'whitespace-nowrap' }, h('span', { class: 'badge badge-soft badge-primary badge-xs' }, directorModeLabel(c.mode, g))),
						h('td', { class: 'text-right whitespace-nowrap' },
							h('button', { type: 'button', class: 'btn btn-ghost btn-xs', onclick: () => openForm(c) }, tr('Edit', 'Ubah')),
							h('button', { type: 'button', class: 'btn btn-ghost btn-xs text-error', onclick: () => del(c) }, icon('trash', 'size-3.5'))))))))
					: h('p', { class: 'text-sm opacity-70' }, tr('All devices follow Global redirection.', 'Semua peranti mengikut lencongan global.')),
				h('div', { class: 'card-actions justify-end' },
					h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: () => openForm() }, icon('plus', 'size-4'), tr('Add rule', 'Tambah peraturan')))));
		el.classList.add('full-span');
		return el;
	}
};
