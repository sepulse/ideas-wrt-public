/*
 * Interactive Network Map & one-glance health dashboard (TP-Link/ASUS simplicity
 * in Basic mode; full interactive topology + Asuswrt-Merlin telemetry in Advanced).
 */
import { h, firmwareName, family, icon, badge, rows, toast, redraw, fmtTime } from '../lib/ui.js';
import { networkArt } from '../lib/art.js';
import { t, tr, getLang } from '../lib/i18n.js';
import { routerMode, call, maybe, uci, list } from '../lib/rpc.js';
import line from '../lib/line.js';
import { usage, fmtRate, sparklineSvg } from '../lib/stats.js';

const MODE_LABELS = { router: 'Router (Ethernet WAN)', combo: 'Router (GPON)', bridge: 'Bridge', halfbridge: 'Half-bridge' };

function radioLine(r) {
	if (!r?.channel) return '';
	const gen = { be: 'Wi-Fi 7', ax: 'Wi-Fi 6', ac: 'Wi-Fi 5', n: 'Wi-Fi 4' }[r.hwmode];
	const mhz = /(\d+)$/.exec(r.htmode || '')?.[1];
	const wpa = r.encryption?.wpa || [];
	const ch = getLang() == 'ms' ? `Saluran ${r.channel}` : `Ch ${r.channel}`;
	return [ gen, ch, mhz && `${mhz} MHz`, r.txpower != null && `${r.txpower} dBm`, wpa.length ? `WPA${wpa.join('/')}` : 'Open' ].filter(Boolean).join(' · ');
}

const bands = { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' };
const band = w => bands[uci.get('wireless', w.device, 'band')] || 'Wi-Fi';
const enabled = w => w.disabled != '1' && uci.get('wireless', w.device, 'disabled') != '1';
const isGuestIface = w => /^guest_/.test(w['.name'] || '') || w.network == 'guest';

function dnsLabel() {
	const dm = uci.get('dhcp', '@dnsmasq[0]') || {};
	const srv = list(dm.server).filter(s => !s.startsWith('/'));
	if (dm.noresolv != '1' || !srv.length) return tr('ISP Automatic', 'Automatik ISP');
	if (srv.some(s => s.startsWith('127.0.0.1#'))) return 'DNSProxy (Encrypted)';
	const joined = srv.join(' ');
	if (joined.includes('9.9.9.9')) return 'Quad9 Secure';
	if (joined.includes('1.1.1.3')) return 'Cloudflare Family';
	if (joined.includes('1.1.1.1')) return 'Cloudflare 1.1.1.1';
	if (joined.includes('94.140.14.14')) return 'AdGuard DNS';
	if (joined.includes('8.8.8.8')) return 'Google DNS';
	return srv[0];
}

function summary(title, target, action, body, pill = null) {
	return h('section', { class: 'summary' },
		h('div', { class: 'summary-title' },
			h('div', { class: 'flex items-center gap-2 min-w-0' }, h('h2', { class: 'truncate' }, title), pill),
			h('a', { href: '#/' + target, 'data-control': 'go-' + target }, action, icon('chevron', 'size-4'))),
		body);
}

function overviewContent(state, hasWifi, up, switchMode) {
	const { isAp, siteName, wifiIfaces, assoc, clients, sys, wanIp, ispName, memPct, cpuPct, rxBps, txBps, rxHist, txHist, pi, piStats, tel, sqmOn } = state;
	const item = (ic, label, detail, sub, target, cls = '') => h(target ? 'a' : 'div',
		{ href: target && '#/' + target, class: 'path-item ' + cls, 'data-control': target },
		networkArt(ic), h('strong', {}, label), h('span', {}, detail), sub && h('small', { class: 'path-sub' }, sub));

	const mainRadios = wifiIfaces.map((w, i) => ({ w, count: assoc[i].length }))
		.filter(({ w }) => (!w.mode || w.mode == 'ap') && !isGuestIface(w));
	const guestRadios = wifiIfaces.map((w, i) => ({ w, count: assoc[i].length }))
		.filter(({ w }) => isGuestIface(w) && enabled(w));
	const guestCount = guestRadios.reduce((n, r) => n + r.count, 0);
	const wifiCount = clients.filter(c => c.wifi).length;
	const wiredCount = Math.max(0, clients.length - wifiCount);
	const empty = text => h('p', { class: 'summary-empty' }, text);

	const share = mainRadios.find(({ w }) => enabled(w) && w.ssid && w.key && /^default_/.test(w['.name']) && /^(psk2|sae|sae-mixed)(\+|$)/.test(w.encryption));
	const sameName = mainRadios.filter(({ w }) => enabled(w) && /^default_/.test(w['.name'])).length > 1 &&
		new Set(mainRadios.filter(({ w }) => enabled(w) && /^default_/.test(w['.name'])).map(({ w }) => w.ssid)).size == 1;

	/* 1. WAN & Live Traffic Card */
	const wanCard = summary(
		'Internet', 'wan', tr('Settings', 'Tetapan'),
		h('div', { class: 'p-4 sm:px-5 space-y-3' },
			h('div', { class: 'grid grid-cols-2 gap-3' },
				h('div', { class: 'stat-pill' },
					h('span', { class: 'text-xs opacity-70' }, tr('Download', 'Muat turun')),
					h('strong', { class: 'text-base font-bold text-primary tabular-nums' }, fmtRate(rxBps))),
				h('div', { class: 'stat-pill' },
					h('span', { class: 'text-xs opacity-70' }, tr('Upload', 'Muat naik')),
					h('strong', { class: 'text-base font-bold text-warning tabular-nums' }, fmtRate(txBps)))),
			rxHist.length > 1 && sparklineSvg(rxHist, txHist, { height: 54, compact: true }),
			h('div', { class: 'flex flex-wrap items-center justify-between gap-2 text-xs opacity-80 pt-1 border-t border-base-300' },
				h('span', {}, `${ispName || 'WAN'} · `, h('span', { class: 'font-mono' }, wanIp || '—')),
				sqmOn && h('span', { class: 'badge badge-soft badge-success badge-xs' }, 'SQM CAKE'))),
		badge(up ? 'ok' : 'bad', up ? t('st_connected') : t('st_disconnected')));

	/* 2. Wi-Fi & Guest Card */
	const wifiCard = hasWifi && summary(
		tr('Wi-Fi networks', 'Rangkaian Wi-Fi'), 'wifi', tr('Edit Wi-Fi', 'Ubah Wi-Fi'),
		h('div', {},
			mainRadios.length ? h('ul', {}, [
				...mainRadios.map(({ w, count }) =>
					h('li', {}, icon('wifi'), h('div', {}, h('strong', {}, w.ssid || '—'), h('small', {}, band(w))),
						h('span', {}, enabled(w) ? count + ' ' + (count == 1 ? tr('device', 'peranti') : t('devices_unit')) : t('off')))),
				guestRadios.length > 0 && h('li', {}, icon('shield'), h('div', {}, h('strong', {}, guestRadios[0].w.ssid || 'Guest Wi-Fi'), h('small', {}, tr('Guest · Isolated', 'Tetamu · Terasing'))),
					h('span', {}, `${guestCount} ${guestCount == 1 ? tr('device', 'peranti') : t('devices_unit')}`))
			].filter(Boolean)) : empty(tr('No Wi-Fi networks configured.', 'Tiada rangkaian Wi-Fi ditetapkan.')),
			share && h('button', { type: 'button', class: 'share-wifi', 'data-control': 'qr', onclick: async () => {
				const { showQr } = await import('./wifi.js');
				showQr(share.w.ssid, share.w.key);
			} }, icon('qr'), tr('Show Wi-Fi QR code', 'Papar kod QR Wi-Fi'))),
		sameName ? h('span', { class: 'badge badge-soft badge-primary badge-xs' }, 'Smart Connect') : null);

	/* 3. DNS & Ad-Blocking (Pi-hole / DNS Director) Card */
	const piActive = pi?.available && pi?.enabled && pi?.running;
	const piPaused = piActive && pi.blocking == 'disabled';
	const dnsCard = summary(
		tr('DNS & Ad-Blocking', 'DNS & Sekatan Iklan'), pi?.available ? 'pihole' : 'wan', tr('Configure', 'Tetapkan'),
		h('div', { class: 'p-4 sm:px-5 space-y-3' },
			piActive ? [
				h('div', { class: 'grid grid-cols-2 gap-3' },
					h('div', { class: 'stat-pill' },
						h('span', { class: 'text-xs opacity-70' }, tr('Blocked (24h)', 'Disekat (24j)')),
						h('strong', { class: 'text-base font-bold text-primary tabular-nums' }, `${(piStats?.percent || 0).toFixed(1)}%`)),
					h('div', { class: 'stat-pill' },
						h('span', { class: 'text-xs opacity-70' }, tr('DNS Queries', 'Pertanyaan DNS')),
						h('strong', { class: 'text-base font-bold tabular-nums' }, Number(piStats?.queries || 0).toLocaleString()))),
				h('div', { class: 'flex items-center justify-between gap-2 pt-1 border-t border-base-300 text-xs' },
					h('span', { class: 'opacity-75' }, `Pi-hole · ${Number(pi.domains || 0).toLocaleString()} ${tr('domains', 'domain')}`),
					h('button', { type: 'button', class: 'btn btn-xs btn-outline', onclick: async () => {
						const r = await call('alphawrt-pihole', 'pause', { minutes: piPaused ? 0 : 15 }).catch(() => ({ error: 'failed' }));
						if (!r.error) { toast('ok', piPaused ? tr('Ad-blocking resumed.', 'Sekatan iklan disambung.') : tr('Paused for 15 min.', 'Dijeda selama 15 min.')); redraw(); }
					} }, piPaused ? tr('Resume', 'Sambung') : tr('Pause 15m', 'Jeda 15m')))
			] : [
				h('div', { class: 'flex items-center gap-3' },
					h('span', { class: 'text-primary' }, icon('shield', 'size-6')),
					h('div', { class: 'min-w-0' },
						h('div', { class: 'font-semibold text-sm' }, dnsLabel()),
						h('div', { class: 'text-xs opacity-70' }, tr('DNS Director active for all LAN clients.', 'DNS Director aktif untuk semua peranti LAN.')))),
				h('div', { class: 'text-xs opacity-70 pt-1 border-t border-base-300' },
					tr('Choose Quad9, Cloudflare Family, AdGuard DNS or encrypted DNSProxy in Internet → DNS.',
						'Pilih Quad9, Cloudflare Family, AdGuard DNS atau DNSProxy di Internet → DNS.'))
			]),
		piActive ? badge(piPaused ? 'warn' : 'ok', piPaused ? tr('Paused', 'Dijeda') : tr('Blocking', 'Menyekat'))
			: badge('ok', 'DNS'));

	/* 4. Connected Devices & Router Health Card */
	const temp = tel?.temps?.[0];
	const devCard = summary(
		`${t('nav_devices')} (${clients.length})`, 'devices', tr('View all', 'Lihat semua'),
		h('div', {},
			clients.length ? h('ul', {}, clients.slice(0, 4).map(c =>
				h('li', {}, icon(c.wifi ? 'wifi' : 'cable'), h('div', {}, h('strong', {}, c.hostname || c.macaddr),
					h('small', {}, c.wifi ? 'Wi-Fi' : tr('Wired', 'Kabel'))), h('span', { class: 'font-mono text-xs opacity-80' }, c.ipaddr || ''))))
				: empty(tr('No devices found.', 'Tiada peranti ditemui.')),
			h('div', { class: 'flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2.5 border-t border-base-300 text-xs opacity-80' },
				h('span', {}, `CPU ${cpuPct != null ? cpuPct + '%' : '…'} · RAM ${memPct}%${temp ? ` · ${temp.temp_c}°C` : ''}`),
				h('button', { type: 'button', class: 'link link-primary font-semibold', onclick: () => switchMode(true, 'tools') },
					tr('Open Traffic & Tools', 'Buka Trafik & Alatan')))));

	return [
		h('section', { class: 'map-surface' },
			h('div', { class: 'network-path' },
				item('globe', state.mode == 'bridge' ? 'GPON' : isAp ? tr('Main router', 'Router utama') : (ispName || 'Internet'),
					up ? t('st_connected') : t('st_disconnected'),
					up && wanIp ? wanIp : null, 'wan', up ? 'linked' : 'unlinked'),
				item('box', siteName,
					state.mode == 'bridge' ? 'Bridge' : isAp ? tr('Access point', 'Titik capaian') : 'GN630V AX3000',
					`CPU ${cpuPct != null ? cpuPct + '%' : '—'} · RAM ${memPct}%`, 'lan', clients.length ? '' : 'idle'),
				item('devices', `${clients.length} ${t('nav_devices')}`,
					`${wifiCount} Wi-Fi · ${wiredCount} ${tr('Wired', 'Kabel')}`,
					guestRadios.length ? `${tr('Guest', 'Tetamu')}: ${guestCount}` : null, 'devices')),
			!up && h('p', { class: 'connection-note' }, icon('warn'), isAp
				? tr('Check the cable to your main router.', 'Semak kabel ke router utama.')
				: tr('Check the internet cable and your provider settings.', 'Semak kabel internet dan tetapan pembekal anda.')),
			h('div', { class: 'map-footer' },
				h('span', {}, icon('clock', 'size-4'), t('lbl_uptime'), h('b', {}, sys.uptime != null ? fmtTime(sys.uptime) : '—')),
				h('div', { class: 'map-settings' },
					h('a', { href: '#/setup', 'data-control': 'go-setup' }, t('nav_setup'), icon('chevron', 'size-4')),
					h('a', { href: '#/lan', 'data-control': 'go-lan' }, 'LAN', icon('chevron', 'size-4')),
					h('a', { href: '#/system', 'data-control': 'go-system' }, tr('Router settings', 'Tetapan router'), icon('chevron', 'size-4'))))),
		h('div', { class: 'summaries' }, wanCard, wifiCard, dnsCard, devCard)
	];
}

export default {
	get title() { return t('nav_home'); },

	async render(main, { advanced, hasWifi, switchMode }) {
		const [ board, banks, presetsRes ] = await Promise.all([
			maybe('system', 'board'),
			advanced && maybe('alphawrt', 'banks'),
			maybe('alphawrt', 'presets'),
			uci.load('alphawrt', 'network', 'wireless', 'dhcp', 'sqm', 'dnsproxy')
		]);
		const presets = presetsRes?.presets || [];

		let activeTab = 'status';
		let latestState = null;
		let prevCpu = null, prevNet = null;
		const rxHist = [], txHist = [];

		const stripPane = h('div', { class: 'health-strip' });
		const mapPane = h('div', { class: 'network-map' });
		const inspectPane = h('section', { class: 'inspector' });
		const u = advanced && usage([], { uptime: false });

		const overview = h('div', { class: 'overview' });
		main.append(
			h('div', { class: 'map-heading' },
				h('h1', {}, t('nav_home')),
				advanced && h('p', {}, t('map_sub'))),
			!advanced ? overview : h('div', { class: 'space-y-4' }, stripPane, h('div', { class: 'network-layout' }, mapPane, inspectPane)));

		function select(id, fromMap) {
			activeTab = id;
			draw();
			if (fromMap && matchMedia('(max-width: 59rem)').matches)
				inspectPane.scrollIntoView({ block: 'start' });
		}

		const draw = () => {
			if (!latestState) return;
			const { isAp, mode, siteName, lanUp, wanUp, lanIp, wanIp, ispName, totalClients, wifiMacs, wifiIfaces, assoc, radios, clients, st, sys, memPct, cpuPct, rxBps, txBps, tel, sqmOn, pi } = latestState;

			const focus = main.contains(document.activeElement) && document.activeElement.dataset.control;
			const up = mode == 'bridge' ? st?.state == 5 : isAp ? lanUp : wanUp;
			const state = isAp ? (up ? t('st_active') : t('st_no_lan')) : (up ? t('st_connected') : t('st_disconnected'));
			if (!advanced) {
				overview.replaceChildren(...overviewContent(latestState, hasWifi, up, switchMode).filter(Boolean));
				if (focus) overview.querySelector('[data-control="' + focus + '"]')?.focus({ preventScroll: true });
				return;
			}

			/* Advanced: Asuswrt-Merlin style live health strip */
			const temp = tel?.temps?.[0];
			const pill = (ic, label, val, sub, href) => h(href ? 'a' : 'div', { href, class: 'health-card' },
				h('span', { class: 'text-primary shrink-0' }, icon(ic, 'size-5')),
				h('div', { class: 'min-w-0' },
					h('div', { class: 'text-xs opacity-65' }, label),
					h('div', { class: 'font-bold text-sm truncate tabular-nums' }, val),
					sub && h('div', { class: 'text-xs opacity-65 truncate tabular-nums' }, sub)));

			stripPane.replaceChildren(
				pill('activity', tr('WAN Throughput', 'Trafik WAN'), `↓ ${fmtRate(rxBps)}`, `↑ ${fmtRate(txBps)}`, '#/tools'),
				pill('system', tr('CPU & Memory', 'CPU & Memori'), `CPU ${cpuPct != null ? cpuPct + '%' : '…'} · RAM ${memPct}%`,
					temp ? `${temp.temp_c} °C · ${tel?.conntrack?.count || 0} conn` : `${tel?.conntrack?.count || 0} ${tr('connections', 'sambungan')}`, '#/system'),
				pill('gauge', 'QoS / SQM', sqmOn ? tr('CAKE Active', 'CAKE Aktif') : tr('Off', 'Mati'),
					ispName || 'WAN', '#/wan'),
				pill('shield', tr('DNS / Ad-Block', 'DNS / Sekatan'), pi?.enabled && pi?.running ? 'Pi-hole On' : dnsLabel(),
					`${totalClients} ${t('devices_unit')}`, pi?.available ? '#/pihole' : '#/wan'));

			const node = (id, symbol, label, detail, extra) => h('button', {
				type: 'button', class: 'map-node', 'data-control': 'node-' + id,
				'aria-pressed': String(activeTab == id), onclick: () => select(id, true)
			}, networkArt(symbol), h('strong', {}, label), h('span', {}, detail), extra);

			mapPane.replaceChildren(
				node('status', 'globe', mode == 'bridge' ? 'GPON' : isAp ? t('node_uplink_ap') : (ispName || t('node_uplink_router')),
					isAp ? t('node_uplink_ap_sub') : (wanIp || uci.get('network', 'wan', 'device') || 'WAN'),
					h('small', { class: up ? 'text-success' : 'text-error' }, state)),
				h('div', { class: 'trunk' }),
				node('wifi', 'box', siteName, wifiIfaces[0]?.ssid || 'GN630V', h('small', {}, `CPU ${cpuPct ?? '—'}% · RAM ${memPct}%`)),
				h('div', { class: 'fork' }),
				h('div', { class: 'branches' },
					node('devices', 'devices', totalClients + ' ' + t('node_clients'), wifiMacs.size + ' ' + t('node_clients_sub')),
					node('system', 'box', t('nav_system'), board.model || 'GN630V')));

			const tabs = [
				[ 'status', t('tab_status') ],
				[ 'wifi', t('tab_wifi') ],
				[ 'devices', `${t('tab_clients')} (${totalClients})` ],
				[ 'system', t('nav_system') ]
			];

			let body;
			if (activeTab == 'status') {
				const rx = line.dbm(st.bosa_rx_power_nw);
				body = h('div', { class: 'space-y-4' },
					h('div', { class: 'flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-base-300' },
						h('div', {},
							h('div', { class: 'text-xs opacity-60 font-semibold uppercase' }, t('lbl_op_status')),
							h('div', { class: 'text-lg font-bold' }, isAp ? t('mode_ap_short') : MODE_LABELS[mode] || mode)),
						badge(up ? 'ok' : 'warn', state)),
					rxHist.length > 1 && h('div', { class: 'space-y-1' },
						h('div', { class: 'flex justify-between text-xs opacity-75' },
							h('span', {}, tr('Live WAN Traffic', 'Trafik WAN Semasa')),
							h('span', { class: 'tabular-nums font-medium' }, `↓ ${fmtRate(rxBps)} · ↑ ${fmtRate(txBps)}`)),
						sparklineSvg(rxHist, txHist, { height: 54, compact: true })),
					rows([
						wanIp && [ 'WAN IP', h('span', { class: 'font-mono' }, wanIp) ],
						[ t('lbl_lan_ip'), h('span', { class: 'font-mono' }, lanIp) ],
						isAp && [ t('lbl_fallback_ip'), uci.get('network', 'lan_mgmt', 'ipaddr') || '—' ],
						[ t('lbl_dhcp'), uci.get('dhcp', 'lan', 'ignore') == '1' ? t('off') : t('st_active') ],
						[ 'DNS', dnsLabel() ],
						['combo', 'bridge', 'halfbridge'].includes(mode) && [ t('lbl_fibre_rx'), rx == null ? 'No light' : `${rx.toFixed(1)} dBm` ],
						sys.uptime && [ t('lbl_uptime'), fmtTime(sys.uptime) ]
					]),
					h('div', { class: 'map-settings' },
						h('a', { href: '#/lan' }, tr('LAN settings', 'Tetapan LAN'), icon('chevron', 'size-4')),
						h('a', { href: '#/wan' }, tr('WAN settings', 'Tetapan WAN'), icon('chevron', 'size-4')),
						h('a', { href: '#/tools' }, tr('Traffic & Tools', 'Trafik & Alatan'), icon('chevron', 'size-4'))));
			} else if (activeTab == 'wifi') {
				const on = wifiIfaces.map(enabled);
				body = h('div', { class: 'space-y-4' },
					h('div', { class: 'flex items-center justify-between pb-3 border-b border-base-300' },
						h('div', {},
							h('div', { class: 'text-xs opacity-60 font-semibold uppercase' }, t('lbl_wireless')),
							h('div', { class: 'text-lg font-bold' }, hasWifi ? 'Wi-Fi' : tr('Unavailable', 'Tidak tersedia'))),
						hasWifi && h('a', { href: '#/wifi', class: 'btn btn-primary btn-sm' }, t('btn_edit_wifi'))),
					h('ul', { class: 'divide-y divide-base-300' }, wifiIfaces.map((w, i) =>
						h('li', { class: 'py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3' },
							h('div', { class: 'min-w-0' },
								h('div', { class: 'text-xs font-semibold opacity-65' }, band(w), isGuestIface(w) ? ' · Guest' : ''),
								h('div', { class: 'font-bold truncate' }, w.ssid || '—'),
								on[i] && radioLine(radios[i]) && h('div', { class: 'text-xs opacity-65 mt-0.5' }, radioLine(radios[i]))),
							on[i] ? h('span', { class: 'badge badge-soft badge-primary text-xs shrink-0' }, `${assoc[i].length} ${t('devices_unit')}`) : badge('off', t('off'))))));
			} else if (activeTab == 'devices') {
				body = h('div', { class: 'space-y-4' },
					h('div', { class: 'flex items-center justify-between pb-3 border-b border-base-300' },
						h('div', {},
							h('div', { class: 'text-xs opacity-60 font-semibold uppercase' }, t('lbl_clients_title')),
							h('div', { class: 'text-lg font-bold' }, `${totalClients} ${t('clients_active_suffix')}`)),
						h('a', { href: '#/devices', class: 'btn btn-primary btn-sm' }, t('btn_all_clients'))),
					clients.length ? h('ul', { class: 'divide-y divide-base-300' }, clients.slice(0, 6).map(l =>
						h('li', { class: 'py-2.5 first:pt-0 last:pb-0 flex items-center gap-3' },
							h('span', { class: 'opacity-70 text-primary' }, icon(l.wifi ? 'wifi' : 'cable', 'size-4')),
							h('div', { class: 'flex-1 min-w-0' },
								h('div', { class: 'font-semibold text-sm truncate' }, l.hostname || tr('Unnamed device', 'Peranti tanpa nama')),
								h('div', { class: 'text-xs opacity-60 font-mono' }, l.macaddr)),
							h('span', { class: 'text-xs font-mono opacity-80' }, l.ipaddr)))) : h('p', { class: 'text-sm opacity-70' }, isAp ? t('ap_clients_note') : tr('No devices found.', 'Tiada peranti ditemui.')));
			} else {
				body = h('div', { class: 'space-y-4' },
					h('div', { class: 'flex items-center justify-between gap-3 pb-3 border-b border-base-300' },
						h('div', {},
							h('div', { class: 'text-xs opacity-60 font-semibold uppercase' }, t('nav_system')),
							h('div', { class: 'text-lg font-bold' }, firmwareName(board.release))),
						icon('system')),
					u.el,
					rows([
						[ t('lbl_model'), board.model || 'Skyworth GN630V' ],
						[ t('lbl_bank'), `Bank ${String(banks?.running || banks?.bank || '—').toUpperCase()}` ]
					]),
					h('div', { class: 'flex flex-wrap justify-end gap-2' },
						h('a', { href: '#/system', class: 'btn btn-ghost btn-sm text-primary' }, t('btn_system')),
						h('a', { href: '/cgi-bin/luci/', class: 'btn btn-ghost btn-sm text-primary' }, 'LuCI', icon('external', 'size-4'))));
			}

			inspectPane.replaceChildren(
				h('div', { class: 'inspect-tabs' },
					tabs.map(([ id, lbl ]) => h('button', {
						type: 'button', 'data-control': 'tab-' + id, 'aria-pressed': String(activeTab == id),
						onclick: () => select(id, false)
					}, lbl))),
				h('div', { class: 'inspect-body' }, body));
			if (focus) main.querySelector('[data-control="' + focus + '"]')?.focus({ preventScroll: true });
		};

		const tick = async () => {
			const mode = routerMode();
			const isAp = mode == 'ap';
			const siteName = board.hostname?.replace(family, 'IDEASWRT') || 'IDEASWRT';
			const ispId = uci.get('alphawrt', 'setup', 'isp');
			const ispObj = presets.find(p => p.id == ispId);
			const ispName = ispObj?.short || ispObj?.name || '';

			const wifiIfaces = uci.sections('wireless', 'wifi-iface');
			const [ st, ifaces, leases, wstatus, sys, cpuRes, traf, tel, pi ] = await Promise.all([
				(advanced || mode == 'bridge') && maybe('alphawrt.fibre', 'status').then(r => r.status || {}),
				maybe('network.interface', 'dump').then(r => r.interface || []),
				maybe('luci-rpc', 'getDHCPLeases', { family: 4 }).then(r => r.dhcp_leases || []),
				maybe('luci-rpc', 'getWirelessDevices'),
				maybe('system', 'info'),
				maybe('alphawrt', 'cpu').then(r => r.cpu || []),
				maybe('ideas.tools', 'traffic', {}, null),
				maybe('ideas.tools', 'telemetry', {}, {}),
				maybe('alphawrt-pihole', 'status', {}, null)
			]);
			const piStats = pi?.enabled && pi?.running ? await maybe('alphawrt-pihole', 'stats', {}, null) : null;

			let cpuPct = null;
			if (cpuRes.length && prevCpu && prevCpu.length == cpuRes.length) {
				cpuPct = Math.max(0, Math.min(100, Math.round((cpuRes[0][0] - prevCpu[0][0]) / ((cpuRes[0][1] - prevCpu[0][1]) || 1) * 100)));
			}
			prevCpu = cpuRes;

			let rxBps = 0, txBps = 0;
			const wanIface = traf?.interfaces?.find(i => i.name == traf.wan_dev) || traf?.interfaces?.[0];
			if (wanIface) {
				if (prevNet && prevNet.name == wanIface.name && traf.ts_ms > prevNet.ts_ms) {
					const dt = (traf.ts_ms - prevNet.ts_ms) / 1000;
					rxBps = Math.max(0, (wanIface.rx_bytes - prevNet.rx_bytes) / dt);
					txBps = Math.max(0, (wanIface.tx_bytes - prevNet.tx_bytes) / dt);
				}
				prevNet = { ...wanIface, ts_ms: traf.ts_ms };
				rxHist.push(rxBps); txHist.push(txBps);
				if (rxHist.length > 20) { rxHist.shift(); txHist.shift(); }
			}

			const ifname = {};
			for (const r of Object.values(wstatus))
				for (const i of r.interfaces || [])
					if (i.ifname) ifname[i.section] = i.ifname;

			const assoc = await Promise.all(wifiIfaces.map(w => ifname[w['.name']]
				? maybe('iwinfo', 'assoclist', { device: ifname[w['.name']] }).then(r => r.results || []) : []));
			const radios = advanced && await Promise.all(wifiIfaces.map(w => ifname[w['.name']]
				? maybe('iwinfo', 'info', { device: ifname[w['.name']] }) : {}));
			const wifiMacs = new Set(assoc.flat().map(a => a.mac.toLowerCase()));

			const byMac = new Map(leases.map(l => [ String(l.macaddr).toLowerCase(), l ]));
			for (const mac of wifiMacs) if (!byMac.has(mac)) byMac.set(mac, { macaddr: mac.toUpperCase() });
			const clients = Array.from(byMac, ([ mac, info ]) => ({ ...info, wifi: wifiMacs.has(mac) }));

			const lan = ifaces.find(i => i.interface == 'lan');
			const wan = ifaces.find(i => i.interface == 'wan');
			const mem = sys.memory || {};
			const memPct = mem.total ? Math.round(((mem.total - (mem.available ?? mem.free ?? 0)) / mem.total) * 100) : 0;
			const sqmOn = uci.sections('sqm', 'queue').some(q => q.enabled == '1');

			if (advanced) await u.tick();

			latestState = {
				isAp, mode, siteName, ispName,
				lanUp: !!lan?.up, wanUp: !!wan?.up,
				lanIp: lan?.['ipv4-address']?.[0]?.address || '—',
				wanIp: wan?.['ipv4-address']?.[0]?.address || '',
				totalClients: clients.length, clients,
				wifiMacs, wifiIfaces, assoc, radios, st, sys, memPct, cpuPct,
				rxBps, txBps, rxHist, txHist, tel, pi, piStats, sqmOn
			};
			draw();
		};

		await tick();
		// Fast 1 s second sample so CPU % and live RX/TX Mbps appear immediately on load
		const warm = setTimeout(() => { if (main.isConnected) tick().catch(() => {}); }, 1000);
		return () => { clearTimeout(warm); return tick(); };
	}
};
