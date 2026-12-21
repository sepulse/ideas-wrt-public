/*
 * QoS / SQM Anti-Bufferbloat (sqm-scripts + CAKE / fq_codel):
 * Easy Malaysian fibre presets + custom bandwidth + overhead + EN7523 guidance.
 */
import { h, card, badge, field, toggle, choice, toast, redraw } from './ui.js';
import { tr } from './i18n.js';
import { uci } from './rpc.js';
import { save } from './apply.js';

const PRESETS = () => [
	[ 'custom', tr('Custom bandwidth', 'Kelajuan tersuai') ],
	[ 'unifi100', 'Unifi 100M / 50M → 90 / 45 Mbps', 90000, 45000, 44 ],
	[ 'unifi300', 'Unifi 300M / 50M → 270 / 45 Mbps', 270000, 45000, 44 ],
	[ 'unifi500', 'Unifi 500M / 100M → 450 / 90 Mbps', 450000, 90000, 44 ],
	[ 'time200', 'TIME 200M / 200M → 180 / 180 Mbps', 180000, 180000, 18 ],
	[ 'maxis300', 'Maxis 300M / 50M → 270 / 45 Mbps', 270000, 45000, 44 ]
];

const QDISCS = () => [
	[ 'cake', 'CAKE · piece_of_cake (' + tr('recommended', 'disyorkan') + ')' ],
	[ 'fq_codel', 'fq_codel · simplest' ]
];

const OVERHEADS = () => [
	[ '44', tr('Fibre PPPoE / VLAN (44 bytes — Unifi, Maxis)', 'Fibre PPPoE / VLAN (44 bait — Unifi, Maxis)') ],
	[ '18', tr('Ethernet / DHCP (18 bytes — Allo, TIME ONT)', 'Ethernet / DHCP (18 bait — Allo, TIME ONT)') ],
	[ '0', tr('None (0 bytes)', 'Tiada (0 bait)') ]
];

export function sqmSettings({ ap, bridge, live }) {
	const title = tr('QoS / SQM Anti-Bufferbloat', 'QoS / SQM Anti-Bufferbloat');
	if (ap || bridge)
		return card('gauge', title, badge('off', tr('Unavailable', 'Tidak tersedia')),
			h('p', { class: 'settings-hint' }, tr('SQM runs only in Router mode on the WAN interface.', 'SQM hanya berfungsi dalam mod Router pada antara muka WAN.')));

	const q = uci.sections('sqm', 'queue')[0];
	const wanDev = live?.l3_device || live?.device || uci.get('network', 'wan', 'device') || 'wan';
	const enabled = q?.enabled == '1';
	const curDown = Math.round((+(q?.download || 90000)) / 1000);
	const curUp = Math.round((+(q?.upload || 45000)) / 1000);

	const on = toggle(tr('Enable SQM Anti-Bufferbloat', 'Aktifkan SQM Anti-Bufferbloat'), enabled,
		tr('Keeps ping low for gaming, calls and video meetings even during heavy downloads.', 'Mengekalkan ping rendah untuk permainan dan panggilan video walaupun semasa muat turun berat.'));
	const preset = choice(tr('Quick ISP plan preset (~90% shaping)', 'Profil pelan ISP pantas (~90% had)'),
		PRESETS().map(([ id, label ]) => [ id, label ]), 'custom');
	const down = field(tr('Download limit (Mbps)', 'Had muat turun (Mbps)'), { type: 'number', value: String(curDown || 90), hint: tr('Set 85–95% of your real download speed.', 'Tetapkan 85–95% daripada kelajuan muat turun sebenar.') });
	const up = field(tr('Upload limit (Mbps)', 'Had muat naik (Mbps)'), { type: 'number', value: String(curUp || 45), hint: tr('Set 85–95% of your real upload speed.', 'Tetapkan 85–95% daripada kelajuan muat naik sebenar.') });
	const qdisc = choice(tr('Queue discipline', 'Algoritma giliran'), QDISCS(), q?.qdisc == 'fq_codel' ? 'fq_codel' : 'cake');
	const overhead = choice(tr('Link overhead', 'Overhead pautan'), OVERHEADS(), String(q?.overhead ?? (uci.get('network', 'wan', 'proto') == 'pppoe' ? '44' : '18')));

	preset.input.onchange = () => {
		const row = PRESETS().find(r => r[0] == preset.input.value);
		if (row && row[2]) {
			down.input.value = String(Math.round(row[2] / 1000));
			up.input.value = String(Math.round(row[3] / 1000));
			overhead.input.value = String(row[4]);
		}
	};

	const go = async () => {
		const d = Math.round(Number(down.input.value) * 1000);
		const u = Math.round(Number(up.input.value) * 1000);
		if (on.input.checked && (!(d >= 1000 && d <= 2000000) || !(u >= 1000 && u <= 2000000)))
			return toast('warn', tr('Enter speeds between 1 and 2000 Mbps.', 'Masukkan kelajuan antara 1 hingga 2000 Mbps.'));
		const qd = qdisc.input.value;
		const vals = {
			enabled: on.input.checked ? '1' : '0',
			interface: q?.interface || wanDev,
			download: String(d || 0),
			upload: String(u || 0),
			qdisc: qd,
			script: qd == 'cake' ? 'piece_of_cake.qos' : 'simplest.qos',
			linklayer: overhead.input.value == '0' ? 'none' : 'ethernet',
			overhead: overhead.input.value,
			debug_logging: '0',
			verbosity: '5'
		};
		const ops = [ q ? [ 'set', 'sqm', q['.name'], vals ] : [ 'add', 'sqm', 'queue', vals, 'wan' ] ];
		const sqmActive = on.input.checked || uci.sections('sqm', 'queue').some(x => x['.name'] != q?.['.name'] && x.enabled == '1');
		if (!uci.get('firewall', '@defaults[0]')) await uci.load('firewall');
		const fwDef = uci.get('firewall', '@defaults[0]');
		if (fwDef?.['.name']) {
			ops.push([ 'set', 'firewall', fwDef['.name'], {
				flow_offloading: sqmActive ? '0' : '1',
				flow_offloading_hw: '0'
			} ]);
		}
		const ok = await save(ops, { what: tr('Saving SQM', 'Menyimpan SQM') }).catch(e => { toast('bad', e.message); return null; });
		if (ok != null) toast(ok ? 'ok' : 'warn', ok ? tr('SQM settings saved.', 'Tetapan SQM disimpan.') : tr('Changes reverted.', 'Perubahan dibatalkan.'));
		redraw();
	};

	return card('gauge', title, enabled ? badge('ok', `${curDown}↓ / ${curUp}↑ Mbps`) : badge('off', tr('Off', 'Mati')),
		h('div', { class: 'space-y-4' },
			on,
			preset,
			h('div', { class: 'grid grid-cols-1 sm:grid-cols-2 gap-3' }, down, up),
			h('div', { class: 'grid grid-cols-1 sm:grid-cols-2 gap-3' }, qdisc, overhead),
			h('p', { class: 'text-xs opacity-70' },
				tr(`WAN interface: ${q?.interface || wanDev}. Enabling SQM automatically disables hardware/software flow offloading on the live firewall (no reboot needed) for smooth low-latency shaping (best up to ~300–500 Mbps on GN630V).`,
					`Antara muka WAN: ${q?.interface || wanDev}. Mengaktifkan SQM akan mematikan offload aliran secara automatik tanpa but semula untuk ping yang stabil (sesuai sehingga ~300–500 Mbps pada GN630V).`)),
			h('div', { class: 'card-actions justify-end' },
				h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: go }, tr('Save QoS', 'Simpan QoS')))));
}
