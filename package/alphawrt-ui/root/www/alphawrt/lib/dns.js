import { h, card, field, choice, toast, redraw } from './ui.js';
import { tr } from './i18n.js';
import { uci, list } from './rpc.js';
import { save } from './apply.js';

const profiles = () => [
	[ 'auto', tr('Automatic', 'Automatik'), tr('Use the DNS servers from the WAN connection.', 'Gunakan DNS daripada sambungan WAN.') ],
	[ 'proxy', 'DNSProxy', tr('Use the local proxy and its configured upstream servers.', 'Gunakan proksi DNS tempatan dan pelayan yang dikonfigurasi.') ],
	[ 'cloudflare', 'Cloudflare', tr('General browsing without content filtering.', 'Pelayaran biasa tanpa tapisan kandungan.'), '1.1.1.1', '1.0.0.1' ],
	[ 'google', 'Google Public DNS', tr('A public alternative to your internet provider’s DNS.', 'Alternatif awam kepada DNS pembekal internet.'), '8.8.8.8', '8.8.4.4' ],
	[ 'quad9', 'Quad9 Secure', tr('Blocks domains associated with known threats.', 'Menyekat domain yang dikaitkan dengan ancaman diketahui.'), '9.9.9.9', '149.112.112.112' ],
	[ 'adguard', 'AdGuard DNS', tr('Blocks ads, trackers and phishing without extra packages.', 'Menyekat iklan, penjejak dan pancingan data terus pada DNS.'), '94.140.14.14', '94.140.15.15' ],
	[ 'family', 'Cloudflare for Families', tr('Filters known malware and adult sites.', 'Menapis laman perisian hasad dan kandungan dewasa.'), '1.1.1.3', '1.0.0.3' ],
	[ 'custom', tr('Custom DNS', 'DNS tersuai'), tr('Enter your own IPv4 or IPv6 servers, such as a local resolver.', 'Masukkan alamat IPv4 atau IPv6 sendiri seperti DNS tempatan.') ]
];

function address(value) {
	if (/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value)) {
		const nums = value.split('.').map(Number);
		return nums.every(n => n < 256) && nums[0] > 0 && nums[0] != 127 && nums[0] < 224 ? value : null;
	}
	if (!value.includes(':') || !/^[a-f\d:.]+$/i.test(value)) return null;
	try {
		const ip = new URL('http://[' + value + ']/').hostname.slice(1, -1);
		return /^(::1?$|ff|::ffff:)/.test(ip) ? null : ip;
	} catch { return null; }
}

export function dnsSettings({ ap, bridge, live, compact = false }) {
	const title = tr('DNS provider', 'Penyedia DNS');
	const hint = text => h('p', { class: 'settings-hint' }, text);
	if (ap || bridge) return card('globe', title, null, hint(bridge
		? tr('In bridge mode, choose DNS on the external router.', 'Dalam mod Bridge, pilih DNS pada router luaran.')
		: tr('In access point mode, change DNS on the main router that assigns device addresses.', 'Dalam mod AP, ubah DNS pada router utama yang memberikan alamat IP kepada peranti.')));

	const dm = uci.get('dhcp', '@dnsmasq[0]');
	if (!dm?.['.name'] || dm.port == '0' || uci.sections('dhcp', 'dnsmasq').length != 1)
		return compact ? { el: hint(tr('DNS provider unavailable. Check DNS in LuCI.', 'Pilihan DNS tidak tersedia. Semak DNS dalam LuCI.')),
			read: () => ({ label: tr('Unchanged', 'Tidak berubah'), ops: [] }) }
			: card('globe', title, null, hint(tr('Check the DNS service in LuCI before making changes.', 'Semak perkhidmatan DNS dalam LuCI sebelum membuat perubahan.')));

	const proxy = uci.get('dnsproxy', 'global');
	const endpoint = '127.0.0.1#' + (proxy?.listen_port || '5353');
	const servers = list(dm.server);
	// Keep domain-specific routes, e.g. /home.lan/10.0.0.2, separate from default resolvers.
	const scoped = servers.filter(s => s.startsWith('/'));
	const upstream = servers.filter(s => !s.startsWith('/'));
	const direct = dm.noresolv == '1';
	const options = profiles();
	const preset = options.find(row => row.length > 3 && row.slice(3).join(' ') == upstream.join(' '));
	const local = upstream.length == 1 && upstream[0] == endpoint;
	const current = !direct && !upstream.length ? 'auto' : !direct || !upstream.length ? ''
		: local ? 'proxy' : preset?.[0] || 'custom';
	const manual = field(tr('DNS addresses', 'Alamat DNS'), {
		value: !local && !preset ? upstream.join(' ') : '', placeholder: '10.0.0.2  10.0.0.3',
		hint: tr('Separate addresses with a space or comma.', 'Pisahkan alamat dengan ruang atau koma.')
	});
	const error = h('p', { role: 'alert', class: 'text-error text-sm empty:hidden' });
	const apply = h('button', { type: 'submit', class: 'btn btn-primary' }, tr('Save DNS', 'Simpan DNS'));
	const summary = h('div', { class: 'dns-selection', 'aria-live': 'polite' });
	let selected = current;
	const proxyReady = proxy?.enabled == '1';
	function sync() {
		manual.hidden = selected != 'custom';
		error.textContent = '';
		const row = options.find(r => r[0] == selected);
		const ips = selected == 'auto' ? list(live?.['dns-server']) : selected == 'proxy' ? [ endpoint ] : row?.slice(3) || [];
		summary.replaceChildren(...[h('strong', {}, row?.[1] || tr('Existing configuration', 'Konfigurasi semasa')),
			h('span', {}, (selected ? ips : upstream).join('  ·  ')),
			!selected && hint(tr('Choosing a provider replaces the default DNS rules.', 'Pilihan baharu menggantikan peraturan DNS lalai.')),
			selected == 'proxy' && !proxyReady && hint(tr('Enable DNSProxy in LuCI first.', 'Aktifkan DNSProxy dalam LuCI dahulu.')),
			row && !['proxy','auto'].includes(selected) && hint(tr('Uses standard DNS without encryption.', 'Menggunakan DNS biasa tanpa penyulitan.'))].filter(Boolean));
		apply.disabled = !selected || selected == 'proxy' && !proxyReady || selected == current && selected != 'custom';
	}
	if (compact) {
		const items = options.map(([ id, name ]) => [ id, name ]);
		if (!current) items.unshift([ '', tr('Keep existing DNS', 'Kekalkan DNS semasa') ]);
		const picker = choice(title, items, current);
		picker.input.querySelector('option[value="proxy"]').disabled = !proxyReady;
		const caption = hint('');
		function update() {
			selected = picker.input.value;
			sync();
			const row = options.find(r => r[0] == selected);
			caption.textContent = row ? [ row[2], ...row.slice(3) ].join(' · ') : '';
		}
		picker.input.onchange = update;
		update();
		return {
			el: h('div', {}, picker, caption, manual), input: picker.input,
			read: () => ({ label: picker.input.selectedOptions[0].textContent, ops: changes() })
		};
	}
	const choices = options.map(([ id, name, note ]) => {
		const disabled = id == 'proxy' && !proxyReady;
		return h('label', { class: 'dns-option' },
			h('input', { type: 'radio', class: 'radio radio-primary radio-sm', name: 'provider', value: id, disabled,
				checked: current == id, onchange: () => { selected = id; sync(); } }),
			h('span', {}, h('strong', {}, name), h('small', {}, disabled ? tr('Enable DNSProxy in LuCI first.', 'Aktifkan DNSProxy dalam LuCI dahulu.') : note)));
	});
	function changes() {
		if (!selected || selected == current && (selected != 'custom' || manual.input.value == manual.input.defaultValue)) return [];
		if (selected == 'proxy' && !proxyReady) throw Error(tr('Enable DNSProxy in LuCI first.', 'Aktifkan DNSProxy dalam LuCI dahulu.'));
		const next = options.find(row => row[0] == selected).slice(3);
		if (selected == 'proxy') next.push(endpoint);
		if (selected == 'custom') {
			const ips = manual.input.value.split(/[\s,]+/).filter(Boolean).map(address);
			const own = list(uci.get('network', 'lan', 'ipaddr')).map(ip => address(ip.split('/')[0]));
			if (!ips.length || ips.some(ip => !ip || own.includes(ip))) {
				manual.input.focus();
				throw Error(tr('Enter valid DNS addresses. Do not use the router’s own IP.', 'Masukkan alamat DNS yang sah. Elakkan alamat IP router ini.'));
			}
			next.push(...new Set(ips));
		}
		if (selected == current && upstream.join(' ') == next.join(' ')) return [];
		const key = dm['.name'], ops = [], values = {};
		if (scoped.length || next.length) values.server = [...scoped, ...next];
		else if (dm.server != null) ops.push([ 'unset', 'dhcp', key, 'server' ]);
		if (selected != 'auto') values.noresolv = '1';
		else if (dm.noresolv != null) ops.push([ 'unset', 'dhcp', key, 'noresolv' ]);
		if (Object.keys(values).length) ops.push([ 'set', 'dhcp', key, values ]);
		return ops;
	}
	async function submit(e) {
		e.preventDefault();
		if (apply.disabled) return;
		apply.disabled = true;
		try {
			const ops = changes();
			if (!ops.length) return toast('off', tr('No changes.', 'Tiada perubahan.'));
			if (await save(ops, { what: tr('Saving DNS', 'Menyimpan DNS') })) {
				toast('ok', tr('DNS saved.', 'DNS disimpan.'));
				redraw();
			} else error.textContent = tr('DNS changes were rolled back.', 'Tetapan DNS asal dipulihkan.');
		} catch (e) { error.textContent = e.message; }
		finally { apply.disabled = false; }
	}
	sync();
	const view = card('globe', title, null, h('form', { class: 'dns-form', onsubmit: submit },
		hint(tr('Applies to devices that use this router for DNS. Private DNS on a device can bypass these filters.',
			'Tetapan ini untuk peranti yang menggunakan DNS router. DNS peribadi pada peranti boleh memintas tapisan.')),
		h('fieldset', {}, h('legend', { class: 'sr-only' }, title), choices), h('div', { class: 'dns-preview' }, summary, manual, error,
			!!scoped.length && hint(tr('Domain-specific DNS rules will be kept.', 'Peraturan DNS untuk domain tertentu dikekalkan.')),
			h('div', { class: 'card-actions justify-end' }, apply))));
	view.classList.add('dns-view');
	return view;
}
