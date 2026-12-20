/*
 * Wi-Fi: per band on/off, channel (Auto, self-healing, or a fixed channel
 * and width) and a join QR code; one name, password and security for both
 * bands or one each; band steering; the guest network; up to four extra
 * names on the main network (multi-SSID). On WS3's
 * alphawrt.wifi backend (contract v2: side-session notes ws3-wifi-contract.md).
 */
import { h, icon, badge, card, sections, field, toggle, choice, modal, toast, redraw, fmtTime } from '../lib/ui.js';
import { call, maybe, uci } from '../lib/rpc.js';
import { tr } from '../lib/i18n.js';
import { bandLabel, editableBand, wifiEditor } from '../lib/smart-connect.js';
import { save } from '../lib/apply.js';
import { qrSvg, wifiQr } from '../lib/qr.js';

const BAND = { '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' };
const SECURITY = [ [ 'wpa2-wpa3', 'WPA2 + WPA3 (recommended)' ], [ 'wpa2', 'WPA2 only (printers and older devices)' ], [ 'wpa3', 'WPA3 only' ] ];
const ENCRYPTION = { wpa2: 'psk2', 'wpa2-wpa3': 'sae-mixed', wpa3: 'sae' };

/* WPA passphrase: 8-63 printable characters, or 64 hex digits (not with WPA3 only) */
const keyOk = (k, sec) => /^[\x20-\x7e]{8,63}$/.test(k) || (sec != 'wpa3' && /^[0-9a-fA-F]{64}$/.test(k));
const ssidOk = s => s.length > 0 && new TextEncoder().encode(s).length <= 32;
const secOf = s => SECURITY.some(x => x[0] == s) ? s : 'wpa2-wpa3';
/* Note: four extra names; each takes one more AP per radio (mt76 allows 16, the guest network takes one) */
const MAX_EXTRAS = 4;

export function showQr(ssid, key) {
	modal(tr('Join ', 'Sambung ke ') + ssid, h('div', { class: 'flex flex-col items-center gap-3' }, qrSvg(wifiQr(ssid, key)),
		h('p', { class: 'text-sm opacity-70 text-center' }, tr('Scan with your phone camera to connect.', 'Imbas dengan kamera telefon untuk menyambung.'))),
		[ [ tr('Done', 'Selesai'), 'btn-primary', true ] ]);
}

/* Basic edits never rewrite the channel, guest networks or radio settings. */
function basicWifi(st) {
	const bands = st.bands.filter(editableBand);
	const form = h('form', { class: 'basic-settings' });
	for (const b of st.bands.filter(b => !editableBand(b))) {
		form.append(card('wifi', bandLabel(b), null, h('p', {}, !b.enabled
			? tr('Wi-Fi is off. Switch to Advanced to turn it on.', 'Wi-Fi dimatikan. Buka mod Lanjutan untuk menghidupkannya.')
			: tr('Use Advanced to set up Wi-Fi security.', 'Buka mod Lanjutan untuk menetapkan keselamatan Wi-Fi.'))));
	}
	if (!bands.length) return form;
	const { shared, note, sharing, activeNetworks, validateNames } = wifiEditor(bands, st.same_name);
	const saveLabel = tr('Save changes', 'Simpan perubahan');
	const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, saveLabel);
	const details = h('div', { class: 'settings-form' });
	const error = h('p', { class: 'text-error text-sm empty:hidden', role: 'alert' });
	const entries = () => activeNetworks().flatMap(n => (sharing() ? bands : [ n.b ]).map(b => ({
		b, ssid: n.name.input.value, key: n.password.input.value
	})));
	const changed = ({ b, ssid, key }) => ssid !== b.ssid || key !== b.key;
	function update() {
		error.textContent = '';
		submit.disabled = !entries().some(changed);
		for (const qr of details.querySelectorAll('button.btn-outline')) qr.disabled = !submit.disabled;
	}
	function draw() {
		details.replaceChildren(...activeNetworks().map(n => {
			const qr = h('button', { type: 'button', class: 'btn btn-outline', onclick: () => showQr(n.b.ssid, n.b.key) },
				icon('qr', 'size-4'), tr('Show QR code', 'Papar kod QR'));
			return h('div', {}, n.el, qr);
		}));
		update();
	}
	form.append(card('wifi', bands.map(bandLabel).join(' + '), null,
		[ shared, note, details, error, h('div', { class: 'form-actions' }, submit) ]));
	if (shared) shared.input.addEventListener('change', draw);
	form.addEventListener('input', update);
	draw();
	form.onsubmit = async e => {
		e.preventDefault();
		if (submit.disabled) return;
		try { validateNames(); } catch (e) { error.textContent = e.message; return; }
		const changes = entries().filter(changed);
		for (const { b, ssid, key } of changes) {
			if (!ssid.trim() || !ssidOk(ssid)) return error.textContent = tr('Enter a Wi-Fi name up to 32 bytes.', 'Masukkan nama Wi-Fi sehingga 32 bait.');
			if (key !== b.key && !keyOk(key, b.security)) return error.textContent = tr('Use 8–63 printable ASCII characters.', 'Gunakan 8–63 aksara ASCII yang boleh dicetak.');
		}
		if (!await modal(saveLabel + '?', h('p', {}, tr('You may lose this connection. Reconnect using the new Wi-Fi details.',
			'Sambungan mungkin terputus. Sambung semula menggunakan maklumat Wi-Fi baharu.')),
			[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ saveLabel, 'btn-primary', true ] ])) return;
		form.inert = true;
		try {
			const ops = changes.map(({ b, ssid, key }) => {
				const values = {};
				if (ssid !== b.ssid) values.ssid = ssid;
				if (key !== b.key) values.key = key;
				return [ 'set', 'wireless', b.iface, values ];
			});
			await save(ops, { rollback: false, what: tr('Saving Wi-Fi', 'Menyimpan Wi-Fi') });
			for (const { b, ssid, key } of changes) Object.assign(b, { ssid, key });
			st.same_name = sharing();
			delete form.closest('main')?.dataset.edited;
			form.replaceWith(basicWifi(st));
			toast('ok', tr('Wi-Fi settings saved.', 'Tetapan Wi-Fi disimpan.'));
		} catch (e) { form.inert = false; toast('bad', e.message); }
	};
	return form;
}

export default {
	title: 'Wi-Fi',

	async render(main, { advanced }) {
		const [ st ] = await Promise.all([ maybe('alphawrt.wifi', 'status', {}, null), uci.load('wireless', 'usteer', 'firewall', 'network') ]);
		main.append(h('h1', { class: 'text-2xl font-bold' }, 'Wi-Fi'));
		if (!st || !st.bands)
			return main.append(card('wifi', 'Wi-Fi', badge('off', 'Unavailable'),
				h('p', { class: 'text-sm opacity-70' }, tr('Wi-Fi settings are unavailable.', 'Tetapan Wi-Fi tidak tersedia.'))));
		const bands = st.bands;
		if (!bands.length)
			return main.append(h('p', {}, 'No Wi-Fi radios found.'));
		/* Quick Setup's path from this box's Wi-Fi to the router (lan -> gnmgmt, NAT) */
		const viaRouter = uci.sections('firewall', 'forwarding').some(f => f.src == 'lan' && f.dest == 'gnmgmt') && uci.get('network', 'gnmgmt', 'gateway');
		if (st.mode == 'bridge')
			main.append(h('div', { role: 'status', class: 'alert alert-soft alert-info text-sm items-start' }, icon('info', 'size-5 shrink-0'),
				'In bridge mode your own router normally does Wi-Fi. If you switch this box’s Wi-Fi on, it serves the devices on LAN 2–4, not your router’s network. ',
				viaRouter ? `They reach the internet through your router at ${viaRouter}.`
					: 'They have no internet: to give them internet through your router, run Quick Setup again and keep this box’s Wi-Fi on.'));

		if (!advanced) return main.append(basicWifi(st));

		const pw = (label, value, sec) => field(label, { value: value || '', password: true, autocomplete: 'new-password',
			hint: sec == 'wpa3' ? '8 to 63 characters. WPA3 only: older devices may not connect.' : sec == 'wpa2-wpa3' ? '8 to 63 characters. If a printer or older device won’t connect, choose WPA2 only.' : '8 to 63 characters.' });
		const shared = { ssid: field('Network name', { value: bands[0].ssid || '', maxlength: 32 }), key: pw('Password', bands[0].key),
			sec: choice('Security', SECURITY, secOf(bands[0].security)) };

		const per = bands.map(b => {
			const p = { b, on: toggle(`${BAND[b.band] || b.band} on`, b.enabled),
				ssid: field('Network name', { value: b.ssid || '', maxlength: 32 }), key: pw('Password', b.key),
				sec: choice('Security', SECURITY, secOf(b.security)),
				chan: choice('Channel', [ [ 'auto', 'Auto' ], ...(b.channels || []).map(c => [ String(c.channel), `${c.channel}${c.dfs ? ' · radar check' : ''}` ]) ],
					b.auto_channel ? 'auto' : String(b.channel)),
				width: choice('Width', (b.widths || []).map(w => [ String(w), `${w} MHz` ]), String(b.width_mhz)),
				info: h('div') };
			/* widths the chosen channel allows (5 GHz 149+ stops at 80 MHz) */
			/* on a channel change, never on load: the saved width stays as it is */
			const fit = changed => {
				const auto = p.chan.input.value == 'auto', c = (b.channels || []).find(x => String(x.channel) == p.chan.input.value);
				const ok = auto ? b.widths || [] : c?.widths || b.widths || [];
				for (const o of p.width.input.options) o.disabled = changed && !ok.includes(+o.value);
				if (changed && p.width.input.selectedOptions[0]?.disabled) p.width.input.value = String(Math.max(...ok));
				const a = b.auto, sw = a?.last_switch;
				/* the saved width, unless the radio runs narrower (2.4 GHz falls back to 20 MHz near other networks) */
				const lw = !changed && b.live_width_mhz < b.width_mhz && ` Running at ${b.live_width_mhz} MHz now${b.band == '2g'
					? ': other Wi-Fi networks nearby, so 40 MHz would step on them' : ''}.`;
				p.info.replaceChildren(h('p', { class: 'text-xs opacity-70 mt-1' }, auto
					? [ 'Picks a quiet channel and moves if it gets crowded, never while you’re using it.',
						a?.busy_pct != null && b.channel != null && ` Now: channel ${b.channel}, ${a.busy_pct}% busy.`,
						sw && ` Last moved ${fmtTime(Date.now() / 1000 - sw.time)} ago, ${sw.from} → ${sw.to}: ${sw.reason}.`, lw ]
					: [ c?.dfs ? 'Radar channel: Wi-Fi starts after a 1-minute radar check.' : '', lw ]));
			};
			p.chan.input.addEventListener('change', () => fit(true));
			fit(false);
			return p;
		});
		const { shared: together, note, sharing, validateNames } = wifiEditor(bands, st.same_name, (b, suffix) => {
			const fields = suffix ? per.find(p => p.b === b) : shared;
			return { b, name: fields.ssid, password: fields.key };
		});
		const qrButton = (ssid, key) => h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => showQr(ssid, key) }, 'Show QR code');
		const radio = p => h('div', { class: 'grid grid-cols-2 gap-3' }, p.chan, p.width);

		const steer = st.band_steering?.installed && toggle('Steer devices to the best band', st.band_steering.enabled,
			'Nudges phones and laptops onto the faster band when they’re close enough. Fast roaming (802.11k/v) stays on either way.');

		const g = st.guest || {};
		const guest = { on: toggle('Guest Wi-Fi on', g.enabled, 'Guests get the Internet but can’t see your devices or this box.'),
			ssid: field('Guest network name', { value: g.ssid || `${bands[0].ssid || 'IDEASWRT'}-Guest`, maxlength: 32 }),
			key: pw('Guest password', g.key), sec: choice('Security', SECURITY, secOf(g.security)) };
		if (!g.available) for (const x of Object.values(guest)) x.input.disabled = true;

		/* extra networks: same LAN as the main name, own name and password */
		const bandChoices = [ ...(bands.length > 1 ? [ [ 'both', 'Both bands' ] ] : []), ...bands.map(b => [ b.band, `${BAND[b.band] || b.band} only` ]) ];
		const extraRow = x => ({ x, on: toggle('On', x.enabled ?? true),
			ssid: field('Network name', { value: x.ssid || '', maxlength: 32 }), key: pw('Password', x.key, secOf(x.security)),
			sec: choice('Security', SECURITY, secOf(x.security)),
			band: choice('Bands', bandChoices, x.bands?.length == 1 ? x.bands[0] : bandChoices[0][0]) });
		const extras = (st.extras || []).map(extraRow);
		const extrasCard = () => card('wifi', 'More Wi-Fi names', extras.length ? badge('ok', `${extras.reduce((n, r) => n + (r.x.clients || 0), 0)} connected`) : null,
			h('div', { class: 'flex flex-col gap-4' },
				h('p', { class: 'text-sm opacity-70' }, 'Extra names on your home network, each with its own password: one for the kids, one for smart-home gadgets. Devices on them see your other devices. For visitors, use Guest Wi-Fi.'),
				extras.map((r, i) => h('div', { class: 'border border-base-300 rounded-box p-3' }, r.on, r.ssid, r.key, h('div', { class: 'grid grid-cols-2 gap-3' }, r.sec, r.band),
					h('div', { class: 'card-actions justify-end mt-2' },
						r.x.enabled && r.x.ssid && qrButton(r.x.ssid, r.x.key),
						h('button', { type: 'button', class: 'btn btn-ghost btn-sm text-error', onclick: () => { extras.splice(i, 1); draw(); } }, 'Remove')))),
				extras.length < MAX_EXTRAS && h('button', { type: 'button', class: 'btn btn-outline btn-sm self-start',
					onclick: () => { extras.push(extraRow({ ssid: `${bands[0].ssid || 'IDEASWRT'}-${extras.length + 2}`.slice(-32) })); draw(); } }, 'Add a Wi-Fi name')));

		const body = h('div', { class: 'grid gap-4 lg:grid-cols-2 items-start' });
		const guestCard = () => card('wifi', 'Guest Wi-Fi', g.enabled ? badge('ok', `${g.clients || 0} connected`) : badge('off', 'Off'),
			h('div', { class: g.available ? '' : 'opacity-50' }, guest.on, guest.ssid, guest.key, guest.sec,
				!g.available && h('p', { class: 'text-sm mt-2' }, g.reason == 'bridge' ? 'Your own router handles guest Wi-Fi in bridge mode.' : 'Guest Wi-Fi isn’t available right now.'),
				g.enabled && h('div', { class: 'card-actions justify-end mt-3' }, qrButton(g.ssid, g.key))));
		const guestPane = h('div', { class: 'grid gap-4 lg:grid-cols-2 items-start' });
		const draw = () => {
			body.replaceChildren(...[
				sharing() && card('wifi', 'Your Wi-Fi', null, h('div', {}, shared.ssid, shared.key, shared.sec,
					h('div', { class: 'card-actions justify-end mt-3' }, qrButton(bands[0].ssid, bands[0].key)))),
				per.map(p => card('wifi', BAND[p.b.band] || p.b.band, p.b.enabled ? badge('ok', `${p.b.clients} connected`) : badge('off', 'Off'),
					h('div', {}, p.on, !sharing() && [ p.ssid, p.key, p.sec ], radio(p), p.info,
						!sharing() && p.b.enabled && h('div', { class: 'card-actions justify-end mt-3' }, qrButton(p.b.ssid, p.b.key))))),
				steer && card('wifi', 'Band steering', null, steer)
			].flat().filter(Boolean));
			guestPane.replaceChildren(guestCard(), extrasCard());
		};
		if (together) together.input.addEventListener('change', draw);
		draw();

		const makeSaveBtn = () => {
			const b = h('button', { type: 'button', class: 'btn btn-primary w-full sm:w-auto sm:px-8' }, tr('Save', 'Simpan'));
			b.addEventListener('click', async () => {
				try {
					validateNames();
					await this.save(st, per, sharing(), shared, steer, guest, extras);
				} catch (e) { toast('bad', e.message); }
			});
			return b;
		};

		const wirelessTab = h('div', { class: 'space-y-4 full-span' },
			together && h('div', { class: 'card bg-base-100 border border-base-300' }, h('div', { class: 'card-body p-5' }, together, note)),
			body,
			h('div', { class: 'flex justify-end' }, makeSaveBtn()));
		const guestTab = h('div', { class: 'space-y-4 full-span' },
			guestPane,
			h('div', { class: 'flex justify-end' }, makeSaveBtn()));

		const survey = this.siteSurveyCard(bands);
		const sched = await this.schedulerCard();

		main.append(sections('Wi-Fi', [
			[ tr('Wireless', 'Tanpa Wayar'), wirelessTab ],
			[ tr('Guest & Extra', 'Tetamu & Tambahan'), guestTab ],
			[ tr('Site Survey', 'Imbasan Saluran'), survey ],
			[ tr('Scheduler', 'Jadual Wi-Fi'), sched ]
		]));
	},

	siteSurveyCard(bands) {
		const bandSel = choice(tr('Radio band', 'Jalur radio'), bands.map(b => [ b.radio, `${BAND[b.band] || b.band} (${b.radio})` ]), bands[0]?.radio || '');
		const scanBtn = h('button', { type: 'button', class: 'btn btn-primary btn-sm' }, icon('scan', 'size-4'), tr('Scan nearby Wi-Fi', 'Imbas Wi-Fi berdekatan'));
		const chSummary = h('div', { class: 'ch-grid' });
		const out = h('div', { class: 'overflow-x-auto' }, h('p', { class: 'text-sm opacity-70' },
			tr('Scan nearby Wi-Fi networks to see channel congestion and pick the quietest channel.', 'Imbas rangkaian Wi-Fi berdekatan untuk melihat kesesakan saluran.')));

		scanBtn.onclick = async () => {
			scanBtn.disabled = true;
			out.replaceChildren(h('div', { class: 'flex items-center gap-2 text-sm opacity-75 py-4' },
				h('span', { class: 'loading loading-spinner loading-sm text-primary' }), tr('Scanning airwaves…', 'Mengimbas saluran…')));
			chSummary.replaceChildren();
			const wstatus = await maybe('luci-rpc', 'getWirelessDevices');
			const radio = bandSel.input.value;
			const dev = wstatus?.[radio]?.interfaces?.find(i => i.ifname)?.ifname || radio;
			const res = await maybe('iwinfo', 'scan', { device: dev }, null);
			scanBtn.disabled = false;
			const aps = (res?.results || []).sort((a, b) => (b.signal ?? -99) - (a.signal ?? -99));
			if (!aps.length) {
				return out.replaceChildren(h('p', { class: 'text-sm opacity-70 py-2' },
					tr('No nearby networks returned (radio may be off or busy).', 'Tiada rangkaian ditemui (radio mungkin dimatikan atau sibuk).')));
			}
			const counts = {};
			for (const a of aps) if (a.channel) counts[a.channel] = (counts[a.channel] || 0) + 1;
			chSummary.replaceChildren(...Object.entries(counts).sort((a, b) => +a[0] - +b[0]).map(([ ch, n ]) =>
				h('span', { class: `badge badge-soft ${n >= 4 ? 'badge-error' : n >= 2 ? 'badge-warning' : 'badge-success'} text-xs` }, `Ch ${ch}: ${n} AP`)));
			out.replaceChildren(h('table', { class: 'data-tbl' },
				h('thead', {}, h('tr', {},
					h('th', {}, 'SSID'),
					h('th', {}, tr('Ch', 'Sal')),
					h('th', {}, tr('Signal', 'Isyarat')),
					h('th', { class: 'hidden sm:table-cell' }, tr('Security', 'Keselamatan')),
					h('th', { class: 'hidden md:table-cell' }, 'BSSID'))),
				h('tbody', {}, aps.map(a => {
					const sig = a.signal ?? -90;
					const enc = a.encryption?.description || (a.encryption?.enabled ? 'WPA' : 'Open');
					return h('tr', {},
						h('td', { class: 'font-medium max-w-44 truncate' }, a.ssid || h('span', { class: 'opacity-50 italic' }, tr('Hidden', 'Tersembunyi'))),
						h('td', { class: 'font-mono text-xs' }, a.channel || '—'),
						h('td', { class: 'tabular-nums text-xs' },
							h('span', { class: sig >= -60 ? 'text-success font-semibold' : sig >= -75 ? 'text-warning' : 'opacity-70' }, `${sig} dBm`)),
						h('td', { class: 'text-xs hidden sm:table-cell opacity-80' }, enc),
						h('td', { class: 'font-mono text-xs hidden md:table-cell opacity-65' }, a.bssid || '—'));
				}))));
		};

		const el = card('scan', tr('Wi-Fi Site Survey', 'Imbasan Saluran Wi-Fi'), null,
			h('div', { class: 'space-y-4' },
				h('div', { class: 'flex flex-wrap items-end gap-3' }, h('div', { class: 'flex-1 min-w-48' }, bandSel), scanBtn),
				chSummary,
				out));
		el.classList.add('full-span');
		return el;
	},

	async schedulerCard() {
		const sc = await maybe('ideas.tools', 'wifi_schedule_get', {}, { enabled: false, off_time: '23:30', on_time: '06:30', days: '*', target: 'all' });
		const on = toggle(tr('Enable Wi-Fi sleep schedule', 'Aktifkan jadual tidur Wi-Fi'), !!sc.enabled,
			tr('Automatically turns selected Wi-Fi off at night and back on in the morning.', 'Mematikan Wi-Fi terpilih secara automatik pada waktu malam dan menghidupkannya semula pada waktu pagi.'));
		const offTime = field(tr('Turn Wi-Fi off at (24h)', 'Matikan Wi-Fi pada (24j)'), { type: 'time', value: sc.off_time || '23:30' });
		const onTime = field(tr('Turn Wi-Fi on at (24h)', 'Hidupkan Wi-Fi pada (24j)'), { type: 'time', value: sc.on_time || '06:30' });
		const days = choice(tr('Days', 'Hari'), [
			[ '*', tr('Every day', 'Setiap hari') ],
			[ '1,2,3,4,5', tr('Weekdays (Mon–Fri)', 'Hari bekerja (Isn–Jum)') ],
			[ '0,6', tr('Weekends (Sat–Sun)', 'Hujung minggu (Sab–Ahd)') ]
		], sc.days || '*');
		const target = choice(tr('Scope', 'Skop'), [
			[ 'all', tr('All Wi-Fi networks', 'Semua rangkaian Wi-Fi') ],
			[ 'guest', tr('Guest Wi-Fi only', 'Wi-Fi Tetamu sahaja') ],
			[ '5g', '5 GHz ' + tr('only', 'sahaja') ],
			[ '2g', '2.4 GHz ' + tr('only', 'sahaja') ]
		], sc.target || 'all');

		const saveSched = async () => {
			const r = await call('ideas.tools', 'wifi_schedule_set', {
				enabled: on.input.checked,
				off_time: offTime.input.value || '23:30',
				on_time: onTime.input.value || '06:30',
				days: days.input.value,
				target: target.input.value
			}).catch(e => ({ ok: false, error: e.message }));
			if (!r.ok) return toast('bad', r.error || tr('Saving schedule failed.', 'Gagal menyimpan jadual.'));
			toast('ok', on.input.checked ? tr('Wi-Fi schedule saved.', 'Jadual Wi-Fi disimpan.') : tr('Wi-Fi schedule disabled.', 'Jadual Wi-Fi dimatikan.'));
		};

		return card('calendar', tr('Wi-Fi Scheduler', 'Jadual Wi-Fi'), sc.enabled ? badge('ok', `${sc.off_time}–${sc.on_time}`) : badge('off', tr('Off', 'Mati')),
			h('div', { class: 'space-y-4' },
				on,
				h('div', { class: 'grid grid-cols-1 sm:grid-cols-2 gap-3' }, offTime, onTime),
				h('div', { class: 'grid grid-cols-1 sm:grid-cols-2 gap-3' }, days, target),
				h('div', { class: 'card-actions justify-end' },
					h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: saveSched }, tr('Save schedule', 'Simpan jadual')))));
	},

	async save(st, per, one, shared, steer, guest, extras) {
		const ops = [], problems = new Set();
		let cutsOff = false, goingOff = false;

		for (const p of per) {
			const src = one ? shared : p, ssid = src.ssid.input.value, key = src.key.input.value, sec = src.sec.input.value, on = p.on.input.checked;
			if (!ssidOk(ssid)) problems.add('A network name needs 1 to 32 characters.');
			if (!keyOk(key, sec)) problems.add('A Wi-Fi password needs 8 to 63 characters.');
			if (p.b.enabled && !on) goingOff = true;
			if (p.b.enabled && (!on || ssid != p.b.ssid || key != p.b.key || sec != secOf(p.b.security))) cutsOff = true;
			ops.push([ 'set', 'wireless', p.b.iface, { disabled: on ? '0' : '1', ssid, key, encryption: ENCRYPTION[sec] } ]);
			/* OpenWrt then picks the PMF setting that matches the encryption */
			ops.push([ 'unset', 'wireless', p.b.iface, 'ieee80211w' ]);
			/* the band is on only if its radio is too: Advanced can switch off either */
			const gen = /^EHT/.test(uci.get('wireless', p.b.radio, 'htmode')) ? 'EHT' : 'HE', width = p.width.input.value;
			/* keep Wi-Fi 7 radios on Wi-Fi 7. Auto can't pick 160 MHz: only channels 36-64 and 100-128 have it */
			const radio = { channel: width == '160' && p.chan.input.value == 'auto' ? '100' : p.chan.input.value, ...(width ? { htmode: `${gen}${width}` } : {}) };
			ops.push([ 'set', 'wireless', p.b.radio, radio ]);
			if (on) ops.push([ 'unset', 'wireless', p.b.radio, 'disabled' ]);
		}

		const g = st.guest || {};
		if (g.available && (guest.on.input.checked || g.enabled)) {
			const on = guest.on.input.checked, ssid = guest.ssid.input.value, key = guest.key.input.value, sec = guest.sec.input.value;
			if (on && !ssidOk(ssid)) problems.add('The guest network name needs 1 to 32 characters.');
			if (on && !keyOk(key, sec)) problems.add('The guest password needs 8 to 63 characters.');
			if (on && !g.configured && !problems.size) {
				const r = await call('alphawrt.wifi', 'guest_setup');
				if (!r.ok) return toast('bad', r.error == 'bridge' ? 'Guest Wi-Fi isn’t available in bridge mode.' : 'Setting up guest Wi-Fi failed.');
			}
			for (const s of [ 'guest_2g', 'guest_5g' ]) {
				ops.push([ 'set', 'wireless', s, on ? { disabled: '0', ssid, key, encryption: ENCRYPTION[sec] } : { disabled: '1' } ]);
				if (on) ops.push([ 'unset', 'wireless', s, 'ieee80211w' ]);
			}
		}

		/* extra names: rows renumber 1..n on each save; old sections past that go */
		const lanNet = uci.get('wireless', st.bands[0].iface, 'network') || 'lan';
		const keep = new Set();
		extras.forEach((r, i) => {
			const ssid = r.ssid.input.value, key = r.key.input.value, sec = r.sec.input.value, on = r.on.input.checked, want = r.band.input.value;
			if (!ssidOk(ssid)) problems.add('A network name needs 1 to 32 characters.');
			if (!keyOk(key, sec)) problems.add('A Wi-Fi password needs 8 to 63 characters.');
			for (const b of st.bands) {
				if (want != 'both' && want != b.band) continue;
				const name = `extra${i + 1}_${b.band}`;
				keep.add(name);
				ops.push([ 'set', 'wireless', name, { device: b.radio, mode: 'ap', network: lanNet, ssid, key, encryption: ENCRYPTION[sec],
					disabled: on ? '0' : '1', ieee80211k: '1', bss_transition: '1' }, 'wifi-iface' ]);
				ops.push([ 'unset', 'wireless', name, 'ieee80211w' ]);
			}
		});
		for (const x of st.extras || []) for (const b of x.bands || []) {
			const name = `extra${x.id}_${b}`;
			if (!keep.has(name)) ops.push([ 'remove', 'wireless', name ]);
		}
		/* someone on an extra name that changes can't confirm either */
		if ((st.extras || []).length) cutsOff = true;

		if (steer && steer.input.checked != st.band_steering.enabled) {
			const sec = uci.sections('usteer', 'usteer')[0]?.['.name'];
			if (sec) ops.push([ 'set', 'usteer', sec, { band_steering_interval: steer.input.checked ? '30000' : '0' } ]);
		}

		if (problems.size)
			return toast('warn', [ ...problems ].join(' '));
		if (goingOff && !await modal('Switch Wi-Fi off?', h('p', {}, 'If this phone or laptop is connected over that Wi-Fi, it loses this page. Use a cable or the other band to get back.'),
			[ [ 'Cancel', 'btn-ghost', false ], [ 'Switch off', 'btn-warning', true ] ]))
			return;

		/* a browser on a network whose name, password or security just changed can never confirm,
		 * so that save goes through without rollback; everything else keeps the 30 s safety net */
		const ok = await save(ops, { rollback: !cutsOff, what: 'Saving Wi-Fi' });
		toast(ok ? 'ok' : 'warn', ok ? 'Saved. Devices reconnect with the new settings.' : 'The box didn’t confirm the change, so it was undone.');
		redraw();
	}
};
