/* Everyday setup. Keep the provider-specific setup module behind Manual. */
import { h, icon, toast, redraw } from '../lib/ui.js';
import { t, tr } from '../lib/i18n.js';
import { routerMode, maybe, uci } from '../lib/rpc.js';
import { save } from '../lib/apply.js';
import { dnsSettings } from '../lib/dns.js';
import { connectionEditor } from '../lib/interfaces.js';
import { bandLabel, editableBand, wifiEditor } from '../lib/smart-connect.js';
import { networkArt } from '../lib/art.js';

export default {
	get title() { return t('nav_setup'); },
	async render(main, { hasWifi, switchMode, signal }) {
		const [ wifi, dump, providers ] = await Promise.all([
			hasWifi && maybe('alphawrt.wifi', 'status', {}, null),
			maybe('network.interface', 'dump'),
			maybe('alphawrt', 'presets'),
			uci.load('network', 'dhcp', 'alphawrt', 'wireless', 'dnsproxy')
		]);
		if (!main.isConnected) return;
		const wan = uci.get('network', 'wan') || {};
		const ap = routerMode() == 'ap';
		const current = dump.interface?.find(i => i.interface == (ap ? 'lan' : 'wan'));
		const canEdit = !ap && routerMode() != 'bridge' && wan.disabled != '1' && wan.auto != '0' && [ 'dhcp', 'pppoe', 'static' ].includes(wan.proto);
		const editor = canEdit && connectionEditor(false, providers.presets || []);
		const dns = canEdit && dnsSettings({ compact: true, live: current });
		const manual = () => switchMode(true, 'manual');
		const wifiBands = (wifi?.bands || []).filter(editableBand);
		const { shared, note, networks, bands, sharing, activeNetworks, validateNames } = wifiEditor(wifiBands, wifi?.same_name);
		const details = h('div', { class: 'settings-form' });
		const showBands = () => details.replaceChildren(...activeNetworks().map(n => n.el));
		if (shared) shared.input.addEventListener('change', showBands);
		showBands();
		const unavailable = (wifi?.bands || []).filter(b => !wifiBands.includes(b)).map(b =>
			h('p', { class: 'settings-hint' }, bandLabel(b), b.enabled
				? tr(' uses a security mode you can edit in Wi-Fi settings.', ' menggunakan mod keselamatan yang boleh diubah dalam tetapan Wi-Fi.')
				: tr(' is off. You can enable it in Wi-Fi settings.', ' dimatikan. Anda boleh mengaktifkannya dalam tetapan Wi-Fi.')));
		const first = uci.get('alphawrt', 'setup', 'done') == '0';
		const labels = [ 'Internet', ...(networks.length ? [ 'Wi-Fi' ] : []), tr('Review', 'Semak') ];
		const last = labels.length - 1;
		const panel = h('div', { class: 'quick-panel' });
		const heading = h('h1', {}, this.title);
		const back = tr('Back', 'Kembali');
		const next = tr('Next', 'Seterusnya');
		const finish = tr('Finish', 'Selesai');
		const hint = txt => h('p', { class: 'settings-hint' }, txt);
		const progress = h('ol', { class: 'setup-progress' });
		const manualLink = h('button', { type: 'button', class: 'manual-link', onclick: manual },
			icon('system', 'size-4'), tr('Advanced / Manual', 'Lanjutan / Manual'));
		main.append(h('div', { class: 'quick-title' }, heading, manualLink),
			h('section', { class: 'quick-setup' }, progress, panel));
		// Keep credentials in the existing fields. History contains only a run ID and step number.
		const run = crypto.getRandomValues(new Uint32Array(1))[0];
		let step = 0, saving = false, pendingFocus = null;
		history.replaceState({ run, step }, '');
		function backTo(target, focus = null) {
			if (saving || target >= step) return;
			pendingFocus = focus;
			history.go(target - step);
		}
		window.addEventListener('popstate', ({ state }) => {
			if (!main.isConnected || state?.run !== run || state.step === step) return;
			const delta = state.step - step;
			if (saving) return history.go(-delta);
			if (delta > 0) {
				try { plan(state.step === last); }
				catch (err) {
					panel.querySelector('[role=alert]').textContent = err.message;
					return history.go(-delta);
				}
			}
			step = state.step;
			draw();
			pendingFocus?.focus();
			pendingFocus = null;
		}, { signal });

		function reviewRow(label, value, target, focus) {
			return h('div', { class: 'manual-review' },
				h('strong', {}, label), h('div', {}, value),
				h('button', { type: 'button', class: 'link link-primary', 'aria-label': tr('Edit ', 'Ubah ') + label,
					onclick: () => backTo(target, focus) }, tr('Edit', 'Ubah')));
		}
		function plan(includeWifi = step > 0) {
			const connection = editor ? editor.read() : { ops: [], label: ap ? tr('Main router', 'Router utama') : tr('Existing connection', 'Sambungan semasa') };
			const ops = [];
			let wifiChanged = false;
			const review = [ reviewRow('Internet', connection.label, 0, editor?.el?.querySelector('select')) ];
			if (dns) {
				const resolver = dns.read();
				connection.ops.push(...resolver.ops);
				review.push(reviewRow('DNS', resolver.label, 0, dns.input));
			}
			if (includeWifi) validateNames();
			if (includeWifi) for (const n of activeNetworks()) {
				const ssid = n.name.input.value, key = n.password.input.value;
				const group = sharing() ? wifiBands : [ n.b ];
				let passwordChanged = false;
				for (const b of group) {
					const values = {};
					if (ssid != b.ssid) {
						if (!ssid.trim() || new TextEncoder().encode(ssid).length > 32) throw Error(tr('Enter a shorter Wi-Fi name (1–32 bytes).', 'Gunakan nama Wi-Fi sepanjang 1–32 bait.'));
						values.ssid = ssid;
					}
					if (key != b.key) {
						if (!/^[\x20-\x7e]{8,63}$/.test(key)) throw Error(tr('Use 8–63 printable ASCII characters.', 'Gunakan 8–63 aksara ASCII yang boleh dicetak.'));
						values.key = key;
						passwordChanged = true;
					}
					if (Object.keys(values).length) {
						wifiChanged = true;
						ops.push([ 'set', 'wireless', b.iface, values ]);
					}
				}
				const suffix = sharing() ? ' (' + bands + ')' : n.suffix;
				review.push(reviewRow('Wi-Fi' + suffix, [ ssid,
					passwordChanged && hint(tr('Password changed', 'Kata laluan ditukar')) ], 1, n.name.input));
			}
			if (first) ops.push([ 'set', 'alphawrt', 'setup', { done: '1' } ]);
			return { wanOps: connection.ops, ops, review, wifiChanged, changed: !!(connection.ops.length || ops.length) };
		}
		function draw() {
			progress.replaceChildren(...labels.map((label, i) => h('li', { 'aria-current': i == step ? 'step' : null, class: i < step ? 'completed' : '' },
				i < step ? h('button', { type: 'button', class: 'manual-link', onclick: () => backTo(i) },
					h('span', {}, icon('ok', 'size-4')), label) : [ h('span', {}, i + 1), label ])));
			const summary = step == last && plan();
			const title = step == last ? tr('Check your settings', 'Semak tetapan anda') : step == 1
				? tr('Set up Wi-Fi', 'Tetapkan Wi-Fi') : tr('Internet connection', 'Sambungan internet');
			const error = h('p', { role: 'alert', class: 'text-error text-sm' });
			const submit = h('button', { class: 'btn btn-primary' }, step == last ? (summary.changed ? tr('Save and finish', 'Simpan dan selesai') : finish) : next,
				step != last && icon('chevron','size-4'));
			const form = h('form', {},
				h('h2', { tabindex: '-1' }, title),
				step == 0 ? [
					h('div', { class: 'setup-current' }, networkArt(ap ? 'box' : 'globe'),
						h('div', {}, h('strong', {}, ap ? tr('Using the main router', 'Menggunakan router utama') : tr('Current connection', 'Sambungan semasa')),
							hint(current?.up ? t('st_connected') : tr('Check the cable or connection settings.', 'Semak kabel atau tetapan sambungan.')))),
					ap ? hint(tr('Connect a LAN port to your main router. It handles the internet connection. Continue to set up Wi-Fi.',
						'Sambungkan port LAN ke router utama. Router utama mengurus internet. Teruskan untuk menetapkan Wi-Fi.')) :
						editor ? editor.el : hint(tr('Use Manual to change your internet connection.', 'Gunakan Manual untuk menukar sambungan internet.')),
					dns && dns.el,
					!networks.length && hint(tr('No editable Wi-Fi network. Check Wi-Fi settings.', 'Tiada rangkaian Wi-Fi yang boleh diubah. Semak tetapan Wi-Fi.'))
				] : step == last ? [ h('div', {}, summary.review), summary.wifiChanged && hint(tr('Reconnect your devices with the new Wi-Fi details after saving.', 'Sambungkan semula peranti menggunakan maklumat Wi-Fi baharu selepas menyimpan.')) ]
					: [ shared, note, details, unavailable ],
				error, h('div', { class: 'form-actions' },
					step ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => backTo(step - 1) }, back)
						: h('a', { href: '#/home', class: 'btn btn-ghost' }, tr('Exit', 'Keluar')), submit));
			form.oninput = () => { error.textContent = ''; };
			form.onsubmit = async e => {
				e.preventDefault();
				if (submit.disabled) return;
				try {
					const { wanOps, ops, wifiChanged } = plan();
					if (step < last) {
						history.pushState({ run, step: step + 1 }, '');
						step++;
						draw();
						return;
					}
					saving = true;
					main.inert = true;
					// Keep WAN rollback independent of an intentional Wi-Fi disconnect.
					if (wanOps.length && !await save(wanOps, { what: tr('Saving WAN settings', 'Menyimpan tetapan WAN') }))
						throw Error(tr('WAN changes reverted. Wi-Fi is unchanged.', 'Tetapan WAN dipulihkan. Wi-Fi tidak berubah.'));
					try {
						if (ops.length && !await save(ops, { rollback: !wifiChanged, what: tr('Saving settings', 'Menyimpan tetapan') }))
							throw Error(tr('Settings reverted. Check your connection.', 'Tetapan dipulihkan. Semak sambungan.'));
					} catch (e) {
						if (!wanOps.length) throw e;
						// Reload the committed WAN before allowing another edit.
						toast('warn', tr('WAN saved. Check Wi-Fi before continuing.', 'WAN disimpan. Semak Wi-Fi sebelum meneruskan.'));
						redraw();
						return;
					}
					delete main.dataset.edited;
					toast('ok', tr('Setup complete.', 'Persediaan selesai.'));
					location.hash = '#/home';
				} catch (e) {
					saving = false;
					main.inert = false;
					error.textContent = e.message;
				}
			};
			panel.replaceChildren(form);
			if (step || document.activeElement === document.body) form.querySelector('h2').focus({ preventScroll: true });
		}
		draw();
	}
};
