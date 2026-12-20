/*
 * Telemetry & traffic helpers shared by Home, System and Monitor & Tools:
 * per-core CPU (alphawrt.cpu), memory/load/uptime (system.info), and
 * flash/conntrack/thermal/kernel (ideas.tools.telemetry, optional).
 */
import { h, rows, fmtTime } from './ui.js';
import { tr } from './i18n.js';
import { maybe } from './rpc.js';

export function fmtBytes(b) {
	b = Number(b) || 0;
	if (b < 1024) return `${Math.round(b)} B`;
	if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
	if (b < 1073741824) return `${(b / 1048576).toFixed(1)} MB`;
	if (b < 1099511627776) return `${(b / 1073741824).toFixed(2)} GB`;
	return `${(b / 1099511627776).toFixed(2)} TB`;
}

export function fmtRate(bytesPerSec) {
	const bits = Math.max(0, Number(bytesPerSec) || 0) * 8;
	if (bits < 1000) return `${Math.round(bits)} bps`;
	if (bits < 1e6) return `${(bits / 1e3).toFixed(bits < 1e5 ? 1 : 0)} Kbps`;
	if (bits < 1e9) return `${(bits / 1e6).toFixed(bits < 1e7 ? 2 : 1)} Mbps`;
	return `${(bits / 1e9).toFixed(2)} Gbps`;
}

/* Lightweight SVG dual-line throughput sparkline (RX = primary, TX = accent) */
export function sparklineSvg(rx, tx, { height = 110, compact = false } = {}) {
	const W = 420, H = height, pad = compact ? 4 : 10;
	const n = Math.max(rx.length, tx.length, 2);
	const peak = Math.max(12500, ...rx, ...tx); // min scale 100 Kbps
	const x = i => (n <= 1 ? W : (i / (n - 1)) * W).toFixed(1);
	const y = v => (H - pad - (Math.max(0, v) / peak) * (H - pad * 2)).toFixed(1);
	const line = arr => arr.map((v, i) => `${x(i)},${y(v)}`).join(' ');
	const area = arr => arr.length ? `0,${H} ${line(arr)} ${x(arr.length - 1)},${H}` : '';
	const NS = 'http://www.w3.org/2000/svg';
	const s = document.createElementNS(NS, 'svg');
	s.setAttribute('viewBox', `0 0 ${W} ${H}`);
	s.setAttribute('class', compact ? 'spark-mini' : 'spark-chart');
	s.setAttribute('preserveAspectRatio', 'none');
	s.setAttribute('aria-hidden', 'true');
	s.innerHTML = `${compact ? '' : `<line x1="0" y1="${pad}" x2="${W}" y2="${pad}" class="spark-grid"/>` +
		`<line x1="0" y1="${(H / 2).toFixed(1)}" x2="${W}" y2="${(H / 2).toFixed(1)}" class="spark-grid"/>` +
		`<line x1="0" y1="${H - pad}" x2="${W}" y2="${H - pad}" class="spark-grid"/>`}` +
		`<polygon points="${area(rx)}" class="spark-rx-fill"/>` +
		`<polygon points="${area(tx)}" class="spark-tx-fill"/>` +
		`<polyline points="${line(rx)}" class="spark-rx"/>` +
		`<polyline points="${line(tx)}" class="spark-tx"/>`;
	return s;
}

const bar = (label, v, cls = 'progress-primary') => h('div', { class: 'flex items-center gap-3' },
	h('span', { class: 'w-24 text-sm opacity-75 shrink-0' }, label),
	h('progress', { class: `progress ${cls} flex-1`, value: v ?? 0, max: 100 }),
	h('span', { class: 'w-12 text-right text-sm tabular-nums font-medium' }, v == null ? '…' : `${v}%`));

/* head: rows shown before usage rows; uptime: false when page shows it elsewhere */
export function usage(head = [], { uptime = true } = {}) {
	const el = h('div');
	let prev = null;
	const tick = async () => {
		const [ info, cpu, tel ] = await Promise.all([
			maybe('system', 'info'),
			maybe('alphawrt', 'cpu').then(r => r.cpu || []),
			maybe('ideas.tools', 'telemetry', {}, {})
		]);
		const pct = prev && cpu.length == prev.length
			? cpu.map(([ b, t ], i) => Math.max(0, Math.min(100, Math.round((b - prev[i][0]) / ((t - prev[i][1]) || 1) * 100))))
			: null;
		prev = cpu;
		const mem = info.memory, used = mem && mem.total - (mem.available ?? mem.free);
		const memPct = mem?.total ? Math.round(used / mem.total * 100) : null;
		const fl = tel.flash, ct = tel.conntrack, temps = tel.temps || [];
		const ctPct = ct?.max > 0 ? Math.min(100, Math.round(ct.count / ct.max * 100)) : null;

		el.replaceChildren(h('div', { class: 'space-y-4' },
			h('div', { class: 'space-y-2' },
				cpu.length > 1 && cpu.slice(1).map((c, i) => bar(`CPU ${i + 1}`, pct?.[i + 1])),
				mem && bar(tr('Memory', 'Memori'), memPct, memPct > 85 ? 'progress-error' : memPct > 70 ? 'progress-warning' : 'progress-primary'),
				fl?.total_kb > 0 && bar(tr('Flash', 'Storan'), fl.pct, fl.pct > 85 ? 'progress-warning' : 'progress-primary'),
				ctPct != null && bar(tr('Connections', 'Sambungan'), ctPct, ctPct > 80 ? 'progress-warning' : 'progress-primary')),
			temps.length > 0 && h('div', { class: 'flex flex-wrap gap-2' }, temps.map(x => {
				const c = parseFloat(x.temp_c);
				const tone = c >= 80 ? 'badge-error' : c >= 68 ? 'badge-warning' : 'badge-success';
				return h('span', { class: `badge badge-soft ${tone} text-xs tabular-nums` }, `${x.label}: ${x.temp_c} °C`);
			})),
			rows([
				...head,
				mem && [ tr('Memory used', 'Memori digunakan'), `${Math.round(used / 1048576)} / ${Math.round(mem.total / 1048576)} MB` ],
				fl?.total_kb > 0 && [ tr('Flash / Overlay', 'Storan / Overlay'), `${(fl.used_kb / 1024).toFixed(1)} / ${(fl.total_kb / 1024).toFixed(1)} MB (${fl.mount})` ],
				ct?.max > 0 && [ tr('Active connections', 'Sambungan aktif'), `${Number(ct.count).toLocaleString()} / ${Number(ct.max).toLocaleString()}` ],
				info.load && [ tr('Load (1, 5, 15 min)', 'Beban (1, 5, 15 min)'), info.load.map(l => (l / 65536).toFixed(2)).join(' · ') ],
				tel.kernel && [ tr('Kernel', 'Kernel'), tel.kernel ],
				uptime && info.uptime && [ tr('Uptime', 'Tempoh aktif'), fmtTime(info.uptime) ]
			])));
	};
	return { el, tick };
}
