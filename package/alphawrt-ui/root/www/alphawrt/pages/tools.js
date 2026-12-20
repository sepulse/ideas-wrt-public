/*
 * Monitor & Tools (Asuswrt-Merlin inspired):
 *  1. Real-time Traffic Monitor (SVG RX/TX chart + interface counters)
 *  2. Network Diagnostics (Ping, Traceroute, NSLookup) & Wake-on-LAN
 *  3. Live System Log viewer with search & quick topic filters
 */
import { h, icon, badge, card, sections, field, choice, toast } from '../lib/ui.js';
import { call, maybe, uci } from '../lib/rpc.js';
import { t, tr } from '../lib/i18n.js';
import { fmtBytes, fmtRate, sparklineSvg } from '../lib/stats.js';

const MAX_PTS = 30;

export default {
	get title() { return t('nav_tools'); },

	async render(main, { signal }) {
		await uci.load('dhcp');
		main.append(h('h1', {}, this.title));

		const traffic = this.trafficCard(signal);
		const diag = this.diagnosticsCard();
		const wol = await this.wolCard();
		const syslog = this.syslogCard();

		main.append(sections(this.title, [
			[ tr('Traffic Monitor', 'Pemantau Trafik'), traffic.el ],
			[ tr('Diagnostics & WoL', 'Diagnostik & WoL'), diag, wol ],
			[ tr('System Log', 'Log Sistem'), syslog.el ]
		]));

		await traffic.tick();
		await syslog.load();
		// Immediate 1 s second sample so live RX/TX speed & chart draw right away
		const warm = setTimeout(() => { if (main.isConnected) traffic.tick().catch(() => {}); }, 1000);
		const fast = setInterval(() => {
			if (!document.hidden && !traffic.el.closest('[hidden]')) traffic.tick().catch(() => {});
		}, 2000);
		signal.addEventListener('abort', () => { clearTimeout(warm); clearInterval(fast); }, { once: true });
	},

	trafficCard() {
		let selDev = '';
		let prev = null;
		const rxHist = [], txHist = [];
		let peakRx = 0, peakTx = 0;

		const devSel = h('select', { class: 'select select-sm dev-select', 'aria-label': tr('Interface', 'Antara muka') });
		devSel.onchange = () => { selDev = devSel.value; rxHist.length = txHist.length = 0; peakRx = peakTx = 0; prev = null; };

		const metricsEl = h('div', { class: 'grid grid-cols-2 lg:grid-cols-4 gap-3' });
		const chartEl = h('div', { class: 'traffic-chart' });
		const tableEl = h('div', { class: 'overflow-x-auto' });

		const el = card('activity', tr('Real-time Traffic Monitor', 'Pemantau Trafik Masa Nyata'), devSel,
			h('div', { class: 'space-y-4' },
				metricsEl,
				h('div', {},
					h('div', { class: 'flex items-center justify-between text-xs mb-1.5 opacity-75' },
						h('span', {}, tr('Live throughput (last 60s)', 'Kadar trafik semasa (60s terakhir)')),
						h('span', { class: 'flex items-center gap-3' },
							h('span', { class: 'inline-flex items-center gap-1' }, h('i', { class: 'legend-dot bg-primary' }), tr('Download (RX)', 'Muat turun (RX)')),
							h('span', { class: 'inline-flex items-center gap-1' }, h('i', { class: 'legend-dot bg-accent' }), tr('Upload (TX)', 'Muat naik (TX)')))),
					chartEl),
				h('div', {},
					h('h3', { class: 'text-sm font-semibold mb-2' }, tr('Interface counters', 'Pembilang antara muka')),
					tableEl)));
		el.classList.add('full-span');

		const metric = (label, val, sub, cls = '') => h('div', { class: 'stat-pill' },
			h('div', { class: 'text-xs opacity-70' }, label),
			h('div', { class: `text-lg font-bold tabular-nums ${cls}` }, val),
			sub && h('div', { class: 'text-xs opacity-60 tabular-nums' }, sub));

		const tick = async () => {
			const data = await maybe('ideas.tools', 'traffic', {}, null);
			const ifaces = data?.interfaces || [];
			if (!ifaces.length) {
				metricsEl.replaceChildren(h('p', { class: 'col-span-full text-sm opacity-70' },
					tr('Traffic counters unavailable on this build.', 'Pembilang trafik tidak tersedia.')));
				return;
			}
			if (!selDev || !ifaces.some(i => i.name == selDev)) {
				selDev = data.wan_dev && ifaces.some(i => i.name == data.wan_dev) ? data.wan_dev : ifaces[0].name;
			}
			if (devSel.options.length != ifaces.length) {
				devSel.replaceChildren(...ifaces.map(i => h('option', { value: i.name, selected: i.name == selDev },
					i.name == data.wan_dev ? `${i.name} (WAN)` : i.name == 'br-lan' ? 'br-lan (LAN)' : i.name)));
			}
			const cur = ifaces.find(i => i.name == selDev) || ifaces[0];
			let rxBps = 0, txBps = 0;
			if (prev && prev.name == cur.name && data.ts_ms > prev.ts_ms) {
				const dt = (data.ts_ms - prev.ts_ms) / 1000;
				rxBps = Math.max(0, (cur.rx_bytes - prev.rx_bytes) / dt);
				txBps = Math.max(0, (cur.tx_bytes - prev.tx_bytes) / dt);
			}
			prev = { ...cur, ts_ms: data.ts_ms };
			rxHist.push(rxBps); txHist.push(txBps);
			if (rxHist.length > MAX_PTS) { rxHist.shift(); txHist.shift(); }
			if (rxBps > peakRx) peakRx = rxBps;
			if (txBps > peakTx) peakTx = txBps;

			metricsEl.replaceChildren(
				metric(tr('Download', 'Muat turun'), fmtRate(rxBps), `${tr('Peak', 'Puncak')}: ${fmtRate(peakRx)}`, 'text-primary'),
				metric(tr('Upload', 'Muat naik'), fmtRate(txBps), `${tr('Peak', 'Puncak')}: ${fmtRate(peakTx)}`, 'text-warning'),
				metric(tr('Total RX', 'Jumlah RX'), fmtBytes(cur.rx_bytes), `${Number(cur.rx_packets).toLocaleString()} pkts`),
				metric(tr('Total TX', 'Jumlah TX'), fmtBytes(cur.tx_bytes), `${Number(cur.tx_packets).toLocaleString()} pkts`));

			chartEl.replaceChildren(sparklineSvg(rxHist, txHist, { height: 120 }));
			tableEl.replaceChildren(h('table', { class: 'data-tbl' },
				h('thead', {}, h('tr', {},
					h('th', {}, tr('Interface', 'Antara muka')),
					h('th', { class: 'text-right' }, 'RX'),
					h('th', { class: 'text-right' }, 'TX'),
					h('th', { class: 'text-right hidden sm:table-cell' }, tr('RX Pkts', 'Pkt RX')),
					h('th', { class: 'text-right hidden sm:table-cell' }, tr('TX Pkts', 'Pkt TX')))),
				h('tbody', {}, ifaces.map(i => h('tr', { class: i.name == selDev ? 'bg-base-200 font-semibold' : '' },
					h('td', { class: 'font-mono text-xs' }, i.name, i.name == data.wan_dev && h('span', { class: 'badge badge-primary badge-soft badge-xs ml-1.5' }, 'WAN')),
					h('td', { class: 'text-right tabular-nums text-xs' }, fmtBytes(i.rx_bytes)),
					h('td', { class: 'text-right tabular-nums text-xs' }, fmtBytes(i.tx_bytes)),
					h('td', { class: 'text-right tabular-nums text-xs hidden sm:table-cell opacity-75' }, Number(i.rx_packets).toLocaleString()),
					h('td', { class: 'text-right tabular-nums text-xs hidden sm:table-cell opacity-75' }, Number(i.tx_packets).toLocaleString()))))));
		};

		return { el, tick };
	},

	diagnosticsCard() {
		const tool = choice(tr('Tool', 'Alatan'), [
			[ 'ping', 'Ping' ],
			[ 'traceroute', 'Traceroute' ],
			[ 'nslookup', 'NSLookup' ]
		], 'ping');
		const host = field(tr('Target host or IP', 'Hos atau IP sasaran'), { value: '1.1.1.1', placeholder: '1.1.1.1 or tm.com.my' });
		const count = field(tr('Ping count', 'Bilangan ping'), { type: 'number', value: '4' });
		const dnsSrv = field(tr('DNS server (optional)', 'Pelayan DNS (pilihan)'), { placeholder: '1.1.1.1' });
		const out = h('pre', { class: 'term-out' }, tr('Run a diagnostic test to view live output.', 'Jalankan ujian diagnostik untuk melihat hasil.'));
		const runBtn = h('button', { type: 'button', class: 'btn btn-primary btn-sm' }, tr('Run test', 'Jalankan'));
		const copyBtn = h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => {
			navigator.clipboard?.writeText(out.textContent || '').then(() => toast('ok', t('btn_copied')));
		} }, icon('copy', 'size-4'), t('btn_copy'));

		const sync = () => {
			count.hidden = tool.input.value != 'ping';
			dnsSrv.hidden = tool.input.value != 'nslookup';
		};
		tool.input.onchange = sync;
		sync();

		const chips = h('div', { class: 'chip-row' },
			[ '1.1.1.1', '8.8.8.8', 'tm.com.my', 'ideaskuching.org' ].map(h0 =>
				h('button', { type: 'button', class: 'btn btn-xs btn-ghost border border-base-300', onclick: () => { host.input.value = h0; } }, h0)));

		runBtn.onclick = async () => {
			const target = host.input.value.trim();
			if (!target) return toast('warn', tr('Enter a hostname or IP address.', 'Masukkan nama hos atau alamat IP.'));
			runBtn.disabled = true;
			out.textContent = tr('Running…', 'Sedang berjalan…');
			const kind = tool.input.value;
			const args = kind == 'ping' ? { host: target, count: Number(count.input.value) || 4 }
				: kind == 'nslookup' ? { host: target, server: dnsSrv.input.value.trim() } : { host: target };
			const r = await call('ideas.tools', kind, args).catch(e => ({ ok: false, error: e.message }));
			runBtn.disabled = false;
			if (!r.ok) {
				out.textContent = `Error: ${r.error || 'failed'}`;
				return toast('bad', r.error || tr('Test failed.', 'Ujian gagal.'));
			}
			out.textContent = `$ ${r.command}\n\n${(r.output || '').trim() || '(no output)'}`;
		};

		return card('terminal', tr('Network Diagnostics', 'Diagnostik Rangkaian'), null,
			h('div', { class: 'space-y-3' },
				h('div', { class: 'grid grid-cols-1 sm:grid-cols-2 gap-3' }, tool, host),
				h('div', { class: 'grid grid-cols-1 sm:grid-cols-2 gap-3' }, count, dnsSrv),
				chips,
				h('div', { class: 'flex justify-end gap-2' }, copyBtn, runBtn),
				out));
	},

	async wolCard() {
		const leases = await maybe('luci-rpc', 'getDHCPLeases', { family: 4 }).then(r => r.dhcp_leases || []);
		const hosts = uci.sections('dhcp', 'host');
		const known = new Map();
		for (const x of hosts) if (x.mac) known.set(String(x.mac).toUpperCase(), x.name || x.ip || x.mac);
		for (const l of leases) if (l.macaddr) known.set(String(l.macaddr).toUpperCase(), l.hostname || l.ipaddr || l.macaddr);

		const pick = choice(tr('Known device', 'Peranti dikenali'),
			[ [ '', tr('Choose a device or type MAC below…', 'Pilih peranti atau taip MAC di bawah…') ],
				...[ ...known ].map(([ m, n ]) => [ m, `${n} (${m})` ]) ], '');
		const mac = field('MAC', { placeholder: 'AA:BB:CC:DD:EE:FF', hint: tr('Sends a Wake-on-LAN magic packet on br-lan.', 'Menghantar paket Wake-on-LAN pada br-lan.') });
		pick.input.onchange = () => { if (pick.input.value) mac.input.value = pick.input.value; };

		const send = async () => {
			const m = mac.input.value.trim();
			if (!/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(m))
				return toast('warn', tr('Enter a valid MAC address (AA:BB:CC:DD:EE:FF).', 'Masukkan alamat MAC yang sah.'));
			const r = await call('alphawrt-homelab', 'wol', { mac: m }).catch(e => ({ error: e.message }));
			toast(r.ok ? 'ok' : 'bad', r.ok ? tr('Magic packet sent.', 'Paket Wake-on-LAN dihantar.') : r.error || tr('Wake-on-LAN failed.', 'Wake-on-LAN gagal.'));
		};

		return card('restart', 'Wake-on-LAN', null,
			h('div', { class: 'space-y-3' },
				pick, mac,
				h('div', { class: 'card-actions justify-end' },
					h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: send }, tr('Send Wake-up', 'Hantar Wake-up')))));
	},

	syslogCard() {
		const filter = h('input', { type: 'search', class: 'input input-sm flex-1 min-w-40', placeholder: tr('Filter log (e.g. pppd, wifi, dnsmasq, err)…', 'Tapis log (cth. pppd, wifi, err)…') });
		const limit = h('select', { class: 'select select-sm w-28', 'aria-label': tr('Lines', 'Baris') },
			[ [ '60', '60 lines' ], [ '120', '120 lines' ], [ '250', '250 lines' ] ].map(([ v, l ]) => h('option', { value: v, selected: v == '120' }, l)));
		const box = h('div', { class: 'log-box' });
		const countBadge = h('span', { class: 'badge badge-soft badge-neutral text-xs' }, '0');
		let lastText = '';

		const load = async () => {
			const r = await maybe('ideas.tools', 'syslog', { lines: Number(limit.value) || 120, filter: filter.value.trim() }, null);
			const lines = r?.lines || [];
			lastText = lines.join('\n');
			countBadge.textContent = String(lines.length);
			if (!lines.length) {
				box.replaceChildren(h('div', { class: 'opacity-65 p-3 text-xs' }, tr('No matching log entries.', 'Tiada entri log sepadan.')));
				return;
			}
			box.replaceChildren(...lines.map(ln => {
				const cls = /\b(err|error|crit|alert|fail|oom)\b/i.test(ln) ? 'log-err'
					: /\b(warn|warning|notice)\b/i.test(ln) ? 'log-warn' : '';
				return h('div', { class: `log-line ${cls}` }, ln);
			}));
			box.scrollTop = box.scrollHeight;
		};

		let debounce;
		filter.oninput = () => { clearTimeout(debounce); debounce = setTimeout(load, 250); };
		limit.onchange = load;

		const chips = h('div', { class: 'chip-row' }, [
			[ '', tr('All', 'Semua') ],
			[ 'pppd', 'WAN / PPPoE' ],
			[ 'hostapd', 'Wi-Fi' ],
			[ 'dnsmasq', 'DHCP / DNS' ],
			[ 'err', tr('Errors', 'Ralat') ]
		].map(([ q, lbl ]) => h('button', { type: 'button', class: 'btn btn-xs btn-ghost border border-base-300', onclick: () => { filter.value = q; load(); } }, lbl)));

		const el = card('terminal', tr('System Log', 'Log Sistem'), countBadge,
			h('div', { class: 'space-y-3' },
				h('div', { class: 'flex flex-wrap gap-2 items-center' },
					filter, limit,
					h('button', { type: 'button', class: 'btn btn-sm btn-ghost', onclick: () => navigator.clipboard?.writeText(lastText).then(() => toast('ok', t('btn_copied'))) }, icon('copy', 'size-4')),
					h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: load }, icon('restart', 'size-4'), tr('Refresh', 'Muat semula'))),
				chips,
				box));
		el.classList.add('full-span');
		return { el, load };
	}
};
