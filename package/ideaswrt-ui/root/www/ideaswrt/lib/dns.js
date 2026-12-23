import { h, card, badge, field, choice, toggle, toast, redraw } from './ui.js';
import { t, tr } from './i18n.js';
import { uci, list } from './rpc.js';
import { save } from './apply.js';

const doh = x => `https://${x}/dns-query`, dot = x => `tls://${x}`, BS = [ '1.1.1.1', '8.8.8.8' ];
const UP = () => [
	[ 'google', 'Google Public DNS (DoH · ECS)', tr('Fast CDN routing via ECS.', 'CDN pantas (ECS).'), [ doh('dns.google') ], [ doh('cloudflare-dns.com'), dot('dns.quad9.net') ] ],
	[ 'cloudflare', 'Cloudflare 1.1.1.1 (DoH)', tr('Privacy-first, unfiltered.', 'Privasi, tanpa tapisan.'), [ doh('cloudflare-dns.com') ], [ dot('1.0.0.1') ] ],
	[ 'cloudflare_malware', 'Cloudflare Malware (DoH)', tr('Blocks malware & phishing.', 'Sekat hasad & pancingan.'), [ doh('security.cloudflare-dns.com') ], [ dot('1.1.1.2') ] ],
	[ 'cloudflare_family', 'Cloudflare Family (DoH)', tr('Blocks malware & adult.', 'Sekat hasad & dewasa.'), [ doh('family.cloudflare-dns.com') ], [ dot('1.1.1.3') ] ],
	[ 'quad9', 'Quad9 Secure (DoH/DoT)', tr('Threat blocking.', 'Sekatan ancaman.'), [ doh('dns.quad9.net') ], [ dot('dns.quad9.net') ], [ '9.9.9.9', '1.1.1.1' ] ],
	[ 'adguard', 'AdGuard DNS (DoH)', tr('Blocks ads & trackers.', 'Sekat iklan & penjejak.'), [ doh('dns.adguard-dns.com') ], [ dot('dns.adguard-dns.com') ], [ '94.140.14.14', '1.1.1.1' ] ],
	[ 'adguard_family', 'AdGuard Family (DoH)', tr('Blocks ads & adult.', 'Sekat iklan & dewasa.'), [ doh('family.adguard-dns.com') ], [ dot('family.adguard-dns.com') ], [ '94.140.14.15', '1.1.1.1' ] ],
	[ 'custom', tr('Custom DoH / DoT', 'DoH / DoT Tersuai'), tr('Custom https://, tls://, quic:// or IP.', 'Pelayan https://, tls://, quic:// atau IP.'), [], [ doh('cloudflare-dns.com'), dot('dns.quad9.net') ] ],
	[ 'auto', tr('ISP Automatic', 'Automatik ISP'), tr('Plain WAN ISP DNS.', 'DNS WAN ISP biasa.'), [], [] ]
];

const STATIC_MODES = [
	[ 'adguard', 'AdGuard DNS', '94.140.14.14' ],
	[ 'adguard_family', 'AdGuard Family', '94.140.14.15' ],
	[ 'quad9', 'Quad9 Secure', '9.9.9.9' ],
	[ 'cloudflare', 'Cloudflare', '1.1.1.1' ],
	[ 'cloudflare_malware', 'Cloudflare Malware', '1.1.1.2' ],
	[ 'cloudflare_family', 'Cloudflare Family', '1.1.1.3' ],
	[ 'opendns', 'OpenDNS', '208.67.222.222' ],
	[ 'opendns_family', 'OpenDNS Family', '208.67.222.123' ],
	[ 'cleanbrowsing_security', 'CleanBrowsing Security', '185.228.168.9' ],
	[ 'cleanbrowsing_family', 'CleanBrowsing Family', '185.228.168.168' ]
].map(([ id, n, ip ]) => [ id, `${n} (${ip})` ]);

export const validIpv4 = v => {
	if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(v)) return false;
	const n = v.split('.').map(Number);
	return n.every(x => x < 256) && n[0] > 0 && n[0] != 127 && n[0] < 224;
};

export const validMac = v => /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(v);

function validUpstream(v) {
	if (/^(https|tls|quic|sdns):\/\/[^\s'"\\`$;|&<>]+$/i.test(v) || validIpv4(v)) return v;
	if (v.includes(':') && /^[a-f\d:.]+$/i.test(v)) {
		try {
			const ip = new URL('http://[' + v + ']/').hostname.slice(1, -1);
			return /^(::1?$|ff|::ffff:)/.test(ip) ? null : ip;
		} catch { return null; }
	}
	return null;
}

export function DIRECTOR_MODES(g = uci.get('dnsdirector', 'global') || {}) {
	const c = (k, n) => g[k] ? `Custom ${n} (${g[k]})` : `Custom ${n}`;
	return [
		[ 'router', tr('Router (Encrypted DNSProxy)', 'Router (DNSProxy Tersulit)') ],
		[ 'no_redir', tr('No Redirection', 'Tiada Lencongan') ],
		...STATIC_MODES,
		[ 'custom1', c('custom1', 1) ], [ 'custom2', c('custom2', 2) ], [ 'custom3', c('custom3', 3) ]
	];
}

export const directorModeLabel = (mode, g) => DIRECTOR_MODES(g).find(([ id ]) => id == mode)?.[1] || mode || 'Router';

export function upstreamLabel() {
	const dm = uci.get('dhcp', '@dnsmasq[0]') || {};
	const srv = list(dm.server).filter(s => !s.startsWith('/'));
	if (dm.noresolv != '1' || !srv.length) return tr('ISP Automatic', 'Automatik ISP');
	if (srv.some(s => s.startsWith('127.0.0.1#'))) {
		const up = list(uci.get('dnsproxy', 'servers', 'upstream'));
		const hit = UP().find(r => r[3].length && up[0] == r[3][0]);
		return hit ? hit[1] : up[0] ? `DoH/DoT (${up[0].replace(/^https?:\/\//, '').split('/')[0]})` : 'DNSProxy';
	}
	return srv[0];
}

export function dnsDirectorSummary() {
	const g = uci.get('dnsdirector', 'global') || {};
	const strictDot = g.strict_dot == '1', blockDoh = g.block_doh == '1';
	const mode = g.mode || 'router';
	return {
		enabled: g.enabled == '1', mode, modeLabel: directorModeLabel(mode, g),
		upstream: upstreamLabel(), clientCount: uci.sections('dnsdirector', 'client').length,
		strictDot, blockDoh, antiBypass: strictDot || blockDoh
	};
}

export function setClientDnsOps(mac, name, mode) {
	const norm = mac.toUpperCase();
	const cur = uci.sections('dnsdirector', 'client').find(c => String(c.mac || '').toUpperCase() == norm);
	if (!mode) return cur ? [ [ 'remove', 'dnsdirector', cur['.name'] ] ] : [];
	const vals = { mac: norm, name: name || norm, mode };
	return [ cur ? [ 'set', 'dnsdirector', cur['.name'], vals ] : [ 'add', 'dnsdirector', 'client', vals ] ];
}

export function dnsDirectorCard() {
	const ds = dnsDirectorSummary();
	return card('shield', t('nav_dns'),
		ds.enabled ? badge('ok', tr('Active', 'Aktif')) : badge('off', tr('Off', 'Mati')),
		h('div', { class: 'space-y-2 text-sm' },
			h('p', { class: 'opacity-80' }, tr('Enforce Router DoH/DoT or filtered DNS per MAC on Port 53, with Port 853 & DoH anti-bypass.',
				'Kuatkuasakan DoH/DoT router atau DNS tertapis mengikut MAC pada Port 53, dengan anti-pintas Port 853 & DoH.')),
			h('div', { class: 'flex flex-wrap gap-1.5 text-xs' },
				h('span', { class: 'badge badge-soft badge-primary' }, `${t('dns_global')}: ${ds.enabled ? ds.modeLabel : tr('Off', 'Mati')}`),
				h('span', { class: 'badge badge-soft badge-neutral' }, `${ds.clientCount} ${tr('MAC rules', 'peraturan MAC')}`),
				ds.antiBypass && h('span', { class: 'badge badge-soft badge-success' }, t('dns_antibypass')))),
		[ tr('Open DNS Director', 'Buka DNS Director'), '#/dns' ]);
}

export function dnsSettings({ ap, bridge, live, compact = false, showRebind = false }) {
	const title = tr('Encrypted Upstream DNS (DoH/DoT)', 'DNS Hulu Tersulit (DoH/DoT)');
	const hint = txt => h('p', { class: 'settings-hint' }, txt);
	if (ap || bridge) return card('globe', title, null, hint(tr('Configure DNS on the external/main router in this mode.', 'Tetapkan DNS pada router utama dalam mod ini.')));

	const dm = uci.get('dhcp', '@dnsmasq[0]');
	if (!dm?.['.name'] || dm.port == '0' || uci.sections('dhcp', 'dnsmasq').length != 1)
		return compact ? { el: hint(tr('DNS unavailable. Check LuCI.', 'DNS tidak tersedia.')), read: () => ({ label: tr('Unchanged', 'Tidak berubah'), ops: [] }) }
			: card('globe', title, null, hint(tr('Check DNS in LuCI first.', 'Semak DNS di LuCI dahulu.')));

	const proxy = uci.get('dnsproxy', 'global') || {};
	const port = proxy.listen_port || '5353', endpoint = '127.0.0.1#' + port;
	const servers = list(dm.server), scoped = servers.filter(s => s.startsWith('/')), dmUp = servers.filter(s => !s.startsWith('/'));
	const direct = dm.noresolv == '1', proxyUp = list(uci.get('dnsproxy', 'servers', 'upstream'));
	const options = UP(), usesProxy = direct && dmUp.length == 1 && dmUp[0] == endpoint && proxy.enabled != '0';
	const hit = usesProxy && options.find(r => r[3].length && proxyUp[0] == r[3][0]);
	const current = !direct && !dmUp.length ? 'auto' : hit ? hit[0] : (usesProxy || direct) ? 'custom' : '';

	const manual = field(tr('Custom DoH/DoT or IP', 'DoH/DoT atau IP tersuai'), {
		value: current == 'custom' ? (usesProxy ? proxyUp : dmUp).join(' ') : '',
		placeholder: 'https://dns.nextdns.io/id  tls://dns.quad9.net'
	});
	const rebindOn = dm.rebind_protection != '0';
	const rebindSw = showRebind && toggle(tr('DNS Rebind Protection', 'Perlindungan DNS Rebind'), rebindOn,
		tr('Blocks external DNS replies pointing to private LAN IPs.', 'Menyekat jawapan DNS luar ke IP LAN peribadi.'));
	const rebindDom = showRebind && field(tr('Rebind whitelist (optional)', 'Senarai putih Rebind (pilihan)'), {
		value: list(dm.rebind_domain).join(' '), placeholder: 'plex.direct home.lan'
	});
	const error = h('p', { role: 'alert', class: 'text-error text-sm empty:hidden' });
	const apply = h('button', { type: 'submit', class: 'btn btn-primary' }, tr('Save DNS', 'Simpan DNS'));
	const summary = h('div', { class: 'dns-selection', 'aria-live': 'polite' });
	let selected = current;

	const sync = () => {
		manual.hidden = selected != 'custom';
		if (rebindDom) rebindDom.hidden = !rebindSw.input.checked;
		error.textContent = '';
		const row = options.find(r => r[0] == selected);
		const eps = selected == 'auto' ? list(live?.['dns-server']) : row?.[3] || [];
		summary.replaceChildren(...[
			h('strong', {}, row?.[1] || tr('Existing configuration', 'Konfigurasi semasa')),
			h('span', { class: 'text-xs font-mono opacity-80' }, selected == 'custom' ? (manual.input.value.trim() || 'Custom') : eps.join(' · ') || 'WAN DNS'),
			selected && hint(selected == 'auto' ? tr('Plain ISP DNS (unencrypted).', 'DNS ISP biasa tanpa penyulitan.')
				: `dnsproxy 127.0.0.1:${port} · HTTP/3 DoH/DoT`)
		].filter(Boolean));
	};

	const changes = () => {
		const ops = [], key = dm['.name'], dmVals = {};
		const own = list(uci.get('network', 'lan', 'ipaddr')).map(ip => ip.split('/')[0]);
		const row = options.find(r => r[0] == selected);
		if (selected && (selected != current || selected == 'custom')) {
			if (selected == 'auto') {
				if (scoped.length) dmVals.server = scoped;
				else if (dm.server != null) ops.push([ 'unset', 'dhcp', key, 'server' ]);
				if (dm.noresolv != null) ops.push([ 'unset', 'dhcp', key, 'noresolv' ]);
				if (uci.get('dnsproxy', 'global')) ops.push([ 'set', 'dnsproxy', 'global', { enabled: '0' } ]);
			} else {
				let up = row[3];
				if (selected == 'custom') {
					const parsed = manual.input.value.split(/[\s,]+/).filter(Boolean).map(validUpstream);
					if (!parsed.length || parsed.some(x => !x || own.includes(x))) {
						manual.input.focus();
						throw Error(tr('Enter valid DoH/DoT URLs or DNS IPs.', 'Masukkan URL DoH/DoT atau IP DNS yang sah.'));
					}
					up = [ ...new Set(parsed) ];
				}
				ops.push([ 'set', 'dnsproxy', 'global', { enabled: '1', listen_addr: proxy.listen_addr || '127.0.0.1', listen_port: port, http3: '1', log_file: '/dev/null' }, 'dnsproxy' ]);
				ops.push([ 'set', 'dnsproxy', 'servers', { upstream: up, fallback: row[4], bootstrap: row[5] || BS }, 'servers' ]);
				dmVals.server = [ ...scoped, endpoint ];
				dmVals.noresolv = '1';
			}
		}
		if (showRebind) {
			if (rebindSw.input.checked != rebindOn) dmVals.rebind_protection = rebindSw.input.checked ? '1' : '0';
			if (rebindSw.input.checked) {
				const doms = rebindDom.input.value.split(/[\s,]+/).map(s => s.trim().toLowerCase().replace(/^\.+|\.+$/g, '')).filter(Boolean);
				if (doms.some(d => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(d))) {
					rebindDom.input.focus();
					throw Error(tr('Invalid rebind domain.', 'Domain rebind tidak sah.'));
				}
				if (doms.join(' ') != list(dm.rebind_domain).join(' ')) {
					if (doms.length) dmVals.rebind_domain = doms;
					else ops.push([ 'unset', 'dhcp', key, 'rebind_domain' ]);
				}
			}
		}
		if (Object.keys(dmVals).length) ops.push([ 'set', 'dhcp', key, dmVals ]);
		return ops;
	};

	if (compact) {
		const items = options.map(([ id, name ]) => [ id, name ]);
		if (!current) items.unshift([ '', tr('Keep existing DNS', 'Kekalkan DNS semasa') ]);
		const picker = choice(tr('DNS provider', 'Penyedia DNS'), items, current), caption = hint('');
		const update = () => { selected = picker.input.value; sync(); caption.textContent = options.find(r => r[0] == selected)?.[2] || ''; };
		picker.input.onchange = update;
		update();
		return { el: h('div', {}, picker, caption, manual), input: picker.input,
			read: () => ({ label: picker.input.selectedOptions[0].textContent, ops: selected == current && selected != 'custom' ? [] : changes() }) };
	}

	const choices = options.map(([ id, name, note ]) => h('label', { class: 'dns-option' },
		h('input', { type: 'radio', class: 'radio radio-primary radio-sm', name: 'provider', value: id, checked: current == id, onchange: () => { selected = id; sync(); } }),
		h('span', {}, h('strong', {}, name), h('small', {}, note))));
	if (rebindSw) rebindSw.input.onchange = sync;
	manual.input.oninput = sync;

	const submit = async e => {
		e.preventDefault();
		if (apply.disabled) return;
		apply.disabled = true;
		try {
			const ops = changes();
			if (!ops.length) return toast('off', tr('No changes.', 'Tiada perubahan.'));
			if (await save(ops, { what: tr('Saving DNS', 'Menyimpan DNS') })) { toast('ok', tr('DNS saved.', 'DNS disimpan.')); redraw(); }
			else error.textContent = tr('DNS changes were rolled back.', 'Tetapan DNS asal dipulihkan.');
		} catch (err) { error.textContent = err.message; }
		finally { apply.disabled = false; }
	};
	sync();
	const view = card('globe', title, badge(current == 'auto' ? 'warn' : 'ok', current == 'auto' ? 'Plain' : 'DoH/DoT'),
		h('form', { class: 'dns-form', onsubmit: submit },
			hint(tr('Presets configure local encrypted dnsproxy (DoH/DoT). Enable DNS Director to enforce on all LAN/Guest clients.',
				'Pratetap mengkonfigurasi dnsproxy tersulit (DoH/DoT). Aktifkan DNS Director untuk menguatkuasakan pada semua klien.')),
			h('fieldset', {}, h('legend', { class: 'sr-only' }, title), choices),
			h('div', { class: 'dns-preview' }, summary, manual,
				showRebind && h('div', { class: 'border-t border-base-300 pt-3 space-y-2' }, rebindSw, rebindDom),
				error, !!scoped.length && hint(tr('Domain-specific rules kept.', 'Peraturan domain dikekalkan.')),
				h('div', { class: 'card-actions justify-end' }, apply))));
	view.classList.add('dns-view', 'full-span');
	return view;
}
